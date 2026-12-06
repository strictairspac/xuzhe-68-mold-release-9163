/*
 * 纸样拼印需求的可执行校验（不依赖浏览器）。
 * 运行：npm run test:tiling
 * 覆盖：1:1 拼版与 5mm 搭边、两页必过尖角的诊断、三页避缝排定、
 *       接缝/对位线与翻面合线、改轮廓锁定网格与旧页补印拼回、
 *       逐张点收的幂等与中断恢复、SVG/PDF 出件。
 */
import { storyRevisionA, reviseStoryContour, defaultParams, sectionsRevision, SET_ID } from '../src/tiling/presets'
import { computeTiling } from '../src/tiling/planner'
import { verifyRegistration, verifyFlip } from '../src/tiling/alignment'
import { buildManifest, pageContentHash, changedPagesBetween, reassembleSet } from '../src/tiling/manifest'
import {
  createLedger, ensureSheets, startPrint, finishPrint, interruptPrint, resumePrint,
  acceptSheet, acceptedCount, resumeHint, defaultAcceptKey,
} from '../src/tiling/ledger'
import { buildPagePrintSvg } from '../src/tiling/printSvg'
import { buildTilingPdf } from '../src/tiling/printPdf'
import { mirrorPointsX, mirrorCriticalsX, makeContourVersion } from '../src/tiling/geometry'
import { seedRecords } from '../src/domain/records'
import type { SheetTag } from '../src/tiling/types'

