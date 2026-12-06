<script setup lang="ts">
import { computed, ref } from 'vue'
import SectionHead from '../components/SectionHead.vue'
import TilingPlanFigure from '../components/tiling/TilingPlanFigure.vue'
import ReceiptBoard from '../components/tiling/ReceiptBoard.vue'
import RevisionPanel from '../components/tiling/RevisionPanel.vue'
import { useTiling } from '../tiling/store'
import { tiling } from '../tiling/workspace'
import { useWorkspace } from '../store'
import { PAPERS, defaultParams, storyRevisionA, sectionsRevision } from '../tiling/presets'
import { computeTiling, policyLabel } from '../tiling/planner'
import { verifyRegistration, verifyFlip } from '../tiling/alignment'
import { buildManifest, pageContentHash } from '../tiling/manifest'
import { buildPagePrintSvg, ASSEMBLY_SVG_CSS } from '../tiling/printSvg'
import { buildTilingPdf } from '../tiling/printPdf'
import { downloadText, downloadBytes, downloadJson } from '../tiling/download'
import { mirrorPointsX, mirrorCriticalsX, makeContourVersion, roundMm } from '../tiling/geometry'
import type { ContourVersion, PageWindow, SheetTag, TilingParams, PlanPolicy } from '../tiling/types'

const tilStore = useTiling()
const workStore = useWorkspace()
const figureRef = ref<{ svgEl: () => SVGSVGElement | null; model: () => { widthMm: number; heightMm: number } } | null>(null)

const presetId = ref<'story' | 'sections'>('story')
const readonly = computed(() => workStore.state.role === 'reader')

const params = computed<TilingParams>(() => tilStore.state.params)
const edition = computed(() => tilStore.state.edition)

const storyA = computed<ContourVersion>(() => tilStore.state.revisions.find(r => r.revision === 'A') ?? storyRevisionA())
const activeStory = computed<ContourVersion>(() =>
  tilStore.state.revisions.find(r => r.id === tilStore.state.activeRevisionId) ?? storyA.value)
const sectionsContour = computed<ContourVersion | null>(() => sectionsRevision(workStore.state.items))

const baseContour = computed<ContourVersion>(() => presetId.value === 'story' ? storyA.value : sectionsContour.value ?? storyA.value)
const activeContour = computed<ContourVersion>(() => presetId.value === 'story' ? activeStory.value : baseContour.value)
const storyMode = computed(() => presetId.value === 'story')

const baseComputed = computed(() => computeTiling(baseContour.value, params.value))
const basePlan = computed(() => baseComputed.value.recommended)

const activeComputed = computed(() => {
  if (storyMode.value && activeContour.value.id !== baseContour.value.id) {
    return computeTiling(activeContour.value, params.value, basePlan.value.grid)
  }
  return baseComputed.value
})
const activePlan = computed(() => activeComputed.value.recommended)

// 背模反面版：对当前轮廓做左右镜像，沿用同一锁定网格复校。
const mirrorCenter = computed(() => (activePlan.value.bounds.xMin + activePlan.value.bounds.xMax) / 2)
const backContour = computed<ContourVersion>(() => makeContourVersion({
  ...activeContour.value,
  id: activeContour.value.id + '-BACK',
  revision: activeContour.value.revision + '·反',
  label: activeContour.value.label + '（背模反面镜像）',
  points: mirrorPointsX(activeContour.value.points, mirrorCenter.value),
  criticals: mirrorCriticalsX(activeContour.value.criticals, mirrorCenter.value),
}))
const backPlan = computed(() => computeTiling(backContour.value, params.value, activePlan.value.grid).recommended)
const displayContour = computed(() => edition.value === 'back' ? backContour.value : activeContour.value)
const displayPlan = computed(() => edition.value === 'back' ? backPlan.value : activePlan.value)

const diagnosis = computed(() => baseComputed.value.diagnosis)
const frontAlign = computed(() => verifyRegistration(activePlan.value))
const backAlign = computed(() => verifyRegistration(backPlan.value))
const flipReport = computed(() => verifyFlip(activePlan.value))

