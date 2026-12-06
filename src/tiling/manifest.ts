import { fnv1aHex, roundMm } from './geometry'
import { verifyRegistration } from './alignment'
import { buildPlan } from './planner'
import type {
  ContourVersion, PageManifest, ReassemblyResult, SheetTag, TileSetManifest, TilingPlan,
} from './types'

/** 单页印样内容指纹：只取落在该页窗内的轮廓点与尖角，改轮廓后据此判定哪页要补印。 */
export function pageContentHash(contour: ContourVersion, windowStart: number, windowEnd: number): string {
  const inWindow = (x: number) => x >= windowStart - 0.01 && x <= windowEnd + 0.01
  const slice = {
    w: [roundMm(windowStart), roundMm(windowEnd)],
    points: contour.points.filter(p => inWindow(p.x)).map(p => [roundMm(p.x), roundMm(p.y)]),
    criticals: contour.criticals.filter(c => inWindow(c.x)).map(c => [c.id, roundMm(c.x), roundMm(c.y)]),
  }
  return fnv1aHex(JSON.stringify(slice))
}

/** 对比两版轮廓在同一锁定网格下各页内容，返回发生变化的 pageId 列表。 */
export function changedPagesBetween(
  oldVersion: ContourVersion,
  newVersion: ContourVersion,
  plan: TilingPlan,
): string[] {
  return plan.pages.filter(page =>
    pageContentHash(oldVersion, page.windowStart, page.windowEnd) !==
    pageContentHash(newVersion, page.windowStart, page.windowEnd),
  ).map(p => p.pageId)
}

export function buildManifest(
  plan: TilingPlan,
  contour: ContourVersion,
  generationByPage: Record<string, number> = {},
): TileSetManifest {
  return {
    kind: 'tiling-manifest',
    setId: plan.setId,
    title: '',
    gridId: plan.gridId,
    createdAt: new Date().toISOString(),
    grid: plan.grid,
    contour: { revision: contour.revision, hash: contour.hash },
    overlapMm: plan.params.overlapMm,
    pages: plan.pages.map(page => ({
      pageId: page.pageId,
      index: page.index,
      windowStart: page.windowStart,
      windowEnd: page.windowEnd,
      availability: page.availability,
      contourRevision: contour.revision,
      contourHash: contour.hash,
      contentHash: pageContentHash(contour, page.windowStart, page.windowEnd),
      generation: generationByPage[page.pageId] ?? 1,
    })),
  }
}

/**
 * 用师傅逐张点收的纸页标签（可能是旧版初印页 + 新版补印页）拼回原套，
 * 校验：每页一张、套号/网格一致、页窗坐标一致、对位线合拢、链覆盖完整。
 * 版本混装只作提示，不影响「拼得回原套」的结构结论。
 */
export function reassembleSet(manifest: TileSetManifest, tags: SheetTag[]): ReassemblyResult {
  const checks: ReassemblyResult['checks'] = []
  const canonical = new Map(manifest.pages.map(p => [p.pageId, p]))
  const seen = new Map<string, number>()
  for (const tag of tags) seen.set(tag.pageId, (seen.get(tag.pageId) ?? 0) + 1)

  const missing = manifest.pages.map(p => p.pageId).filter(id => !seen.has(id))
  const duplicate = [...seen.entries()].filter(([, count]) => count > 1).map(([id]) => id)
  const gridMismatch = tags
    .filter(t => t.setId !== manifest.setId || t.gridId !== manifest.gridId)
    .map(t => t.pageId)

  const windowMismatch: string[] = []
  const mixedRevisions: ReassemblyResult['mixedRevisions'] = []
  for (const tag of tags) {
    const page = canonical.get(tag.pageId)
    if (!page) { windowMismatch.push(`${tag.pageId}(不在原套)`); continue }
    if (Math.abs(tag.windowStart - page.windowStart) > 0.01 || Math.abs(tag.windowEnd - page.windowEnd) > 0.01) {
      windowMismatch.push(tag.pageId)
    }
    if (tag.contourRevision !== manifest.contour.revision || tag.generation !== page.generation) {
      mixedRevisions.push({ pageId: tag.pageId, revision: tag.contourRevision, generation: tag.generation })
    }
  }

  // 用清单锁定的网格重建一套方案，复校对位线是否仍合拢。
  const params = {
    paper: manifest.grid.paper, overlapMm: manifest.overlapMm,
    tipClearanceMm: manifest.grid.tipClearanceMm,
    tonightSheets: manifest.pages.filter(p => p.availability === 'tonight').length,
    policy: manifest.grid.policy, snapMm: manifest.grid.snapMm,
  }
  const rebuilt = buildPlan(
    {
      id: manifest.setId, setId: manifest.setId, revision: manifest.contour.revision,
      label: '', at: '', note: '', points: [], criticals: [], stations: [], hash: manifest.contour.hash,
    },
    params, manifest.grid.pageCount, manifest.grid.anchor, { locked: manifest.grid },
  )
  const alignment = verifyRegistration(rebuilt)
  const alignmentOk = alignment.ok

  // 覆盖完整性：相邻页窗必须保持规定搭边（prev 窗尾与 next 窗头之差 = overlap）。
  const overlapGaps = manifest.pages.slice(1).map((p, i) => {
    const prev = manifest.pages[i]!
    return Math.round((prev.windowEnd - p.windowStart) * 100) / 100
  })
  const coverageOk = overlapGaps.every(gap => Math.abs(gap - manifest.overlapMm) <= 0.01)
  const first = manifest.pages[0]
  const last = manifest.pages[manifest.pages.length - 1]

  checks.push(
    { id: 'count', label: '逐张齐全', ok: missing.length === 0 && duplicate.length === 0, detail: missing.length ? `缺页：${missing.join('、')}` : duplicate.length ? `重复页：${duplicate.join('、')}` : `收到 ${tags.length} 张，与原套 ${manifest.pages.length} 页一一对应` },
    { id: 'grid', label: '套号与接缝网格一致', ok: gridMismatch.length === 0, detail: gridMismatch.length ? `网格不符：${gridMismatch.join('、')}` : `全部纸页属于 ${manifest.setId} / ${manifest.gridId}` },
    { id: 'window', label: '页窗坐标（拼位）一致', ok: windowMismatch.length === 0, detail: windowMismatch.length ? `页窗错位：${windowMismatch.join('、')}` : '各页窗口与锁定网格偏差 ≤ 0.01 mm' },
    { id: 'mark', label: '搭边对位线合拢', ok: alignmentOk, detail: alignmentOk ? `${alignment.seamCount} 条接缝、${alignment.marks.length} 条对位线偏移均为 0.00 mm` : '存在对位线偏移，需重新拼版' },
    { id: 'coverage', label: '页链覆盖完整', ok: coverageOk, detail: `链范围 ${first?.windowStart}–${last?.windowEnd} mm，搭边 ${manifest.overlapMm} mm` },
    {
      id: 'revision-mix', label: '旧页 + 补印页版本混装', ok: true,
      detail: mixedRevisions.length
        ? `混装 ${mixedRevisions.map(m => `${m.pageId}=${m.revision} 版第 ${m.generation} 代`).join('；')}，网格与对位线不变，可拼回原套`
        : '全部纸页为同一轮廓版本',
    },
  )

  const structuralOk = missing.length === 0 && duplicate.length === 0 && gridMismatch.length === 0 && windowMismatch.length === 0 && alignmentOk
  return {
    ok: structuralOk,
    canAssemble: structuralOk,
    checks,
    missing, duplicate, gridMismatch, mixedRevisions,
    alignmentOk, coverageOk,
  }
}
