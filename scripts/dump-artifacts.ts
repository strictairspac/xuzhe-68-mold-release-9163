/* 开发用：把默认夜班方案的 1:1 SVG/PDF 出件写到 /tmp/tiling-artifacts 供目检。 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { storyRevisionA, reviseStoryContour, defaultParams } from '../src/tiling/presets'
import { computeTiling } from '../src/tiling/planner'
import { buildPagePrintSvg } from '../src/tiling/printSvg'
import { buildTilingPdf } from '../src/tiling/printPdf'
import { mirrorPointsX, mirrorCriticalsX, makeContourVersion } from '../src/tiling/geometry'

const dir = '/tmp/tiling-artifacts'
mkdirSync(dir, { recursive: true })
const A = storyRevisionA()
const params = defaultParams()
const plan = computeTiling(A, params).recommended
for (const page of plan.pages) {
  writeFileSync(`${dir}/${page.pageId}-A.svg`, buildPagePrintSvg(plan, A, page, 'front'))
}
writeFileSync(`${dir}/TZ68-front.pdf`, buildTilingPdf(plan, A))

const B = reviseStoryContour(A, new Date().toISOString())
const lockedB = computeTiling(B, params, plan.grid).recommended
writeFileSync(`${dir}/P2-B-reprint.svg`, buildPagePrintSvg(lockedB, B, lockedB.pages[1]!, 'front'))
const center = (plan.bounds.xMin + plan.bounds.xMax) / 2
const back = makeContourVersion({ ...A, id: 'BACK', revision: 'A·反', points: mirrorPointsX(A.points, center), criticals: mirrorCriticalsX(A.criticals, center) })
const backPlan = computeTiling(back, params, plan.grid).recommended
writeFileSync(`${dir}/P2-back.svg`, buildPagePrintSvg(backPlan, back, backPlan.pages[1]!, 'back'))
writeFileSync(`${dir}/TZ68-back.pdf`, buildTilingPdf(backPlan, back, 'back'))
console.log('artifacts written to', dir)
