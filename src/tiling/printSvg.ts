import { createPageMapper, type PageMapper } from './printLayout'
import { roundMm } from './geometry'
import type { ContourVersion, Edition, PageWindow, TilingPlan } from './types'

function esc(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

const INK = '#203033'
const SEAM = '#c0392b'
const MARK = '#14181a'
const FRAME = '#b6c2c5'

/** 导出整版示意 SVG 时内联的样式（类名与 TilingPlanFigure 一致，单位=mm 用户单位）。 */
export const ASSEMBLY_SVG_CSS = `
.til-station-label{font-size:7px;fill:#6b787c;font-family:'IBM Plex Mono',monospace;paint-order:stroke;stroke:#fbfaf6;stroke-width:1.6px;stroke-linejoin:round}
.til-page{stroke-width:.5}
.til-page.tonight{fill:rgba(14,139,151,.16);stroke:#0e8b97}
.til-page.tomorrow{fill:#ece7da;stroke:#8a8372;stroke-dasharray:3 2}
.til-page-label{font-size:8px;font-weight:700;fill:#203033;paint-order:stroke;stroke:#fbfaf6;stroke-width:1.8px;stroke-linejoin:round}
.til-page-range{font-size:6.5px;fill:#6b787c;font-family:'IBM Plex Mono',monospace}
.til-contour{fill:rgba(32,48,51,.07);stroke:#203033;stroke-width:.9;stroke-linejoin:miter}
.til-seam-line{stroke:#c0392b;stroke-width:.7;stroke-dasharray:3 2.2}
.til-seam-label{font-size:7.5px;font-weight:700;fill:#b03a2e;paint-order:stroke;stroke:#fbfaf6;stroke-width:1.6px;stroke-linejoin:round}
.til-mark-cross{stroke:#14181a;stroke-width:.55}
.til-mark-dot{fill:#fff;stroke:#14181a;stroke-width:.5}
.til-mark-label{font-size:6.2px;fill:#14181a;font-family:'IBM Plex Mono',monospace;paint-order:stroke;stroke:#fbfaf6;stroke-width:1.5px;stroke-linejoin:round}
.til-tip{fill:#fff;stroke:#d23b2f;stroke-width:.9}
.til-tip-label{font-size:8px;font-weight:700;fill:#b3261e;paint-order:stroke;stroke:#fbfaf6;stroke-width:1.8px;stroke-linejoin:round}
.til-bracket{stroke-width:.8}
.til-bracket.tonight{stroke:#0e8b97}
.til-bracket.tomorrow{stroke:#8a8372}
.til-bracket-label{font-size:8px;font-weight:600;paint-order:stroke;stroke:#fbfaf6;stroke-width:1.6px;stroke-linejoin:round}
.til-bracket-label.tonight{fill:#0e8b97}
.til-bracket-label.tomorrow{fill:#6f6757}
`

function cornerCrops(W: number, H: number): string {
  const arm = 7
  const c = '#3a474a'
  return [
    `<path d="M 0 ${arm} H ${arm} M ${arm} 0 V ${arm}" fill="none" stroke="${c}" stroke-width="0.3"/>`,
    `<path d="M ${W} ${arm} H ${W - arm} M ${W - arm} 0 V ${arm}" fill="none" stroke="${c}" stroke-width="0.3"/>`,
    `<path d="M 0 ${H - arm} H ${arm} M ${arm} ${H} V ${H - arm}" fill="none" stroke="${c}" stroke-width="0.3"/>`,
    `<path d="M ${W} ${H - arm} H ${W - arm} M ${W - arm} ${H} V ${H - arm}" fill="none" stroke="${c}" stroke-width="0.3"/>`,
  ].join('\n  ')
}

function drawContour(plan: TilingPlan, contour: ContourVersion, page: PageWindow, m: PageMapper): string {
  const d = contour.points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${m.xToPaper(p.x, page)} ${m.yToPaper(p.y)}`)
    .join(' ') + ' Z'
  return `<path d="${d}" fill="rgba(32,48,51,0.06)" stroke="${INK}" stroke-width="0.5" stroke-linejoin="miter" stroke-linecap="round"/>`
}

function drawCriticals(plan: TilingPlan, contour: ContourVersion, page: PageWindow, m: PageMapper): string {
  const out: string[] = []
  for (const c of contour.criticals) {
    if (c.x < page.windowStart - 0.01 || c.x > page.windowEnd + 0.01) continue
    const x = m.xToPaper(c.x, page)
    const y = m.yToPaper(c.y)
    const r = 3.4
    out.push(`<path d="M ${x} ${y - r} L ${x + r} ${y} L ${x} ${y + r} L ${x - r} ${y} Z" fill="#ffffff" stroke="#d23b2f" stroke-width="0.55"/>`)
    out.push(`<text x="${roundMm(x + 4.2)}" y="${roundMm(y - 4)}" font-size="3.1" font-weight="700" fill="#b3261e">${esc(c.id)} 倒扣尖角</text>`)
  }
  return out.join('\n  ')
}

function drawSeams(plan: TilingPlan, page: PageWindow, m: PageMapper): string {
  const out: string[] = []
  const drawH = m.drawBottom - m.drawTop
  for (const seam of plan.seams) {
    if (!seam.between.includes(page.pageId)) continue
    const x1 = m.xToPaper(seam.bandStart, page)
    const x2 = m.xToPaper(seam.bandEnd, page)
    const bx = Math.min(x1, x2)
    const bw = Math.abs(x2 - x1)
    out.push(`<rect x="${roundMm(bx)}" y="${m.drawTop}" width="${roundMm(bw)}" height="${roundMm(drawH)}" fill="${SEAM}" opacity="0.08"/>`)
    const xl = m.xToPaper(seam.lineX, page)
    out.push(`<line x1="${xl}" y1="${m.drawTop}" x2="${xl}" y2="${m.drawBottom}" stroke="${SEAM}" stroke-width="0.3" stroke-dasharray="2.2 1.6"/>`)
    const isLeftMember = seam.between[0] === page.pageId
    for (const mark of seam.marks) {
      const mx = m.xToPaper(mark.x, page)
      const my = m.yToPaper(mark.y)
      out.push(`<line x1="${roundMm(mx - 3.6)}" y1="${my}" x2="${roundMm(mx + 3.6)}" y2="${my}" stroke="${MARK}" stroke-width="0.35"/>`)
      out.push(`<line x1="${mx}" y1="${roundMm(my - 3.6)}" x2="${mx}" y2="${roundMm(my + 3.6)}" stroke="${MARK}" stroke-width="0.35"/>`)
      out.push(`<circle cx="${mx}" cy="${my}" r="1.15" fill="#ffffff" stroke="${MARK}" stroke-width="0.3"/>`)
      const labelX = isLeftMember ? roundMm(mx - 4.2) : roundMm(mx + 4.2)
      const anchor = isLeftMember ? 'end' : 'start'
      out.push(`<text x="${labelX}" y="${roundMm(my - 3.4)}" font-size="2.9" fill="${MARK}" text-anchor="${anchor}" font-family="IBM Plex Mono, monospace">${esc(mark.id)}</text>`)
    }
  }
  return out.join('\n  ')
}

/** 生成单页 1:1 打印 SVG：width/height 直接以 mm 声明，打印选「实际大小」即实物尺寸。 */
export function buildPagePrintSvg(
  plan: TilingPlan,
  contour: ContourVersion,
  page: PageWindow,
  edition: Edition = plan.edition,
): string {
  const m = createPageMapper(plan)
  const W = m.paperW
  const H = m.paperH
  const drawH = m.drawBottom - m.drawTop
  const genAt = new Date().toISOString()
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${plan.setId} ${page.pageId} 1比1拼印页`)}">
  <title>${esc(`${plan.setId} ${page.pageId} · ${contour.revision} 版 · ${edition === 'back' ? '背模反面' : '正面'} · 1:1`)}</title>
  <rect width="${W}" height="${H}" fill="#ffffff"/>
  <rect x="0.4" y="0.4" width="${roundMm(W - 0.8)}" height="${roundMm(H - 0.8)}" fill="none" stroke="#9aa7ab" stroke-width="0.25"/>
  ${cornerCrops(W, H)}
  <rect x="${m.margin}" y="${m.drawTop}" width="${m.tileLength}" height="${roundMm(drawH)}" fill="none" stroke="${FRAME}" stroke-width="0.2" stroke-dasharray="1.6 1.2"/>
  <defs><clipPath id="tileClip-${page.pageId}"><rect x="${m.margin}" y="${m.drawTop}" width="${m.tileLength}" height="${roundMm(drawH)}"/></clipPath></defs>
  <g clip-path="url(#tileClip-${page.pageId})">
  ${drawContour(plan, contour, page, m)}
  </g>
  ${drawCriticals(plan, contour, page, m)}
  ${drawSeams(plan, page, m)}
  <text x="12" y="11.5" font-size="4.8" font-weight="700" fill="${INK}" font-family="Barlow, PingFang SC, Microsoft YaHei, sans-serif">浅模工房 · 剖面纸样拼印（1:1 实物大小）</text>
  <text x="12" y="16.8" font-size="3" fill="#415256" font-family="Barlow, PingFang SC, Microsoft YaHei, sans-serif">原套 ${esc(plan.setId)} ｜ 网格 ${esc(plan.gridId)} ｜ ${edition === 'back' ? '背模反面版（翻面贴）' : '正面版'}</text>
  <text x="12" y="21.4" font-size="2.8" fill="#415256" font-family="Barlow, PingFang SC, Microsoft YaHei, sans-serif">第 ${page.index + 1} / ${plan.pageCount} 页 · ${page.pageId}（${page.availability === 'tonight' ? '今晚' : '明早'}）· 轮廓 ${esc(contour.revision)} 版 · 搭边 ${plan.params.overlapMm} mm · 尖角安全距 ${plan.params.tipClearanceMm} mm</text>
  <line x1="12" y1="${H - 11}" x2="62" y2="${H - 11}" stroke="${INK}" stroke-width="0.5"/>
  <line x1="12" y1="${H - 13.5}" x2="12" y2="${H - 8.5}" stroke="${INK}" stroke-width="0.5"/>
  <line x1="62" y1="${H - 13.5}" x2="62" y2="${H - 8.5}" stroke="${INK}" stroke-width="0.5"/>
  <text x="11" y="${H - 15}" font-size="2.6" fill="${INK}" font-family="IBM Plex Mono, monospace">0</text>
  <text x="56" y="${H - 15}" font-size="2.6" fill="${INK}" font-family="IBM Plex Mono, monospace">50 mm</text>
  <text x="70" y="${H - 10.6}" font-size="2.8" fill="#8a3b2c" font-family="Barlow, PingFang SC, Microsoft YaHei, sans-serif">打印设置：实际大小 / 100%，关闭“适应页面”；沿裁切线裁页，搭边 5 mm 对合对位线。</text>
  <text x="${W - 12}" y="${H - 10.6}" font-size="4.2" font-weight="700" fill="${INK}" text-anchor="end" font-family="IBM Plex Mono, monospace">${page.pageId}/${plan.pageCount}</text>
  <metadata>generated ${genAt} by xuzhe-68 tiling workbench</metadata>
</svg>
`
}
