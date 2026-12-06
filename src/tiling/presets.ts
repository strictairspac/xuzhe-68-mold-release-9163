import { makeContourVersion, sectionContour } from './geometry'
import type { ContourVersion, PaperSpec, TilingParams } from './types'
import type { Item } from '../core/types'

export const SET_ID = 'TZ-68'
export const SET_TITLE = '水纹压坯模·夜班剖面纸样（原套 TZ-68）'
export const GRID_ID = 'TZ68-GRID-A4L-5'

export const OVERLAP_MM = 5
export const TIP_CLEARANCE_MM = 15
export const MARK_OUTSET_MM = 18

export const PAPERS: PaperSpec[] = [
  { id: 'A4-L', name: 'A4 横向 · 297 × 210 mm', alongMm: 297, crossMm: 210, marginMm: 6 },
  { id: 'A4-P', name: 'A4 纵向 · 210 × 297 mm', alongMm: 210, crossMm: 297, marginMm: 6 },
  { id: 'A3-L', name: 'A3 横向 · 420 × 297 mm', alongMm: 420, crossMm: 297, marginMm: 8 },
  { id: 'A3-P', name: 'A3 纵向 · 297 × 420 mm', alongMm: 297, crossMm: 420, marginMm: 8 },
]

export function defaultParams(): TilingParams {
  return {
    paper: PAPERS[0]!,
    overlapMm: OVERLAP_MM,
    tipClearanceMm: TIP_CLEARANCE_MM,
    tonightSheets: 2,
    policy: 'safe-center',
    snapMm: 1,
  }
}

// 夜班故事样例：剖面总长 560 mm，倒扣尖角 K1 位于 x = 280 mm。
// A4 横向单页有效印长 T = 297 - 2*6 = 285，搭边 5 → 步进 280；
// 两页链覆盖 2*285 - 5 = 565 mm，合法锚点区间恰为 [-5, 0]，
// 唯一接缝带在所有合法挪缝位置下都盖住 x=280 的 K1（详见 planner 诊断）。
const storyPoints = [
  { x: 0, y: 18 }, { x: 30, y: 20 }, { x: 60, y: 17 }, { x: 90, y: 21 },
  { x: 120, y: 18 }, { x: 150, y: 22 }, { x: 180, y: 19 }, { x: 210, y: 23 },
  { x: 240, y: 20 }, { x: 262, y: 22 }, { x: 268, y: 24 }, { x: 280, y: 8 },
  { x: 292, y: 24 }, { x: 300, y: 22 }, { x: 330, y: 20 }, { x: 360, y: 23 },
  { x: 390, y: 19 }, { x: 420, y: 22 }, { x: 450, y: 18 }, { x: 480, y: 21 },
  { x: 510, y: 19 }, { x: 540, y: 22 }, { x: 560, y: 20 }, { x: 560, y: -18 },
  { x: 530, y: -20 }, { x: 500, y: -17 }, { x: 470, y: -21 }, { x: 440, y: -18 },
  { x: 410, y: -22 }, { x: 380, y: -19 }, { x: 350, y: -23 }, { x: 320, y: -20 },
  { x: 290, y: -22 }, { x: 260, y: -19 }, { x: 230, y: -21 }, { x: 200, y: -18 },
  { x: 170, y: -22 }, { x: 140, y: -19 }, { x: 110, y: -21 }, { x: 80, y: -18 },
  { x: 50, y: -20 }, { x: 20, y: -17 }, { x: 0, y: -19 },
]

const storyCriticals = [
  { id: 'K1', label: '倒扣尖角 K1（18 mm 测量卡·单侧卡口）', x: 280, y: 8, kind: 'undercut-tip' as const },
]

const storyStations = [
  { x: 0, label: '模底基面 0' },
  { x: 140, label: '卡肩站 S2 · 140' },
  { x: 280, label: '18 mm 测量卡 · K1' },
  { x: 420, label: '腰段站 S5 · 420' },
  { x: 560, label: '顶口平面 560' },
]

export function storyRevisionA(at = '2026-12-06T18:40:00+08:00'): ContourVersion {
  return makeContourVersion({
    id: `${SET_ID}-CV-A`,
    setId: SET_ID,
    revision: 'A',
    label: '初版夜班剖面',
    at,
    note: '按 09:10 量取的水纹压坯模内轮廓 1:1 描样；K1 为 18 mm 测量卡处单侧倒扣尖角。',
    points: storyPoints.map(p => ({ ...p })),
    criticals: storyCriticals.map(c => ({ ...c })),
    stations: storyStations.map(s => ({ ...s })),
  })
}

/**
 * 改轮廓（修模反馈）：把 K1 尖角修形抬升 3 mm，并顺改相邻肩点；
 * 尖角 x 坐标不变，因此原接缝网格仍可锁定，只有 P2 一页内容指纹变化。
 */
export function reviseStoryContour(base: ContourVersion, at: string): ContourVersion {
  const points = base.points.map(p => {
    if (p.x === 280 && p.y === 8) return { ...p, y: 11 }
    if (p.x === 268 && p.y === 24) return { ...p, y: 23.2 }
    if (p.x === 292 && p.y === 24) return { ...p, y: 23.4 }
    return { ...p }
  })
  const criticals = base.criticals.map(c => c.id === 'K1' ? { ...c, y: 11, label: c.label + '（修形后）' } : { ...c })
  return makeContourVersion({
    id: `${SET_ID}-CV-B`,
    setId: SET_ID,
    revision: 'B',
    label: '修模改轮廓版',
    at,
    note: '修模同事按交底单修去 K1 尖角卡口：尖点抬升 3 mm、两肩顺接；接缝网格不变，仅 P2 需补印。',
    points,
    criticals,
    stations: base.stations.map(s => ({ ...s })),
  })
}

/** 由「轮廓量点」里的六道截面生成小尺寸剖面纸样（约 30 mm，一页即可）。 */
export function sectionsRevision(items: Item[], at = '2026-12-06T09:10:00+08:00'): ContourVersion | null {
  const built = sectionContour(items)
  if (!built.points.length) return null
  return makeContourVersion({
    id: `${SET_ID}-CV-SEC`,
    setId: SET_ID,
    revision: 'S',
    label: '六道截面量点剖面',
    at,
    note: '由轮廓量点登记的六道截面左右缘生成；轴向 z 为拼印轴，单位 mm、1:1。',
    points: built.points,
    criticals: built.criticals,
    stations: built.stations,
  })
}

export const PRESET_OPTIONS = [
  { id: 'story', name: '夜班倒扣剖面（两张必过尖角 · 三张排定）', kind: 'story' as const },
  { id: 'sections', name: '六道截面样件（来自轮廓量点）', kind: 'sections' as const },
]
