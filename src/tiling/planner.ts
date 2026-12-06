import { buildSeam, crossAxisFits, markYRange } from './alignment'
import { bbox, distanceToInterval, intervalContains, roundMm } from './geometry'
import { GRID_ID } from './presets'
import type {
  ContourVersion, GridSpec, PlanComputation, PlanDiagnostic, PlanPolicy, TilingParams,
  TilingPlan, TwoSheetDiagnosis, TwoSheetTipReport,
} from './types'

export function tileLength(params: TilingParams): number {
  return params.paper.alongMm - 2 * params.paper.marginMm
}

export function stepLength(params: TilingParams): number {
  return tileLength(params) - params.overlapMm
}

/** n 页链在拼印轴上的总覆盖长度：n*T - (n-1)*o。 */
export function chainSpan(pageCount: number, tile: number, overlap: number): number {
  return pageCount * tile - (pageCount - 1) * overlap
}

export function gridSpecOf(plan: TilingPlan): GridSpec {
  return plan.grid
}

type Candidate = { anchor: number; plan: TilingPlan; minGap: number; tonightLength: number; stationAlign: number }

function makeGridId(setId: string, params: TilingParams, pageCount: number, locked?: GridSpec): string {
  return locked?.gridId ?? `${GRID_ID}-${setId}-${params.paper.id}-N${pageCount}`
}