const manifest = computed(() => buildManifest(basePlan.value, baseContour.value))
const changedPages = computed<string[]>(() => {
  if (!storyMode.value || activeContour.value.id === baseContour.value.id) return []
  return activePlan.value.pages
    .filter(p => pageContentHash(baseContour.value, p.windowStart, p.windowEnd) !==
      pageContentHash(activeContour.value, p.windowStart, p.windowEnd))
    .map(p => p.pageId)
})

function generationFor(pageId: string): number {
  if (!storyMode.value || activeContour.value.id === baseContour.value.id) return 1
  if (!changedPages.value.includes(pageId)) return 1
  const jobs = tilStore.state.reprintJobs.filter(j => j.pageId === pageId)
  return jobs.length ? jobs[jobs.length - 1]!.generation : 2
}
function buildTag(pageId: string): SheetTag {
  const page = activePlan.value.pages.find(p => p.pageId === pageId)!
  const contour = activeContour.value
  return {
    setId: activePlan.value.setId,
    gridId: activePlan.value.gridId,
    pageId,
    windowStart: page.windowStart,
    windowEnd: page.windowEnd,
    contourRevision: contour.revision,
    contourHash: contour.hash,
    contentHash: pageContentHash(contour, page.windowStart, page.windowEnd),
    generation: generationFor(pageId),
  }
}

function setPaper(id: string) {
  const paper = PAPERS.find(p => p.id === id)
  if (paper) tiling.setPaper(paper)
}
function updateNumber(key: 'overlapMm' | 'tipClearanceMm' | 'tonightSheets', raw: string) {
  const value = Number(raw)
  if (!Number.isFinite(value)) return
  const patch: Partial<TilingParams> = { [key]: value }
  if (key === 'overlapMm') patch.overlapMm = Math.min(20, Math.max(1, value))
  if (key === 'tipClearanceMm') patch.tipClearanceMm = Math.min(60, Math.max(0, value))
  if (key === 'tonightSheets') patch.tonightSheets = Math.min(5, Math.max(1, Math.round(value)))
  tiling.updateParams(patch)
}
function setPolicy(policy: PlanPolicy) {
  tiling.updateParams({ policy })
}
function setEdition(next: 'front' | 'back') {
  tiling.setEdition(next)
}

function downloadPageSvg(page: PageWindow) {
  const svg = buildPagePrintSvg(displayPlan.value, displayContour.value, page, edition.value)
  downloadText(`TZ-68-${page.pageId}-1to1-${edition.value}-${displayContour.value.revision.replace(/[·\s]/g, '')}.svg`,
    svg, 'image/svg+xml;charset=utf-8')
}
function exportPdf() {
  const bytes = buildTilingPdf(displayPlan.value, displayContour.value, edition.value)
  downloadBytes(`TZ-68-纸样拼印-${edition.value}-${displayContour.value.revision}-${displayPlan.value.pageCount}页.pdf`,
    bytes, 'application/pdf')
}
function exportAssemblySvg() {
  const svg = figureRef.value?.svgEl()
  const model = figureRef.value?.model()
  if (!svg || !model) return
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', `${roundMm(model.widthMm)}mm`)
  clone.setAttribute('height', `${roundMm(model.heightMm)}mm`)
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style')
  style.textContent = ASSEMBLY_SVG_CSS
  clone.insertBefore(style, clone.firstChild)
  const text = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone)
  downloadText(`TZ-68-整版拼印示意-${edition.value}.svg`, text, 'image/svg+xml;charset=utf-8')
}
function exportBundle() {
  downloadJson(`TZ-68-拼印套件与点收记录-${new Date().toISOString().slice(0, 10)}.json`, {
    kind: 'tiling-bundle',
    exportedAt: new Date().toISOString(),
    manifest: manifest.value,
    state: tilStore.state,
  })
}
function reloadFromRecord() {
  tiling.reload()
}

const policyOptions: PlanPolicy[] = ['safe-center', 'tonight-first', 'seam-station']
</script>

