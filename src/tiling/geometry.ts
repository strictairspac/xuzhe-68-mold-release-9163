import type { ContourVersion, CriticalPoint, Pt } from './types'

export const EPS = 1e-6

export function roundMm(value: number, digits = 2): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function bbox(points: Pt[]) {
  if (!points.length) return { xMin: 0, xMax: 0, yMin: 0, yMax: 0 }
  let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity
  for (const p of points) {
    if (p.x < xMin) xMin = p.x
    if (p.x > xMax) xMax = p.x
    if (p.y < yMin) yMin = p.y
    if (p.y > yMax) yMax = p.y
  }
  return { xMin, xMax, yMin, yMax }
}

/** 点到一维区间 [a, b] 的距离；落在区间内为 0。 */
export function distanceToInterval(value: number, a: number, b: number): number {
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  if (value < lo) return lo - value
  if (value > hi) return value - hi
  return 0
}

export function intervalContains(value: number, a: number, b: number, eps = EPS): boolean {
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  return value >= lo - eps && value <= hi + eps
}

/** 稳定的 32 位 FNV-1a 哈希，返回 8 位十六进制。 */
export function fnv1aHex(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** 轮廓几何指纹：坐标统一保留 0.01 mm，避免浮点抖动影响补印判页。 */
export function contourHash(points: Pt[], criticals: CriticalPoint[] = []): string {
  const canon = {
    p: points.map(p => [roundMm(p.x), roundMm(p.y)]),
    c: criticals.map(c => [c.id, roundMm(c.x), roundMm(c.y)]),
  }
  return fnv1aHex(JSON.stringify(canon))
}

export function makeContourVersion(input: Omit<ContourVersion, 'hash'>): ContourVersion {
  return { ...input, hash: contourHash(input.points, input.criticals) }
}

export function mirrorPointsX(points: Pt[], center: number): Pt[] {
  return points.map(p => ({ x: roundMm(2 * center - p.x, 3), y: p.y }))
}

export function mirrorCriticalsX(criticals: CriticalPoint[], center: number): CriticalPoint[] {
  return criticals.map(c => ({ ...c, x: roundMm(2 * center - c.x, 3) }))
}

export function polylinePath(points: Pt[], close = true): string {
  if (!points.length) return ''
  const [first, ...rest] = points
  let d = `M ${fmt(first.x)} ${fmt(first.y)}`
  for (const p of rest) d += ` L ${fmt(p.x)} ${fmt(p.y)}`
  if (close) d += ' Z'
  return d
}

export function fmt(value: number): string {
  return String(roundMm(value, 3))
}

/** 由「各截面轴向 z 与左右缘」生成剖面纸样闭合轮廓（单位 mm，1:1）。 */
export function sectionContour(items: { id: string; name: string; values: Record<string, number | string> }[]): {
  points: Pt[]
  criticals: CriticalPoint[]
  stations: { x: number; label: string }[]
} {
  const rows = items
    .map(item => ({
      id: item.id,
      name: item.name,
      z: Number(item.values.z),
      left: Number(item.values.left),
      right: Number(item.values.right),
    }))
    .filter(r => Number.isFinite(r.z + r.left + r.right) && r.right > r.left)
    .sort((a, b) => a.z - b.z)
  if (rows.length < 2) return { points: [], criticals: [], stations: [] }
  // 上沿（左缘链，沿 z 升序）+ 右端帽 + 下沿（右缘链，沿 z 降序）+ 左端帽闭合
  const points: Pt[] = [
    ...rows.map(r => ({ x: r.z, y: r.left })),
    { x: rows[rows.length - 1]!.z, y: rows[rows.length - 1]!.right },
    ...[...rows].reverse().map(r => ({ x: r.z, y: r.right })),
    { x: rows[0]!.z, y: rows[0]!.left },
  ]
  // 反向抽拔（向模底）时回收最明显的尖角记为倒扣尖角，供拼印避缝。
  const criticals: CriticalPoint[] = []
  for (let i = rows.length - 1; i >= 1; i--) {
    const start = rows[i]!
    const end = rows[i - 1]!
    const leftRecover = start.left - end.left
    const rightRecover = end.right - start.right
    if (leftRecover < -0.04 || rightRecover < -0.04) {
      const side = leftRecover < -0.04 ? 'left' : 'right'
      const y = side === 'left' ? end.left : end.right
      criticals.push({
        id: `KC-${end.id}`,
        label: `${end.name}·${side === 'left' ? '左' : '右'}缘倒扣尖`,
        x: end.z,
        y,
        kind: 'undercut-tip',
      })
    }
  }
  const stations = rows.map(r => ({ x: r.z, label: `${r.name} ${fmt(r.z)}mm` }))
  return { points, criticals, stations }
}