/** 由锚点 A 构造一套完整方案（不做候选筛选）。 */
export function buildPlan(
  contour: ContourVersion,
  params: TilingParams,
  pageCount: number,
  anchor: number,
  opts: { locked?: GridSpec; edition?: TilingPlan['edition'] } = {},
): TilingPlan {
  const bounds = bbox(contour.points)
  const T = roundMm(tileLength(params), 3)
  const d = roundMm(stepLength(params), 3)
  const o = params.overlapMm
  const k = Math.min(params.tonightSheets, pageCount)
  const gridId = makeGridId(contour.setId, params, pageCount, opts.locked)
  const diagnostics: PlanDiagnostic[] = []

  const pages = Array.from({ length: pageCount }, (_, i) => {
    const windowStart = roundMm(anchor + i * d, 3)
    return {
      index: i,
      pageId: `P${i + 1}`,
      windowStart,
      windowEnd: roundMm(windowStart + T, 3),
      availability: (i < k ? 'tonight' : 'tomorrow') as TilingPlan['pages'][number]['availability'],
    }
  })

  const { yTop, yBottom } = markYRange(bounds)
  const seams = Array.from({ length: Math.max(0, pageCount - 1) }, (_, j) =>
    buildSeam(j, pageCount, roundMm(anchor, 3), T, d, o, yTop, yBottom),
  )

  const coverageSpan = chainSpan(pageCount, T, o)
  const coverageOk = anchor <= bounds.xMin + 1e-6 && anchor + coverageSpan >= bounds.xMax - 1e-6
  const crossOk = crossAxisFits({ bounds, params })

  const tipPlacements = contour.criticals.map(c => {
    let nearest = seams[0]
    let nearestGap = Infinity
    for (const seam of seams) {
      const gap = distanceToInterval(c.x, seam.bandStart, seam.bandEnd)
      if (gap < nearestGap) { nearestGap = gap; nearest = seam }
    }
    const containing = pages.filter(p => c.x >= p.windowStart - 1e-6 && c.x <= p.windowEnd + 1e-6)
    let pageId: string
    if (containing.length) {
      // 选离页窗两外缘最远的页（尖角最稳地留在单页核心）。
      const best = [...containing].sort((a, b) =>
        (Math.min(c.x - a.windowStart, a.windowEnd - c.x) - Math.min(c.x - b.windowStart, b.windowEnd - c.x)) * -1,
      )[0]!
      pageId = best.pageId
    } else {
      const nearestPage = [...pages].sort((a, b) =>
        Math.abs(c.x - (a.windowStart + a.windowEnd) / 2) - Math.abs(c.x - (b.windowStart + b.windowEnd) / 2))[0]!
      pageId = nearestPage.pageId
    }
    const gap = seams.length ? roundMm(nearestGap, 3) : Infinity
    const clearanceOk = seams.length === 0 ? true : gap >= params.tipClearanceMm - 1e-6
    if (!clearanceOk) {
      diagnostics.push({
        level: 'error',
        code: 'tip-on-seam',
        message: `${c.id} 尖角距 ${nearest?.id ?? '接缝'} 搭边带仅 ${gap === Infinity ? '—' : gap} mm，小于安全距 ${params.tipClearanceMm} mm。`,
      })
    }
    return {
      criticalId: c.id, label: c.label, x: c.x, y: c.y, pageId,
      nearestSeamId: nearest?.id ?? '-', gapToBandMm: gap === Infinity ? -1 : gap, clearanceOk,
    }
  })

  if (!coverageOk) diagnostics.push({ level: 'error', code: 'coverage', message: ` ${pageCount} 页链覆盖长度 ${roundMm(coverageSpan)} mm 小于纸样长度 ${roundMm(bounds.xMax - bounds.xMin)} mm 或锚点越界。` })
  if (!crossOk) diagnostics.push({ level: 'error', code: 'cross-axis', message: '纸样横向（y 向）连同对位标记超过纸页可用宽度，需换大纸型或改拼印方向。' })

  const tonightPages = pages.slice(0, k)
  const tonightEnd = Math.min(bounds.xMax, tonightPages[tonightPages.length - 1]!.windowEnd)
  const tonightRange = {
    start: roundMm(Math.max(bounds.xMin, pages[0]!.windowStart), 3),
    end: roundMm(tonightEnd, 3),
    lengthMm: roundMm(Math.max(0, tonightEnd - bounds.xMin), 3),
    pageIds: tonightPages.map(p => p.pageId),
  }
  let tomorrowRange: TilingPlan['tomorrowRange'] = null
  if (k < pageCount) {
    const tomPages = pages.slice(k)
    const tomStart = tomPages[0]!.windowStart
    const tomEnd = tomPages[tomPages.length - 1]!.windowEnd
    const start = Math.max(bounds.xMin, tomStart)
    const end = Math.min(bounds.xMax, tomEnd)
    tomorrowRange = {
      start: roundMm(start, 3), end: roundMm(end, 3),
      lengthMm: roundMm(Math.max(0, end - start), 3),
      pageIds: tomPages.map(p => p.pageId),
    }
  }

  const constraintsOk = coverageOk && crossOk && tipPlacements.every(t => t.clearanceOk)
  const grid: GridSpec = opts.locked ?? {
    setId: contour.setId, gridId: makeGridId(contour.setId, params, pageCount), axis: 'x',
    paper: params.paper, overlapMm: params.overlapMm, tipClearanceMm: params.tipClearanceMm,
    snapMm: params.snapMm, policy: params.policy, pageCount, anchor: roundMm(anchor, 3),
    tileLengthMm: T, stepMm: d,
  }

  return {
    setId: contour.setId,
    gridId: grid.gridId,
    edition: opts.edition ?? 'front',
    axis: 'x',
    params,
    grid,
    contourRef: { revision: contour.revision, hash: contour.hash },
    bounds,
    tileLengthMm: T,
    stepMm: d,
    anchor: roundMm(anchor, 3),
    pageCount,
    pages,
    seams,
    tipPlacements,
    tonightRange,
    tomorrowRange,
    coverageOk,
    crossAxisOk: crossOk,
    constraintsOk,
    gridLocked: Boolean(opts.locked),
    diagnostics,
  }
}

/** 合法锚点区间（保证链覆盖纸样）。 */
export function anchorRange(contour: ContourVersion, params: TilingParams, pageCount: number): { min: number; max: number } {
  const bounds = bbox(contour.points)
  const C = chainSpan(pageCount, tileLength(params), params.overlapMm)
  return { min: roundMm(bounds.xMax - C, 3), max: roundMm(bounds.xMin, 3) }
}

function candidateAnchors(range: { min: number; max: number }, snap: number): number[] {
  const step = snap > 0 ? snap : 1
  const values = new Set<number>([roundMm(range.min), roundMm(range.max)])
  const first = Math.ceil(range.min / step) * step
  for (let a = first; a <= range.max + 1e-6; a += step) {
    values.add(roundMm(a))
    if (values.size > 4000) break
  }
  return [...values].sort((a, b) => a - b)
}

function stationAlign(plan: TilingPlan, contour: ContourVersion): number {
  if (!contour.stations.length || !plan.seams.length) return 0
  return plan.seams.reduce((sum, seam) => {
    const nearest = Math.min(...contour.stations.map(s => Math.abs(s.x - seam.lineX)))
    return sum + nearest
  }, 0)
}

