import { MARK_OUTSET_MM } from './presets'
import { pageDrawHeight } from './printLayout'
import { EPS, roundMm } from './geometry'
import type { RegistrationMark, SeamBand, TilingPlan } from './types'

export type MarkPairCheck = {
  markId: string
  seamId: string
  x: number
  y: number
  leftPage: string
  rightPage: string
  leftLocalAlongMm: number
  rightLocalAlongMm: number
  /** 左页标记距其窗口右外缘、右页标记距其窗口左外缘的偏移 */
  leftOverlapOffsetMm: number
  rightOverlapOffsetMm: number
  offsetDeltaMm: number
  aligned: boolean
}

export type AlignmentReport = {
  ok: boolean
  seamCount: number
  marks: MarkPairCheck[]
  seams: { seamId: string; between: [string, string]; bandStart: number; bandEnd: number; lineX: number; overlapMm: number; ok: boolean }[]
}

/** 为一条接缝生成上下两条对位线；同一全局坐标由相邻两页分别印出。 */
export function buildSeam(
  seamIndex: number,
  pageCount: number,
  anchor: number,
  tileLength: number,
  step: number,
  overlap: number,
  yTop: number,
  yBottom: number,
): SeamBand {
  const id = `J${seamIndex + 1}`
  const leftIndex = seamIndex
  const rightIndex = seamIndex + 1
  const bandStart = anchor + (seamIndex + 1) * step
  const bandEnd = bandStart + overlap
  const lineX = bandStart + overlap / 2
  const aLeft = anchor + leftIndex * step
  const aRight = anchor + rightIndex * step
  const positions: { y: number; position: 'top' | 'bottom'; suffix: string; label: string }[] = [
    { y: yTop, position: 'top', suffix: 'T', label: `${id} 上对位线` },
    { y: yBottom, position: 'bottom', suffix: 'B', label: `${id} 下对位线` },
  ]
  const marks: RegistrationMark[] = positions.map(p => {
    const leftLocal = lineX - aLeft
    const rightLocal = lineX - aRight
    return {
      id: `${id}-${p.suffix}`,
      seamId: id,
      x: roundMm(lineX, 3),
      y: roundMm(p.y, 3),
      position: p.position,
      label: p.label,
      pair: [
        { pageId: `P${leftIndex + 1}`, localAlongMm: roundMm(leftLocal, 3), overlapEdgeOffsetMm: roundMm(aLeft + tileLength - lineX, 3) },
        { pageId: `P${rightIndex + 1}`, localAlongMm: roundMm(rightLocal, 3), overlapEdgeOffsetMm: roundMm(lineX - aRight, 3) },
      ],
    }
  })
  return {
    id,
    between: [`P${leftIndex + 1}`, `P${rightIndex + 1}`],
    bandStart: roundMm(bandStart, 3),
    bandEnd: roundMm(bandEnd, 3),
    lineX: roundMm(lineX, 3),
    marks,
  }
}

/** 校验整套拼版的搭边对位线：相邻页在同一全局坐标落线，合拢偏移一致。 */
export function verifyRegistration(plan: TilingPlan): AlignmentReport {
  const marks: MarkPairCheck[] = []
  const seams = plan.seams.map(seam => {
    let seamOk = true
    for (const mark of seam.marks) {
      const [left, right] = mark.pair
      if (!left || !right) { seamOk = false; continue }
      const delta = Math.abs(left.overlapEdgeOffsetMm - right.overlapEdgeOffsetMm)
      const aligned = delta <= 0.01 && Math.abs(left.overlapEdgeOffsetMm - plan.params.overlapMm / 2) <= 0.01
      if (!aligned) seamOk = false
      marks.push({
        markId: mark.id, seamId: seam.id, x: mark.x, y: mark.y,
        leftPage: left.pageId, rightPage: right.pageId,
        leftLocalAlongMm: left.localAlongMm, rightLocalAlongMm: right.localAlongMm,
        leftOverlapOffsetMm: left.overlapEdgeOffsetMm, rightOverlapOffsetMm: right.overlapEdgeOffsetMm,
        offsetDeltaMm: roundMm(delta, 3), aligned,
      })
    }
    return {
      seamId: seam.id, between: seam.between,
      bandStart: seam.bandStart, bandEnd: seam.bandEnd, lineX: seam.lineX,
      overlapMm: roundMm(seam.bandEnd - seam.bandStart, 3), ok: seamOk,
    }
  })
  return {
    ok: seams.every(s => s.ok) && marks.every(m => m.aligned),
    seamCount: plan.seams.length,
    marks,
    seams,
  }
}

export type FlipCheck = {
  seamId: string
  flippedSeamId: string
  lineX: number
  flippedLineX: number
  deltaMm: number
  aligned: boolean
}

export type FlipReport = { ok: boolean; centerX: number; checks: FlipCheck[] }

/**
 * 模拟整套纸样翻面（绕拼版链中点左右翻转）：
 * 均匀网格翻转后接缝两两互换，对位线坐标必须仍落在对应接缝中央。
 * 这正是「背模从反面贴，翻面后搭边对位线也要合得上」的可校核不变量。
 */
export function verifyFlip(plan: TilingPlan): FlipReport {
  if (!plan.pages.length) return { ok: false, centerX: 0, checks: [] }
  const chainStart = plan.pages[0]!.windowStart
  const chainEnd = plan.pages[plan.pages.length - 1]!.windowEnd
  const centerX = (chainStart + chainEnd) / 2
  const lineByX = new Map(plan.seams.map(s => [roundMm(s.lineX, 2), s]))
  const checks: FlipCheck[] = plan.seams.map(seam => {
    const flippedX = roundMm(2 * centerX - seam.lineX, 2)
    // 翻转后的接缝是另一条（n=3 时 J1 ↔ J2）；在网格接缝中找最近者。
    let nearest: SeamBand | undefined
    let nearestDelta = Infinity
    for (const candidate of plan.seams) {
      const d = Math.abs(candidate.lineX - flippedX)
      if (d < nearestDelta) { nearestDelta = d; nearest = candidate }
    }
    const delta = roundMm(nearestDelta, 3)
    return {
      seamId: seam.id,
      flippedSeamId: nearest?.id ?? '-',
      lineX: seam.lineX,
      flippedLineX: flippedX,
      deltaMm: delta,
      aligned: delta <= 0.01 && lineByX.size > 0,
    }
  })
  return { ok: checks.every(c => c.aligned), centerX: roundMm(centerX, 3), checks }
}

export function markYRange(bounds: { yMin: number; yMax: number }, outset = MARK_OUTSET_MM) {
  return { yTop: roundMm(bounds.yMax + outset, 3), yBottom: roundMm(bounds.yMin - outset, 3) }
}

export function crossAxisFits(plan: Pick<TilingPlan, 'bounds' | 'params'>, outset = MARK_OUTSET_MM): boolean {
  const needed = plan.bounds.yMax - plan.bounds.yMin + 2 * outset
  const usable = pageDrawHeight(plan.params.paper.crossMm)
  return needed <= usable + EPS
}
