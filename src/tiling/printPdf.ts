import { createPageMapper } from './printLayout'
import type { ContourVersion, Edition, TilingPlan } from './types'

// 1 mm = 72/25.4 pt
const K = 72 / 25.4

class PdfWriter {
  private bodies: string[] = []
  add(body: string): number {
    this.bodies.push(body)
    return this.bodies.length
  }

  serialize(rootId: number): Uint8Array {
    const offsets: number[] = [0]
    let pdf = '%PDF-1.4\n'
    for (let i = 0; i < this.bodies.length; i++) {
      offsets.push(pdf.length)
      pdf += `${i + 1} 0 obj\n${this.bodies[i]}\nendobj\n`
    }
    const xrefStart = pdf.length
    const count = this.bodies.length + 1
    pdf += `xref\n0 ${count}\n`
    pdf += '0000000000 65535 f \n'
    for (let i = 1; i < count; i++) {
      pdf += `${String(offsets[i]!).padStart(10, '0')} 00000 n \n`
    }
    pdf += `trailer\n<< /Size ${count} /Root ${rootId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
    return new TextEncoder().encode(pdf)
  }
}

function pdfEscape(text: string): string {
  return text.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)')
}

/** PDF 标准 Helvetica 无中文字形：出件文本统一转 ASCII（中文标注在 SVG/页面中）。 */
function pdfAscii(text: string): string {
  return pdfEscape(text.replace(/[^\x20-\x7E]/g, '?'))
}

type Ctx = {
  ops: string[]
  PX: (xMm: number) => string
  PY: (yTopMm: number) => string
  mm: (v: number) => string
}

function makeCtx(H: number): Ctx {
  const mm = (v: number) => (v * K).toFixed(2)
  return {
    ops: [],
    mm,
    PX: x => mm(x),
    PY: yTop => mm(H - yTop),
  }
}

/** 生成多页 1:1 PDF：每页 MediaBox 即纸页物理尺寸，坐标以 pt 精确换算。 */
export function buildTilingPdf(plan: TilingPlan, contour: ContourVersion, edition: Edition = plan.edition): Uint8Array {
  const writer = new PdfWriter()
  const n = plan.pages.length
  // 对象布局：1=字体；第 i 页内容=2+2i、页对象=3+2i；页树=2+2n；目录=3+2n。
  const fontId = 1
  const pagesTreeId = 2 + 2 * n
  const catalogId = 3 + 2 * n

  writer.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')

  for (let i = 0; i < n; i++) {
    const page = plan.pages[i]!
    const m = createPageMapper(plan)
    const W = m.paperW
    const H = m.paperH
    const ctx = makeCtx(H)
    const { ops, PX, PY, mm } = ctx
    const drawH = m.drawBottom - m.drawTop

    const stroke = (r: number, g: number, b: number, widthMm: number, dash?: [number, number]) => {
      ops.push(`${mm(widthMm)} w ${r} ${g} ${b} RG`)
      ops.push(dash ? `[${mm(dash[0])} ${mm(dash[1])}] 0 d` : '[] 0 d')
    }
    const line = (x1: number, y1: number, x2: number, y2: number) =>
      ops.push(`${PX(x1)} ${PY(y1)} m ${PX(x2)} ${PY(y2)} l S`)
    const rectStroke = (xTop: number, yTop: number, wMm: number, hMm: number) =>
      ops.push(`${PX(xTop)} ${PY(yTop + hMm)} ${mm(wMm)} ${mm(hMm)} re S`)
    const text = (xTop: number, yTop: number, sizeMm: number, content: string) =>
      ops.push(`BT /F1 ${mm(sizeMm)} Tf ${PX(xTop)} ${PY(yTop)} Td (${pdfAscii(content)}) Tj ET`)

    // 纸边与四角裁切标记
    stroke(0.6, 0.65, 0.67, 0.25)
    rectStroke(0.4, 0.4, W - 0.8, H - 0.8)
    stroke(0.23, 0.28, 0.29, 0.3)
    const arm = 7
    line(0, arm, arm, arm); line(arm, 0, arm, arm)
    line(W, arm, W - arm, arm); line(W - arm, 0, W - arm, arm)
    line(0, H - arm, arm, H - arm); line(arm, H, arm, H - arm)
    line(W, H - arm, W - arm, H - arm); line(W - arm, H, W - arm, H - arm)

    // 绘图带框
    stroke(0.71, 0.76, 0.77, 0.2, [1.6, 1.2])
    rectStroke(m.margin, m.drawTop, m.tileLength, drawH)
    ops.push('[] 0 d')

    // 轮廓（闭合折线），裁剪到本页页窗绘图带，避免邻页内容漏到纸边外。
    stroke(0.13, 0.19, 0.2, 0.5)
    ops.push('q')
    ops.push(`${PX(m.margin)} ${PY(m.drawBottom)} ${mm(m.tileLength)} ${mm(drawH)} re W n`)
    if (contour.points.length) {
      const first = contour.points[0]!
      ops.push(`${PX(m.xToPaper(first.x, page))} ${PY(m.yToPaper(first.y))} m`)
      for (let k = 1; k < contour.points.length; k++) {
        const p = contour.points[k]!
        ops.push(`${PX(m.xToPaper(p.x, page))} ${PY(m.yToPaper(p.y))} l`)
      }
      ops.push('h S')
    }
    ops.push('Q')

    // 倒扣尖角菱形标记
    for (const c of contour.criticals) {
      if (c.x < page.windowStart - 0.01 || c.x > page.windowEnd + 0.01) continue
      const x = m.xToPaper(c.x, page)
      const y = m.yToPaper(c.y)
      const r = 3.4
      stroke(0.82, 0.23, 0.19, 0.55)
      ops.push(`${PX(x)} ${PY(y - r)} m ${PX(x + r)} ${PY(y)} l ${PX(x)} ${PY(y + r)} l ${PX(x - r)} ${PY(y)} h S`)
      text(x + 4.2, y - 4, 3.1, `${c.id} UNDERCUT`)
    }

    // 接缝搭边带、接缝中线与对位十字线
    for (const seam of plan.seams) {
      if (!seam.between.includes(page.pageId)) continue
      const xb1 = m.xToPaper(seam.bandStart, page)
      const xb2 = m.xToPaper(seam.bandEnd, page)
      ops.push('0.75 0.24 0.17 rg')
      ops.push(`${PX(Math.min(xb1, xb2))} ${PY(m.drawBottom)} ${mm(Math.abs(xb2 - xb1))} ${mm(drawH)} re f`)
      stroke(0.75, 0.24, 0.17, 0.3, [2.2, 1.6])
      const xl = m.xToPaper(seam.lineX, page)
      line(xl, m.drawTop, xl, m.drawBottom)
      ops.push('[] 0 d')
      for (const mark of seam.marks) {
        const mx = m.xToPaper(mark.x, page)
        const my = m.yToPaper(mark.y)
        stroke(0.08, 0.1, 0.11, 0.35)
        line(mx - 3.6, my, mx + 3.6, my)
        line(mx, my - 3.6, mx, my + 3.6)
        // 对位圆点（用小正方形替代圆环，保证 PDF 语法简单可靠）
        ops.push(`0.08 0.1 0.11 rg ${PX(mx - 1.15)} ${PY(my + 1.15)} ${mm(2.3)} ${mm(2.3)} re f`)
        const isLeft = seam.between[0] === page.pageId
        text(isLeft ? mx - 4.2 : mx + 4.2, my - 3.4, 2.9, mark.id)
      }
    }

    // 标题、比例尺与打印口径（ASCII，标准 Helvetica 可渲染）
    text(12, 11.5, 4.8, 'QIANMO WORKSHOP - SECTION PATTERN TILING 1:1')
    text(12, 16.8, 3, `SET ${plan.setId}  GRID ${plan.gridId}  ${edition === 'back' ? 'BACK MIRROR' : 'FRONT'}`)
    text(12, 21.4, 2.8, `PAGE ${page.index + 1}/${plan.pageCount} ${page.pageId} REV ${pdfAscii(contour.revision)} OVERLAP ${plan.params.overlapMm}mm CLEAR ${plan.params.tipClearanceMm}mm`)
    stroke(0.13, 0.19, 0.2, 0.5)
    line(12, H - 11, 62, H - 11)
    line(12, H - 13.5, 12, H - 8.5)
    line(62, H - 13.5, 62, H - 8.5)
    text(11, H - 15, 2.6, '0')
    text(54, H - 15, 2.6, '50 mm')
    text(70, H - 10.6, 2.8, 'PRINT ACTUAL SIZE 100 PERCENT - DO NOT FIT PAGE')
    text(W - 12, H - 10.6, 4.2, `${page.pageId}/${plan.pageCount}`)

    const content = ops.join('\n') + '\n'
    const contentId = writer.add(`<< /Length ${content.length} >>\nstream\n${content}endstream`)
    const expectedContentId = 2 + 2 * i
    if (contentId !== expectedContentId) throw new Error('PDF object layout mismatch')
    const pageId = writer.add(
      `<< /Type /Page /Parent ${pagesTreeId} 0 R /MediaBox [0 0 ${mm(W)} ${mm(H)}] `
      + `/Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    )
    if (pageId !== expectedContentId + 1) throw new Error('PDF page object layout mismatch')
  }

  writer.add(`<< /Type /Pages /Kids [${plan.pages.map((_, i) => `${3 + 2 * i} 0 R`).join(' ')}] /Count ${n} >>`)
  writer.add(`<< /Type /Catalog /Pages ${pagesTreeId} 0 R >>`)
  return writer.serialize(catalogId)
}