function rankCandidates(candidates: Candidate[], policy: PlanPolicy): Candidate[] {
  const feasible = candidates.filter(c => c.plan.constraintsOk)
  const byPolicy = (a: Candidate, b: Candidate) => {
    if (policy === 'tonight-first') {
      if (b.tonightLength !== a.tonightLength) return b.tonightLength - a.tonightLength
      if (b.minGap !== a.minGap) return b.minGap - a.minGap
    } else if (policy === 'seam-station') {
      if (a.stationAlign !== b.stationAlign) return a.stationAlign - b.stationAlign
      if (b.minGap !== a.minGap) return b.minGap - a.minGap
      if (b.tonightLength !== a.tonightLength) return b.tonightLength - a.tonightLength
    } else {
      if (b.minGap !== a.minGap) return b.minGap - a.minGap
      if (b.tonightLength !== a.tonightLength) return b.tonightLength - a.tonightLength
    }
    // 确定性兜底：锚点偏大者优先（今晚覆盖更长），仍相同则保持原顺序。
    if (b.anchor !== a.anchor) return b.anchor - a.anchor
    return 0
  }
  return feasible.sort(byPolicy)
}

/** 两页（或任意给定页数）可行性诊断：逐条合法挪缝位置检查尖角是否必过接缝。 */
export function diagnose(contour: ContourVersion, params: TilingParams, pageCount: number): TwoSheetDiagnosis {
  const bounds = bbox(contour.points)
  const L = roundMm(bounds.xMax - bounds.xMin, 3)
  const T = tileLength(params)
  const o = params.overlapMm
  const C = chainSpan(pageCount, T, o)
  const range = anchorRange(contour, params, pageCount)
  const covers = C + 1e-6 >= L
  const anchors = candidateAnchors(range, Math.max(0.25, params.snapMm / 2))

  const tipReports: TwoSheetTipReport[] = contour.criticals.map(c => {
    let minGap = Infinity
    let maxGap = -Infinity
    let bandUnionMin = Infinity
    let bandUnionMax = -Infinity
    let lineMin = Infinity
    let lineMax = -Infinity
    let everyCovers = anchors.length > 0
    for (const A of anchors) {
      const plan = buildPlan(contour, params, pageCount, A)
      const gaps = plan.seams.map(s => distanceToInterval(c.x, s.bandStart, s.bandEnd))
      const gap = gaps.length ? Math.min(...gaps) : Infinity
      minGap = Math.min(minGap, gap)
      maxGap = Math.max(maxGap, gap)
      for (const s of plan.seams) {
        bandUnionMin = Math.min(bandUnionMin, s.bandStart)
        bandUnionMax = Math.max(bandUnionMax, s.bandEnd)
        lineMin = Math.min(lineMin, s.lineX)
        lineMax = Math.max(lineMax, s.lineX)
      }
      const coversTip = plan.seams.some(s => intervalContains(c.x, s.bandStart, s.bandEnd))
      if (!coversTip) everyCovers = false
    }
    return {
      criticalId: c.id, label: c.label, x: c.x,
      everyBandCoversTip: pageCount === 1 ? false : everyCovers,
      minGapMm: minGap === Infinity ? -1 : roundMm(minGap, 3),
      maxGapMm: maxGap === -Infinity ? -1 : roundMm(maxGap, 3),
      seamLineTravel: { min: lineMin === Infinity ? c.x : roundMm(lineMin, 3), max: lineMax === -Infinity ? c.x : roundMm(lineMax, 3) },
      seamBandTravel: { min: bandUnionMin === Infinity ? c.x : roundMm(bandUnionMin, 3), max: bandUnionMax === -Infinity ? c.x : roundMm(bandUnionMax, 3) },
    }
  })

  const feasibleWithClearance = covers && tipReports.every(r => r.minGapMm >= params.tipClearanceMm - 1e-6)
  let reason: string
  if (!covers) {
    reason = `${pageCount} 页链总长 ${roundMm(C)} mm 小于纸样长度 ${L} mm，${pageCount} 页本来就拼不全。`
  } else if (pageCount === 1) {
    reason = '一页即可覆盖整条剖面，没有接缝，尖角自然留在单页纸内。'
  } else if (!feasibleWithClearance) {
    const stuck = tipReports.filter(r => r.everyBandCoversTip || r.minGapMm < params.tipClearanceMm)
    const names = stuck.map(r => `${r.criticalId}（x=${r.x} mm）`).join('、') || '尖角'
    const bandUnion = tipReports[0]?.seamBandTravel
    reason = `${pageCount} 页虽能拼全（链长 ${roundMm(C)} mm ≥ 纸样 ${L} mm），但在全部合法挪缝位置下，接缝带（滑动并集 ${bandUnion?.min}–${bandUnion?.max} mm）都压过 ${names}；`
      + `尖角到接缝的最小净距为 ${Math.min(...tipReports.map(r => r.minGapMm))} mm，小于安全距 ${params.tipClearanceMm} mm，贴偏即可能遮住倒扣。`
  } else {
    reason = `${pageCount} 页存在满足 ${params.tipClearanceMm} mm 尖角安全距的挪缝位置，可以按该方案拼印。`
  }

  return {
    pageCount, covers, coverageSpanMm: roundMm(C, 3), patternLengthMm: L,
    anchorRange: range,
    seamBandUnion: tipReports.length
      ? { min: Math.min(...tipReports.map(r => r.seamBandTravel.min)), max: Math.max(...tipReports.map(r => r.seamBandTravel.max)) }
      : range,
    tipReports, feasibleWithClearance, reason,
  }
}

