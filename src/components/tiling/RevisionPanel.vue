<script setup lang="ts">
import { ref } from 'vue'
import { useTiling, tiling } from '../../tiling/store'
import { reassembleSet, pageContentHash } from '../../tiling/manifest'
import { createLedger, ensureSheets, startPrint, finishPrint, acceptSheet, defaultAcceptKey } from '../../tiling/ledger'
import { rowTime } from '../../core/workspace'
import type { ContourVersion, ReassemblyResult, SheetTag, TileSetManifest, TilingPlan } from '../../tiling/types'

const props = defineProps<{
  baseContour: ContourVersion
  activeContour: ContourVersion
  basePlan: TilingPlan
  activePlan: TilingPlan
  manifest: TileSetManifest
  changedPages: string[]
  storyMode: boolean
}>()

const app = useTiling()
const result = ref<ReassemblyResult | null>(null)
const feedback = ref('')

function hashFor(contour: ContourVersion, pageId: string): string {
  const page = props.basePlan.pages.find(p => p.pageId === pageId)!
  return pageContentHash(contour, page.windowStart, page.windowEnd)
}

/** 当前版下该页实际携带的代数：初印 1；变更页补印为登记任务的代数（首次补印 2）。 */
function generationOf(pageId: string): number {
  if (props.activeContour.revision === props.baseContour.revision) return 1
  if (!props.changedPages.includes(pageId)) return 1
  const jobs = app.state.reprintJobs.filter(j => j.pageId === pageId)
  return jobs.length ? jobs[jobs.length - 1]!.generation : 2
}

function revise() {
  const message = tiling.reviseStory()
  feedback.value = message
  result.value = null
}

function registerReprints() {
  if (!props.changedPages.length) { feedback.value = '当前轮廓与初版网格逐页指纹一致，没有需要补印的页。'; return }
  for (const pageId of props.changedPages) {
    const prior = app.state.reprintJobs.filter(j => j.pageId === pageId).length
    const generation = prior + 2 // 初印为第 1 代，补印从第 2 代起
    tiling.addReprintJob({
      setId: props.baseContour.setId,
      pageId,
      contourRevision: props.activeContour.revision,
      contourHash: props.activeContour.hash,
      contentHash: hashFor(props.activeContour, pageId),
      generation,
      reason: `轮廓改为 ${props.activeContour.revision} 版后该页内容指纹变化，按锁定网格补印。`,
    })
  }
  feedback.value = `已登记补印任务：${props.changedPages.join('、')}（沿用原套网格与对位线）。`
}

function tagFromManifest(pageId: string, contour: ContourVersion, generation: number): SheetTag {
  const page = props.manifest.pages.find(p => p.pageId === pageId)!
  return {
    setId: props.manifest.setId,
    gridId: props.manifest.gridId,
    pageId,
    windowStart: page.windowStart,
    windowEnd: page.windowEnd,
    contourRevision: contour.revision,
    contourHash: contour.hash,
    contentHash: hashFor(contour, pageId),
    generation,
  }
}

/** 一键演练真实点收链路：P1/P3 保留 A 旧页，P2 用 B 补印页，逐张出纸+点收。 */
function seedMixedSet() {
  // 确保 B 版轮廓已生成并切换（与页面上的「改轮廓」同一动作）。
  tiling.reviseStory()
  const stateNow = tiling.state()
  const contourA = stateNow.revisions.find(r => r.revision === 'A') ?? props.baseContour
  const contourB = stateNow.revisions.find(r => r.revision === 'B') ?? props.activeContour
  let ledger = ensureSheets(createLedger(props.manifest.setId), props.manifest.pages.map(p => p.pageId))
  const stamp = (offsetMin: number) => new Date(Date.now() + offsetMin * 60000).toISOString()
  const flow = (pageId: string, contour: ContourVersion, generation: number, at: string) => {
    let r = startPrint(ledger, pageId, at); if (!r.ok) throw new Error(r.message); ledger = r.ledger
    r = finishPrint(ledger, pageId, tagFromManifest(pageId, contour, generation), at); if (!r.ok) throw new Error(r.message); ledger = r.ledger
    r = acceptSheet(ledger, pageId, defaultAcceptKey(props.manifest.setId, pageId, generation), at); if (!r.ok) throw new Error(r.message); ledger = r.ledger
  }
  flow('P1', contourA, 1, stamp(-30))
  flow('P2', contourB, 2, stamp(-20))
  flow('P3', contourA, 1, stamp(-10))
  tiling.commitLedger(ledger)
  runReassembly(ledger)
  feedback.value = '已按逐张点收记录填入混装组合：P1/P3 为 A 版旧页，P2 为 B 版补印页。'
}