let failures = 0
const lines: string[] = []
function check(name: string, cond: boolean, detail = '') {
  if (cond) { console.log(`  ✓ ${name}${detail ? ' — ' + detail : ''}`) }
  else { failures++; console.error(`  ✗ ${name}${detail ? ' — ' + detail : ''}`) }
  lines.push(`${cond ? 'PASS' : 'FAIL'} ${name} ${detail}`)
}
function eq(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  check(name, ok, ok ? '' : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
}

const A = storyRevisionA('2026-12-06T18:40:00+08:00')
const params = defaultParams()

console.log('\n[1] 两页方案诊断：能拼全，但接缝怎么挪都经过倒扣尖角 K1')
const computed = computeTiling(A, params)
const d2 = computed.diagnosis
check('两页链覆盖 560 mm 剖面（565 ≥ 560）', d2.covers && d2.coverageSpanMm === 565, `chain=${d2.coverageSpanMm} L=${d2.patternLengthMm}`)
check('合法锚点区间恰为 [-5, 0]', JSON.stringify(d2.anchorRange) === JSON.stringify({ min: -5, max: 0 }), JSON.stringify(d2.anchorRange))
check('接缝搭边带滑动并集为 [275, 285]', JSON.stringify(d2.seamBandUnion) === JSON.stringify({ min: 275, max: 285 }), JSON.stringify(d2.seamBandUnion))
const k1 = d2.tipReports[0]!
check('K1(x=280) 在每一个合法两页接缝带内', k1.everyBandCoversTip && k1.x === 280, `minGap=${k1.minGapMm}`)
check('K1 到接缝带最小净距为 0', k1.minGapMm === 0, `minGap=${k1.minGapMm}`)
check('按 15 mm 安全距，两页方案不可行', !d2.feasibleWithClearance)
console.log('    诊断结论：' + d2.reason)

console.log('\n[2] 三页排定：尖角完整留在 P2 一页内（默认稳妥居中策略）')
const plan = computed.recommended
eq('推荐页数为 3', plan.pageCount, 3)
eq('推荐锚点 A = -142 mm', plan.anchor, -142)
eq('单页有效印长 T = 285 mm', plan.tileLengthMm, 285)
eq('页窗步进 d = 280 mm（285-5）', plan.stepMm, 280)
eq('P1 窗 [-142, 143]', [plan.pages[0]!.windowStart, plan.pages[0]!.windowEnd], [-142, 143])
eq('J1 搭边带 [138, 143]，中线 140.5', [plan.seams[0]!.bandStart, plan.seams[0]!.bandEnd, plan.seams[0]!.lineX], [138, 143, 140.5])
eq('P2 窗 [138, 423]（尖角页）', [plan.pages[1]!.windowStart, plan.pages[1]!.windowEnd], [138, 423])
eq('J2 搭边带 [418, 423]，中线 420.5', [plan.seams[1]!.bandStart, plan.seams[1]!.bandEnd, plan.seams[1]!.lineX], [418, 423, 420.5])
eq('P3 窗 [418, 703]（明早）', [plan.pages[2]!.windowStart, plan.pages[2]!.windowEnd], [418, 703])
const placement = plan.tipPlacements[0]!
eq('K1 归入 P2', placement.pageId, 'P2')
check('K1 距最近搭边带净距 137 mm（≥15 安全距）', placement.gapToBandMm === 137 && placement.clearanceOk, `gap=${placement.gapToBandMm}`)
check('整套方案约束全部满足', plan.constraintsOk && plan.coverageOk && plan.crossAxisOk)
eq('今晚可贴范围 [0, 423] mm（P1+P2）', [plan.tonightRange.start, plan.tonightRange.end, plan.tonightRange.pageIds], [0, 423, ['P1', 'P2']])
eq('明早补贴范围 [418, 560] mm（P3）', [plan.tomorrowRange!.start, plan.tomorrowRange!.end, plan.tomorrowRange!.pageIds], [418, 560, ['P3']])
check('今晚范围包含 K1(x=280)', plan.tonightRange.start <= 280 && plan.tonightRange.end >= 280)

console.log('\n[3] 接缝对位线与背模翻面合线')
const align = verifyRegistration(plan)
check('正面版对位线全部合拢', align.ok && align.marks.length === 4, `${align.seamCount} seams / ${align.marks.length} marks`)
check('每条对位线两页偏移均为 2.5 mm（5mm 搭边中央）', align.marks.every(m => m.leftOverlapOffsetMm === 2.5 && m.rightOverlapOffsetMm === 2.5 && m.offsetDeltaMm === 0))
const flip = verifyFlip(plan)
check('翻面模拟：J1↔J2 对位线翻转后重合（偏差 0）', flip.ok && flip.checks.every(c => c.aligned && c.deltaMm === 0), JSON.stringify(flip.checks.map(c => [c.seamId, c.flippedSeamId, c.deltaMm])))
const mirroredPoints = mirrorPointsX(A.points, 280)
const mirroredCriticals = mirrorCriticalsX(A.criticals, 280)
const back = makeContourVersion({ ...A, id: `${A.id}-BACK`, revision: 'A-BACK', points: mirroredPoints, criticals: mirroredCriticals })
const backComputed = computeTiling(back, { ...params, policy: 'safe-center' })
check('背模反面版同样三页且对位校验通过', backComputed.recommended.pageCount === 3 && verifyRegistration(backComputed.recommended).ok)
check('镜像后 K1 仍在 x=280（居中尖角）', mirroredCriticals[0]!.x === 280)

console.log('\n[4] 改轮廓 + 锁定旧网格 + 旧页补印拼回原套')
const B = reviseStoryContour(A, '2026-12-06T21:05:00+08:00')
check('B 版轮廓指纹与 A 不同', B.hash !== A.hash)
const locked = computeTiling(B, params, plan.grid)
check('锁定网格后 B 版沿用同一锚点与页窗', locked.recommended.gridLocked && locked.recommended.anchor === -142 && locked.recommended.pages.length === 3)
check('B 版在原网格下仍满足避缝约束', locked.recommended.constraintsOk)
const changed = changedPagesBetween(A, B, plan)
eq('改轮廓只使 P2 内容变化（仅 P2 需补印）', changed, ['P2'])
const hashA_P2 = pageContentHash(A, 138, 423)
const hashB_P2 = pageContentHash(B, 138, 423)
check('P2 内容指纹 A≠B', hashA_P2 !== hashB_P2)
check('P1/P3 内容指纹不变',
  pageContentHash(A, -142, 143) === pageContentHash(B, -142, 143) &&
  pageContentHash(A, 418, 703) === pageContentHash(B, 418, 703))
const manifestA = buildManifest(plan, A)
eq('清单含三页档案', manifestA.pages.map(p => p.pageId), ['P1', 'P2', 'P3'])

// 模拟师傅逐张点收：P1/P3 用 A 旧页，P2 用 B 补印页（第 2 代）
let ledger = ensureSheets(createLedger(SET_ID), ['P1', 'P2', 'P3'])
const tagOf = (pageId: string, rev: typeof A, generation: number): SheetTag => {
  const mp = manifestA.pages.find(p => p.pageId === pageId)!
  return {
    setId: SET_ID, gridId: plan.gridId, pageId,
    windowStart: mp.windowStart, windowEnd: mp.windowEnd,
    contourRevision: rev.revision, contourHash: rev.hash,
    contentHash: pageContentHash(rev, mp.windowStart, mp.windowEnd), generation,
  }
}
function flowAccept(pageId: string, rev: typeof A, gen: number, at: string) {
  let r = startPrint(ledger, pageId, at); if (!r.ok) throw new Error(r.message); ledger = r.ledger
  r = finishPrint(ledger, pageId, tagOf(pageId, rev, gen), at); if (!r.ok) throw new Error(r.message); ledger = r.ledger
  const key = defaultAcceptKey(SET_ID, pageId, gen)
  r = acceptSheet(ledger, pageId, key, at); if (!r.ok) throw new Error(r.message); ledger = r.ledger
  return { key, seq: ledger.sheets[pageId]!.acceptedSeq }
}
const f1 = flowAccept('P1', A, 1, '2026-12-06T19:02:00+08:00')
const f2 = flowAccept('P2', B, 2, '2026-12-06T19:20:00+08:00')
const f3 = flowAccept('P3', A, 1, '2026-12-07T08:12:00+08:00')
eq('点收序号连续 1/2/3', [f1.seq, f2.seq, f3.seq], [1, 2, 3])
check('已点收张数 = 3（按不同页计）', acceptedCount(ledger) === 3)

// 重试点收 P2（同一凭据）与 P1（新凭据）都不重复计张、不分配新序号
const retry1 = acceptSheet(ledger, 'P2', defaultAcceptKey(SET_ID, 'P2', 2), '2026-12-06T19:21:00+08:00')
ledger = retry1.ledger
check('同键重试点收返回 duplicated', retry1.duplicated)
const retry2 = acceptSheet(ledger, 'P1', 'someone-double-click', '2026-12-06T19:22:00+08:00')
ledger = retry2.ledger
check('异键重复点收已收页同样不重复计张', retry2.duplicated && acceptedCount(ledger) === 3)
eq('P2 收字序号仍为 2', ledger.sheets.P2!.acceptedSeq, 2)
check('台账记录了重复点收流水但 nextSeq 仍为 4', ledger.nextSeq === 4 && ledger.log.some(e => e.type === 'accept-retry-duplicate'))

const tags = (['P1', 'P2', 'P3'] as const).map(id => {
  const s = ledger.sheets[id]!
  return s.tag!
})
const reassembly = reassembleSet(manifestA, tags)
check('旧页 P1/P3(A) + 补印 P2(B,2代) 拼回原套成功', reassembly.ok && reassembly.canAssemble, reassembly.checks.map(c => `${c.label}:${c.ok}`).join(' | '))
check('混装版本被如实标注', reassembly.mixedRevisions.length === 1 && reassembly.mixedRevisions[0]!.pageId === 'P2' && reassembly.mixedRevisions[0]!.revision === 'B')
const missingCheck = reassembleSet(manifestA, tags.filter(t => t.pageId !== 'P3'))
check('缺 P3 时拼回校验失败并指出缺页', !missingCheck.ok && missingCheck.missing.includes('P3'))
const dupCheck = reassembleSet(manifestA, [...tags, tags[0]!])
check('同一页两张标签判为重复', !dupCheck.ok && dupCheck.duplicate.includes('P1'))
const badGrid = reassembleSet(manifestA, tags.map(t => t.pageId === 'P2' ? { ...t, gridId: 'OTHER-GRID' } : t))
check('网格不一致判为错位', !badGrid.ok && badGrid.gridMismatch.includes('P2'))

console.log('\n[5] 出纸中断 → 按点收记录恢复')
let led2 = ensureSheets(createLedger(SET_ID), ['P1', 'P2', 'P3'])
let r = startPrint(led2, 'P1', '2026-12-06T20:00:00+08:00'); led2 = r.ledger
r = interruptPrint(led2, 'P1', '2026-12-06T20:03:00+08:00'); led2 = r.ledger
let hint = resumeHint(led2, ['P1', 'P2', 'P3'])
eq('中断后恢复提示指向 P1/interrupted', [hint.pageId, hint.kind], ['P1', 'interrupted'])
r = resumePrint(led2, 'P1', '2026-12-06T20:05:00+08:00'); led2 = r.ledger
check('恢复出纸尝试次数累计为 2', led2.sheets.P1!.printAttempts === 2 && led2.sheets.P1!.status === 'printing')
r = finishPrint(led2, 'P1', tagOf('P1', A, 1), '2026-12-06T20:09:00+08:00'); led2 = r.ledger
r = acceptSheet(led2, 'P1', defaultAcceptKey(SET_ID, 'P1', 1), '2026-12-06T20:10:00+08:00'); led2 = r.ledger
hint = resumeHint(led2, ['P1', 'P2', 'P3'])
eq('P1 收讫后恢复提示跳到 P2/pending', [hint.pageId, hint.kind], ['P2', 'pending'])
check('中断前未点收，张数仍为 1', acceptedCount(led2) === 1)
// 未出纸不能点收
const illegal = acceptSheet(led2, 'P2', 'k')
check('pending 页直接点收被拒绝', !illegal.ok)

console.log('\n[6] 出件：1:1 SVG 与多页 PDF')
const svgP1 = buildPagePrintSvg(plan, A, plan.pages[0]!)
check('P1 SVG 声明 297mm×210mm 物理尺寸', svgP1.includes('width="297mm"') && svgP1.includes('height="210mm"'))
check('P1 SVG 含 J1 对位线与 5mm 搭边标注', svgP1.includes('J1-T') && svgP1.includes('搭边 5 mm'))
const svgP2Back = buildPagePrintSvg(locked.recommended, B, locked.recommended.pages[1]!, 'back')
check('背模反面 P2 SVG 含反面版标识与 K1', svgP2Back.includes('背模反面版') && svgP2Back.includes('K1 倒扣尖角'))
const pdf = buildTilingPdf(plan, A)
const pdfText = new TextDecoder('latin1').decode(pdf)
check('PDF 以 %PDF-1.4 开头并以 %%EOF 结尾', pdfText.startsWith('%PDF-1.4') && pdfText.trimEnd().endsWith('%%EOF'))
check('PDF 含 3 页 /Count 3 与 1:1 标题', pdfText.includes('/Count 3') && pdfText.includes('TILING 1:1'))
// 校验 xref：逐条解析，in-use 条目的偏移必须指向「N 0 obj」
const xrefIdx = pdfText.indexOf('xref\n')
const xrefEntries = pdfText.slice(xrefIdx).split('\n').slice(2) // 跳过 xref 与 "0 N" 小节头
let xrefOk = true
const checkedOffsets: number[] = []
for (const entry of xrefEntries) {
  const m = entry.match(/^(\d{10}) (\d{5}) ([fn])/)
  if (!m) continue
  const off = Number(m[1])
  if (m[3] === 'n') {
    checkedOffsets.push(off)
    if (!/^\d+ 0 obj/.test(pdfText.slice(off, off + 14))) xrefOk = false
  }
}
check('PDF xref 所有 in-use 偏移指向对象头', xrefOk && checkedOffsets.length === 9, `objects=${checkedOffsets.length} first=${checkedOffsets[0]}`)
check('PDF 字节数 > 2000', pdf.length > 2000, `${pdf.length} bytes`)

console.log('\n[7] 与「轮廓量点」六道截面数据联动（小剖面一页即可）')
const sec = sectionsRevision(seedRecords as unknown as Parameters<typeof sectionsRevision>[0])!
const secComputed = computeTiling(sec, defaultParams())
check('六道截面剖面生成成功且含反向倒扣尖', sec.points.length > 10 && sec.criticals.length === 5, `points=${sec.points.length} criticals=${sec.criticals.length}`)
eq('约 30mm 小剖面推荐 1 页、无接缝', [secComputed.recommended.pageCount, secComputed.recommended.seams.length], [1, 0])
check('单页方案约束满足', secComputed.recommended.constraintsOk)

console.log('\n[8] 策略切换：今晚多贴策略扩大今晚范围且守住安全距')
const tonTonight = computeTiling(A, { ...params, policy: 'tonight-first' }).recommended
check('tonight-first 锚点 A=-20，今晚范围到 545 mm', tonTonight.anchor === -20 && tonTonight.tonightRange.end === 545, `A=${tonTonight.anchor} end=${tonTonight.tonightRange.end}`)
check('tonight-first 下 K1 距 J1 净距恰为 15 mm（=安全距）', tonTonight.tipPlacements[0]!.gapToBandMm === 15)
const stationPlan = computeTiling(A, { ...params, policy: 'seam-station' }).recommended
check('seam-station 与稳妥居中同解（接缝对齐 140/420 站）', stationPlan.anchor === -142 && Math.abs(stationPlan.seams[0]!.lineX - 140.5) < 0.01)

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`)
console.log('\nSUMMARY_JSON ' + JSON.stringify({
  defaultPlan: {
    anchor: plan.anchor,
    tileLength: plan.tileLengthMm, step: plan.stepMm,
    pages: plan.pages.map(p => ({ id: p.pageId, start: p.windowStart, end: p.windowEnd, availability: p.availability })),
    seams: plan.seams.map(s => ({ id: s.id, band: [s.bandStart, s.bandEnd], line: s.lineX, between: s.between })),
    tip: placement,
    tonight: plan.tonightRange, tomorrow: plan.tomorrowRange,
    twoSheet: { anchorRange: d2.anchorRange, bandUnion: d2.seamBandUnion, tip: k1 },
  },
  tonightFirst: { anchor: tonTonight.anchor, tonightEnd: tonTonight.tonightRange.end, gap: tonTonight.tipPlacements[0]!.gapToBandMm },
  changedPages: changed,
}))
process.exit(failures === 0 ? 0 : 1)