function toCandidate(plan: TilingPlan, contour: ContourVersion): Candidate {
  const minGap = plan.tipPlacements.length ? Math.min(...plan.tipPlacements.map(t => (t.gapToBandMm < 0 ? Infinity : t.gapToBandMm))) : Infinity
  return {
    anchor: plan.anchor, plan, minGap: minGap === Infinity ? 1e9 : minGap,
    tonightLength: plan.tonightRange.lengthMm,
    stationAlign: stationAlign(plan, contour),
  }
}

/**
 * 排定纸样：
 * 1) 先算刚好能覆盖的最少页数并做「两页必过尖角」诊断；
 * 2) 从最少页数起逐页搜索满足尖角安全距的锚点，取页数最少且按策略最优的方案；
 * 3) 传 lockedGrid 时（改轮廓补印）沿用原接缝网格，只校验新轮廓是否仍兼容。
 */
export function computeTiling(
  contour: ContourVersion,
  params: TilingParams,
  locked?: GridSpec,
): PlanComputation {
  const bounds = bbox(contour.points)
  const L = bounds.xMax - bounds.xMin
  const T = tileLength(params)

  if (locked) {
    const plan = buildPlan(contour, params, locked.pageCount, locked.anchor, { locked, edition: undefined })
    const diagnosis = diagnose(contour, params, locked.pageCount)
    return { diagnosis, plansByCount: { [locked.pageCount]: [plan] }, recommended: plan, candidateCount: 1 }
  }

  let rawMin = 1
  while (rawMin < 12 && chainSpan(rawMin, T, params.overlapMm) + 1e-6 < L) rawMin++
  const diagnosis = diagnose(contour, params, rawMin)

  const plansByCount: Record<number, TilingPlan[]> = {}
  let recommended: TilingPlan | null = null
  let candidateCount = 0
  const maxPages = Math.min(6, rawMin + 3)
  for (let n = rawMin; n <= maxPages; n++) {
    const range = anchorRange(contour, params, n)
    const anchors = candidateAnchors(range, params.snapMm)
    const candidates = anchors.map(a => toCandidate(buildPlan(contour, params, n, a), contour))
    candidateCount += candidates.length
    const ranked = rankCandidates(candidates, params.policy)
    plansByCount[n] = ranked.map(c => c.plan)
    if (!recommended && ranked.length) recommended = ranked[0]!.plan
  }

  if (!recommended) {
    // 极端参数下没有任何满足安全距的候选：退回 rawMin 的第一个方案并保留诊断。
    const range = anchorRange(contour, params, rawMin)
    const fallback = buildPlan(contour, params, rawMin, range.max)
    plansByCount[rawMin] = [fallback]
    recommended = fallback
  }

  return { diagnosis, plansByCount, recommended, candidateCount }
}

export function policyLabel(policy: PlanPolicy): string {
  return policy === 'safe-center' ? '稳妥居中（尖角离缝最大）'
    : policy === 'tonight-first' ? '今晚多贴（优先扩大今晚范围）'
      : '接缝靠站（对齐截面站线）'
}