function runReassembly(ledger: typeof app.state.ledger = app.state.ledger) {
  const tags = Object.values(ledger.sheets).map(s => s.tag).filter((t): t is SheetTag => Boolean(t))
  if (!tags.length) { feedback.value = '台账中还没有带版本标签的纸页，请先在点收板出纸/点收，或使用演练组合。'; return }
  result.value = reassembleSet(props.manifest, tags)
  feedback.value = result.value.ok ? '拼回校验通过：旧页与补印页仍拼得回原套。' : '拼回校验发现问题，见下方检查项。'
}

function checkCurrent() {
  runReassembly()
}
</script>

<template>
  <section class="panel til-revision">
    <div class="til-panel-head">
      <h2>改轮廓 · 旧页补印 · 拼回原套</h2>
      <StatusPill :tone="activeContour.revision === baseContour.revision ? 'neutral' : 'warn'">
        当前轮廓 {{ activeContour.revision }} 版（{{ activeContour.label }}）
      </StatusPill>
    </div>
    <p class="til-rev-note">{{ activeContour.note }}</p>

    <div v-if="storyMode" class="til-rev-actions">
      <AppButton primary @click="revise">模拟修模改轮廓（生成 B 版，锁定原接缝网格）</AppButton>
      <AppButton @click="registerReprints">为变更页登记补印</AppButton>
      <AppButton @click="seedMixedSet">填入演练组合：旧页 P1/P3 + 补印 P2</AppButton>
      <AppButton @click="checkCurrent">按当前点收记录拼回校验</AppButton>
    </div>
    <p v-else class="muted">当前为量点截面小剖面（单页），没有跨页接缝；切换到「夜班倒扣剖面」可演练改轮廓补印。</p>
    <p v-if="feedback" class="feedback" role="alert">{{ feedback }}</p>

    <h3>逐页内容指纹与补印判定（同一锁定网格）</h3>
    <div class="table-scroll">
      <table class="til-hash-table">
        <thead><tr><th>纸页</th><th>页窗 mm</th><th>A 版指纹</th><th>当前版指纹</th><th>是否需补印</th><th>补印代数</th></tr></thead>
        <tbody>
          <tr v-for="page in basePlan.pages" :key="page.pageId">
            <td><strong>{{ page.pageId }}</strong></td>
            <td class="til-num">{{ Math.round(page.windowStart) }}–{{ Math.round(page.windowEnd) }}</td>
            <td><code>{{ hashFor(baseContour, page.pageId).slice(0, 10) }}</code></td>
            <td><code>{{ hashFor(activeContour, page.pageId).slice(0, 10) }}</code></td>
            <td>
              <StatusPill :tone="changedPages.includes(page.pageId) ? 'warn' : 'good'">
                {{ changedPages.includes(page.pageId) ? '内容变更·补印' : '旧页沿用' }}
              </StatusPill>
            </td>
            <td class="til-num">第 {{ generationOf(page.pageId) }} 代</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="app.state.reprintJobs.length" class="til-jobs">
      <h3>补印任务记录</h3>
      <ul>
        <li v-for="job in app.state.reprintJobs" :key="job.id">
          <strong>{{ job.pageId }}</strong> · {{ job.contourRevision }} 版 · 第 {{ job.generation }} 代 ·
          <code>{{ job.contentHash.slice(0, 8) }}</code> · {{ rowTime(job.at) }}
        </li>
      </ul>
    </div>

    <div v-if="result" class="til-reassembly" :data-ok="result.ok">
      <h3>拼回原套校验 {{ result.ok ? '· 通过' : '· 未通过' }}</h3>
      <ul class="til-check-list">
        <li v-for="check in result.checks" :key="check.id" :data-ok="check.ok">
          <span class="til-check-icon">{{ check.ok ? '✓' : '✗' }}</span>
          <div><strong>{{ check.label }}</strong><p>{{ check.detail }}</p></div>
        </li>
      </ul>
    </div>
  </section>
</template>
