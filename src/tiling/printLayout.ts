import { MARK_OUTSET_MM } from './presets'
import { roundMm } from './geometry'
import type { ContourVersion, PageWindow, TilingPlan } from './types'

/** 打印页顶部标题带与底部比例尺/说明带（mm），中间为 1:1 绘图带。 */
export const PAGE_HEADER_MM = 26
export const PAGE_FOOTER_MM = 18

/** 单页 1:1 打印坐标映射：纸面上 1 单位 = 1 mm，y 轴向下（SVG/PDF 通用）。 */
export type PageMapper = {
  paperW: number
  paperH: number
  margin: number
  tileLength: number
  contentYMin: number
  contentYMax: number
  drawTop: number
  drawBottom: number
  topPad: number
  xToPaper: (gx: number, page: PageWindow) => number
  yToPaper: (gy: number) => number
}

export function createPageMapper(plan: TilingPlan): PageMapper {
  const { paper } = plan.params
  const marginMm = paper.marginMm
  const outset = MARK_OUTSET_MM
  const contentYMin = plan.bounds.yMin - outset
  const contentYMax = plan.bounds.yMax + outset
  const spanY = contentYMax - contentYMin
  const drawTop = PAGE_HEADER_MM + 4
  const drawBottom = paper.crossMm - PAGE_FOOTER_MM
  const drawHeight = drawBottom - drawTop
  // 严格保持 1:1：不缩放，只在绘图带内居中（放不下时由 crossAxisOk 报错）。
  const topPad = drawTop + Math.max(0, (drawHeight - spanY) / 2)
  return {
    paperW: paper.alongMm,
    paperH: paper.crossMm,
    margin: marginMm,
    tileLength: plan.tileLengthMm,
    contentYMin,
    contentYMax,
    drawTop,
    drawBottom,
    topPad,
    xToPaper: (gx, page) => roundMm(marginMm + (gx - page.windowStart), 3),
    yToPaper: gy => roundMm(topPad + (contentYMax - gy), 3),
  }
}

/** 单页绘图带可容纳的 y 向长度（含对位标记外扩）。 */
export function pageDrawHeight(paperCrossMm: number): number {
  return paperCrossMm - PAGE_HEADER_MM - PAGE_FOOTER_MM - 8
}

export type AssemblyPageShape = {
  pageId: string
  index: number
  x: number
  y: number
  w: number
  h: number
  availability: 'tonight' | 'tomorrow'
}

export type AssemblyBandShape = {
  seamId: string
  between: [string, string]
  x: number
  w: number
  lineX: number
  label: string
}

export type AssemblyMarkShape = { id: string; seamId: string; x: number; y: number; position: string }
export type AssemblyPointShape = { id: string; label: string; x: number; y: number; kind: string }
export type AssemblyStationShape = { x: number; label: string; sx: number }
export type BracketShape = { x1: number; x2: number; y: number; label: string; tone: 'tonight' | 'tomorrow' }

export type AssemblyModel = {
  widthMm: number
  heightMm: number
  viewBox: string
  contourD: string
  pages: AssemblyPageShape[]
  bands: AssemblyBandShape[]
  seamLines: { id: string; x: number; y1: number; y2: number }[]
  marks: AssemblyMarkShape[]
  criticals: AssemblyPointShape[]
  stations: AssemblyStationShape[]
  brackets: BracketShape[]
  pageTopY: number
  pageBottomY: number
  seamLabelY: number
}

const PAD_L = 46
const PAD_R = 30
const TOP_PAD = 44
const BOTTOM_ROOM = 96

/** 整版拼印示意图模型：viewBox 单位即 mm，屏幕上按容器缩放，打印页另出 1:1 文件。 */
export function assemblyModel(plan: TilingPlan, contour: ContourVersion): AssemblyModel {
  const chainStart = plan.pages[0]!.windowStart
  const chainEnd = plan.pages[plan.pages.length - 1]!.windowEnd
  const yTopPattern = plan.bounds.yMax + 30
  const yBottomPattern = plan.bounds.yMin - 30
  const spanY = yTopPattern - yBottomPattern

  const X = (x: number) => roundMm(PAD_L + (x - chainStart), 3)
  const Y = (y: number) => roundMm(TOP_PAD + (yTopPattern - y), 3)

  const widthMm = roundMm(PAD_L + (chainEnd - chainStart) + PAD_R, 2)
  const pageTopY = Y(yTopPattern)
  const pageBottomY = Y(yBottomPattern)
  const heightMm = roundMm(pageBottomY + BOTTOM_ROOM, 2)

  // 直接把轮廓点映射到整版示意坐标后重建路径（viewBox 单位即 mm）。
  const contourD = contour.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${X(p.x)} ${Y(p.y)}`).join(' ') + ' Z'

  const pages: AssemblyPageShape[] = plan.pages.map(page => ({
    pageId: page.pageId,
    index: page.index,
    x: X(page.windowStart),
    y: pageTopY,
    w: roundMm(page.windowEnd - page.windowStart, 3),
    h: roundMm(pageBottomY - pageTopY, 3),
    availability: page.availability,
  }))

  const bands: AssemblyBandShape[] = plan.seams.map(seam => ({
    seamId: seam.id,
    between: seam.between,
    x: X(seam.bandStart),
    w: roundMm(seam.bandEnd - seam.bandStart, 3),
    lineX: X(seam.lineX),
    label: `${seam.id} 搭边 ${roundMm(seam.bandEnd - seam.bandStart)}mm`,
  }))

  const seamLines = plan.seams.map(seam => ({
    id: seam.id,
    x: X(seam.lineX),
    y1: pageTopY,
    y2: pageBottomY,
  }))

  const marks: AssemblyMarkShape[] = plan.seams.flatMap(seam =>
    seam.marks.map(m => ({ id: m.id, seamId: seam.id, x: X(m.x), y: Y(m.y), position: m.position })),
  )

  const criticals: AssemblyPointShape[] = contour.criticals.map(c => ({
    id: c.id, label: c.label, x: X(c.x), y: Y(c.y), kind: c.kind,
  }))

  const stations: AssemblyStationShape[] = contour.stations.map(s => ({ x: s.x, label: s.label, sx: X(s.x) }))

  const brackets: BracketShape[] = []
  const seamLabelY = pageBottomY + 13
  if (plan.tonightRange.lengthMm > 0) {
    brackets.push({
      x1: X(plan.tonightRange.start), x2: X(plan.tonightRange.end),
      y: pageBottomY + 30,
      label: `今晚可贴范围 ${roundMm(plan.tonightRange.start)}–${roundMm(plan.tonightRange.end)} mm（${plan.tonightRange.pageIds.join(' + ')}）`,
      tone: 'tonight',
    })
  }
  if (plan.tomorrowRange && plan.tomorrowRange.lengthMm > 0) {
    brackets.push({
      x1: X(plan.tomorrowRange.start), x2: X(plan.tomorrowRange.end),
      y: pageBottomY + 62,
      label: `明早到纸补贴 ${roundMm(plan.tomorrowRange.start)}–${roundMm(plan.tomorrowRange.end)} mm（${plan.tomorrowRange.pageIds.join(' + ')}）`,
      tone: 'tomorrow',
    })
  }

  return {
    widthMm, heightMm, viewBox: `0 0 ${widthMm} ${heightMm}`,
    contourD,
    pages, bands, seamLines, marks, criticals, stations, brackets,
    pageTopY, pageBottomY, seamLabelY,
  }
}