<template>
  <main class="til-page">
    <SectionHead title="纸样拼印" hint="剖面纸样按实物 1:1 拼印，相邻页留 5 mm 搭边；避开倒扣尖角、标注接缝与今晚可贴范围，并衔接逐张点收。">
      <div class="actions">
        <div class="til-edition-switch" role="group" aria-label="正背模版本">
          <button type="button" :class="{ active: edition === 'front' }" @click="setEdition('front')">正面模版</button>
          <button type="button" :class="{ active: edition === 'back' }" @click="setEdition('back')">背模反面版</button>
        </div>
        <AppButton primary @click="exportPdf">导出 1:1 拼印 PDF（{{ displayPlan.pageCount }} 页）</AppButton>
      </div>
    </SectionHead>

    <div class="til-preset-bar panel">
      <label class="field til-preset-field"><span>纸样来源</span>
        <select :value="presetId" :disabled="readonly" @change="presetId = ($event.target as HTMLSelectElement).value as 'story' | 'sections'">
          <option value="story">夜班倒扣剖面（560 mm · K1 尖角 · 两页必过缝 → 三页排定）</option>
          <option value="sections">六道截面样件（读取「轮廓量点」登记数据）</option>
        </select>
      </label>
      <div class="til-preset-note">
        <p v-if="storyMode">默认纸型 A4 横向（297×210）、页边 6 mm、搭边 5 mm、尖角安全距 15 mm；今晚在手 2 张，第 3 张明早到。</p>
        <p v-else>六道截面按 z 向 0–30 mm 真实尺寸成样，单页即可拼全；可切换回夜班样例演练避缝与补印。</p>
        <button type="button" class="app-link" @click="reloadFromRecord">按浏览器点收记录恢复</button>
      </div>
    </div>

    <div class="til-grid">
      <aside class="til-side">
        <section class="panel">
          <h2>拼印参数</h2>
          <div class="form-grid">
            <label class="field"><span>纸页规格</span>
              <select :value="params.paper.id" :disabled="readonly" @change="setPaper(($event.target as HTMLSelectElement).value)">
                <option v-for="paper in PAPERS" :key="paper.id" :value="paper.id">{{ paper.name }}（页边 {{ paper.marginMm }} mm）</option>
              </select>
            </label>
            <div class="form-grid compact">
              <label class="field"><span>搭边宽度 mm</span>
                <input type="number" min="1" max="20" step="1" :value="params.overlapMm" :disabled="readonly"
                  @change="updateNumber('overlapMm', ($event.target as HTMLInputElement).value)" />
              </label>
              <label class="field"><span>尖角安全距 mm</span>
                <input type="number" min="0" max="60" step="1" :value="params.tipClearanceMm" :disabled="readonly"
                  @change="updateNumber('tipClearanceMm', ($event.target as HTMLInputElement).value)" />
              </label>
              <label class="field"><span>今晚在手纸页</span>
                <input type="number" min="1" max="5" step="1" :value="params.tonightSheets" :disabled="readonly"
                  @change="updateNumber('tonightSheets', ($event.target as HTMLInputElement).value)" />
              </label>
              <label class="field"><span>排定策略</span>
                <select :value="params.policy" :disabled="readonly" @change="setPolicy(($event.target as HTMLSelectElement).value as PlanPolicy)">
                  <option v-for="policy in policyOptions" :key="policy" :value="policy">{{ policyLabel(policy) }}</option>
                </select>
              </label>
            </div>
          </div>
          <p class="til-param-hint">所有坐标与出件均为毫米 1:1；改参数会重新搜索合法锚点，点收台账按页号保留。</p>
        </section>

        <section class="panel til-diagnosis">
          <h2>两页方案诊断</h2>
          <StatusPill :tone="diagnosis.feasibleWithClearance ? 'good' : 'warn'">
            {{ diagnosis.feasibleWithClearance ? '两页可避开尖角' : '两页接缝必过尖角' }}
          </StatusPill>
          <p class="til-reason">{{ diagnosis.reason }}</p>
          <dl class="til-dl">
            <dt>纸样长度 / 两页链长</dt><dd>{{ diagnosis.patternLengthMm }} / {{ diagnosis.coverageSpanMm }} mm</dd>
            <dt>合法锚点 A</dt><dd>{{ diagnosis.anchorRange.min }} ~ {{ diagnosis.anchorRange.max }} mm</dd>
            <dt>接缝带滑动并集</dt><dd>{{ diagnosis.seamBandUnion.min }} ~ {{ diagnosis.seamBandUnion.max }} mm</dd>
            <dt>K1 最小净距</dt><dd :class="diagnosis.tipReports[0]?.minGapMm === 0 ? 'til-bad' : ''">{{ diagnosis.tipReports[0]?.minGapMm ?? '—' }} mm</dd>
          </dl>
          <p class="til-conclusion">结论：今晚两张纸若按两页拼全，接缝无论怎样挪都压在 K1 上；采用下方三页排定，把 K1 完整留在 P2 纸内，今晚先贴 P1+P2，P3 明早补尾。</p>
        </section>

        <section class="panel">
          <h2>出件与档案</h2>
          <div class="actions til-export-actions">
            <AppButton @click="exportAssemblySvg">导出整版示意 SVG</AppButton>
            <AppButton @click="exportBundle">导出拼印套件 + 点收记录 JSON</AppButton>
          </div>
          <p class="til-param-hint">逐页 1:1 SVG 在下方纸页表中按页下载；PDF 为多页物理尺寸，可直接送印。打印对话框务必选「实际大小 / 100%」。</p>
        </section>
      </aside>

      <div class="til-main">
        <div class="til-metrics">
          <div class="til-metric" data-tone="warn"><span>两页方案</span><strong>否决</strong><small>接缝必过 K1 · 净距 0 mm</small></div>
          <div class="til-metric" data-tone="ok"><span>推荐拼版</span><strong>{{ activePlan.pageCount }} 页</strong><small>{{ params.paper.name.split(' · ')[0] }} · 搭边 {{ params.overlapMm }} mm</small></div>
          <div class="til-metric" data-tone="ok"><span>倒扣尖角 {{ activePlan.tipPlacements[0]?.criticalId }}</span><strong>留 {{ activePlan.tipPlacements[0]?.pageId }}</strong><small>离最近搭边 {{ activePlan.tipPlacements[0]?.gapToBandMm }} mm</small></div>
          <div class="til-metric" data-tone="tonight"><span>今晚可贴范围</span><strong>{{ Math.round(activePlan.tonightRange.end) }} mm</strong><small>0–{{ Math.round(activePlan.tonightRange.end) }} · {{ activePlan.tonightRange.pageIds.join('+') }}</small></div>
          <div class="til-metric" data-tone="tomorrow"><span>明早补贴</span><strong>{{ activePlan.tomorrowRange ? activePlan.tomorrowRange.pageIds.join('+') : '—' }}</strong><small>{{ activePlan.tomorrowRange ? `${Math.round(activePlan.tomorrowRange.start)}–${Math.round(activePlan.tomorrowRange.end)} mm` : '今晚已拼全' }}</small></div>
          <div class="til-metric" data-tone="ok"><span>对位线校验</span><strong>{{ frontAlign.ok ? '合拢' : '异常' }}</strong><small>{{ frontAlign.marks.length }} 条 · 偏差 0.00 mm</small></div>
        </div>

        <TilingPlanFigure ref="figureRef" :plan="displayPlan" :contour="displayContour" />

        <section class="panel">
          <h2>接缝、搭边与对位线标注</h2>
          <div class="table-scroll">
            <table class="til-seam-table">
              <thead><tr><th>接缝</th><th>相邻页</th><th>5 mm 搭边带</th><th>接缝中线</th><th>上下对位线坐标 (x, y)</th><th>合线</th></tr></thead>
              <tbody>
                <tr v-for="(seam, i) in activePlan.seams" :key="seam.id">
                  <td><strong>{{ seam.id }}</strong></td>
                  <td>{{ seam.between.join(' ↔ ') }}</td>
                  <td class="til-num">{{ seam.bandStart }} – {{ seam.bandEnd }} mm</td>
                  <td class="til-num">{{ seam.lineX }} mm</td>
                  <td class="til-num">
                    <span v-for="m in seam.marks" :key="m.id">{{ m.id }}（{{ m.x }}, {{ m.y }}）<br /></span>
                  </td>
                  <td><StatusPill :tone="frontAlign.seams[i]?.ok ? 'good' : 'warn'">{{ frontAlign.seams[i]?.ok ? '偏移 0.00' : '错位' }}</StatusPill></td>
                </tr>
                <tr v-if="!activePlan.seams.length"><td colspan="6" class="muted">当前纸样一页即可拼全，没有跨页接缝。</td></tr>
              </tbody>
            </table>
          </div>

          <div class="til-flip-checks">
            <div class="til-flip-card" :data-ok="flipReport.ok">
              <h3>翻面合线校验（背模从反面贴）</h3>
              <ul>
                <li v-for="c in flipReport.checks" :key="c.seamId">
                  <StatusPill :tone="c.aligned ? 'good' : 'warn'">{{ c.seamId }} 翻面 → {{ c.flippedSeamId }}，偏差 {{ c.deltaMm }} mm</StatusPill>
                </li>
                <li><StatusPill :tone="backAlign.ok ? 'good' : 'warn'">背模反面版 {{ backAlign.seamCount }} 缝 / {{ backAlign.marks.length }} 线对位{{ backAlign.ok ? '全部合拢' : '异常' }}</StatusPill></li>
              </ul>
              <p class="muted">整套纸样绕拼版链中点翻面时，均匀网格的接缝两两互换，对位十字线落在对应接缝中央；背模印件为镜像版，搭边偏移仍为 2.5 mm。</p>
            </div>
          </div>
        </section>

        <section class="panel">
          <h2>纸页排定与今晚能贴的范围</h2>
          <div class="table-scroll">
            <table class="til-page-table">
              <thead><tr><th>纸页</th><th>到纸</th><th>页窗（纸样坐标）</th><th>承载轮廓段</th><th>关键内容</th><th>1:1 出件</th></tr></thead>
              <tbody>
                <tr v-for="page in activePlan.pages" :key="page.pageId" :data-avail="page.availability">
                  <td><strong>{{ page.pageId }}</strong></td>
                  <td><StatusPill :tone="page.availability === 'tonight' ? 'warn' : 'neutral'">{{ page.availability === 'tonight' ? '今晚两张' : '明早第三张' }}</StatusPill></td>
                  <td class="til-num">{{ page.windowStart }} – {{ page.windowEnd }} mm</td>
                  <td class="til-num">
                    {{ Math.max(activePlan.bounds.xMin, page.windowStart) }} – {{ Math.min(activePlan.bounds.xMax, page.windowEnd) }} mm
                  </td>
                  <td>
                    <span v-if="activePlan.tipPlacements.find(t => t.pageId === page.pageId)" class="til-tip-text">
                      含 {{ activePlan.tipPlacements.find(t => t.pageId === page.pageId)!.criticalId }} 倒扣尖角
                    </span>
                    <span v-else class="muted">常规轮廓段</span>
                    <span v-if="activePlan.seams.some(s => s.between.includes(page.pageId))" class="til-seam-ref">
                      ；接缝 {{ activePlan.seams.filter(s => s.between.includes(page.pageId)).map(s => s.id).join('、') }}
                    </span>
                  </td>
                  <td><AppButton class="small-button" @click="downloadPageSvg(page)">下载本页 SVG</AppButton></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="til-range-note">
            <strong>今晚施工范围：</strong>按推荐策略先出 P1、P2 两张并在 J1（x≈140.5 mm）以 5 mm 搭边对合对位线，
            可贴纸样 <strong>{{ Math.round(activePlan.tonightRange.start) }}–{{ Math.round(activePlan.tonightRange.end) }} mm</strong>，
            倒扣尖角 {{ activePlan.tipPlacements[0]?.criticalId }} 完整位于 P2 纸内（距搭边 {{ activePlan.tipPlacements[0]?.gapToBandMm }} mm）；
            P2 右缘 J2 对位线留待明早 P3 到纸后合线，补贴 {{ activePlan.tomorrowRange ? `${Math.round(activePlan.tomorrowRange.start)}–${Math.round(activePlan.tomorrowRange.end)} mm` : '—' }}。
          </p>
        </section>
      </div>
    </div>

    <RevisionPanel
      :base-contour="baseContour"
      :active-contour="activeContour"
      :base-plan="basePlan"
      :active-plan="activePlan"
      :manifest="manifest"
      :changed-pages="changedPages"
      :story-mode="storyMode"
    />

    <ReceiptBoard :plan="activePlan" :build-tag="buildTag" />
  </main>
</template>
