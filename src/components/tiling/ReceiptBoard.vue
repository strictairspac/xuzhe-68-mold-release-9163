<script setup lang="ts">
import { computed, ref } from 'vue'
import { useTiling, tiling } from '../../tiling/store'
import { useWorkspace } from '../../store'
import { acceptedCount, resumeHint } from '../../tiling/ledger'
import { downloadJson } from '../../tiling/download'
import { rowTime } from '../../core/workspace'
import type { SheetTag, TilingPlan, SheetStatus, LedgerEventType } from '../../tiling/types'

const props = defineProps<{ plan: TilingPlan; buildTag: (pageId: string) => SheetTag }>()
const app = useTiling()
const workspace = useWorkspace()
const feedback = ref('')
const feedbackTone = ref<'info' | 'error'>('info')
const fileInput = ref<HTMLInputElement | null>(null)

const pageIds = computed(() => props.plan.pages.map(p => p.pageId))
const count = computed(() => acceptedCount(app.state.ledger, pageIds.value))
const hint = computed(() => resumeHint(app.state.ledger, pageIds.value))
const readonly = computed(() => workspace.state.role === 'reader')

const statusMeta: Record<SheetStatus, { label: string; tone: 'good' | 'warn' | 'neutral' }> = {
  pending: { label: '待出纸', tone: 'neutral' },
  printing: { label: '出纸中', tone: 'warn' },
  printed: { label: '已出纸·待点收', tone: 'warn' },
  interrupted: { label: '出纸中断', tone: 'warn' },
  accepted: { label: '师傅已点收', tone: 'good' },
}
const eventLabel: Record<LedgerEventType, string> = {
  'print-start': '开始出纸',
  'print-done': '出纸完成',
  'print-interrupt': '出纸中断',
  'resume-print': '恢复出纸',
  accept: '点收',
  'accept-retry-duplicate': '重试点收（幂等）',
}

function sheetOf(pageId: string) {
  return app.state.ledger.sheets[pageId]
}
function gate(pageId: string): string {
  const page = props.plan.pages.find(p => p.pageId === pageId)
  if (readonly.value) return '访客身份仅可查看，切换到录入员/复核员后可操作点收。'
  if (page?.availability === 'tomorrow' && !app.state.thirdArrived) return '第三张纸明早才到；可先演练今晚 P1/P2。'
  return ''
}
function run(action: () => { message: string; ok: boolean }) {
  const result = action()
  feedbackTone.value = result.ok ? 'info' : 'error'
  feedback.value = result.message
}
function notify(message: string, tone: 'info' | 'error' = 'error') {
  feedbackTone.value = tone
  feedback.value = message
}
function printPage(pageId: string) {
  const blocked = gate(pageId)
  if (blocked) { notify(blocked); return }
  run(() => tiling.startPrint(pageId))
}
function completePage(pageId: string) {
  run(() => tiling.finishPrint(pageId, props.buildTag(pageId)))
}
function interruptPage(pageId: string) {
  run(() => tiling.interruptPrint(pageId))
}
function resumePage(pageId: string) {
  run(() => tiling.resumePrint(pageId))
}
function acceptPage(pageId: string) {
  if (readonly.value) { notify('访客身份仅可查看。'); return }
  run(() => tiling.accept(pageId))
}
function markArrived() {
  tiling.setThirdArrived(true)
  notify('第三张纸已到，P3 可出纸点收。', 'info')
}
function exportLedger() {
  downloadJson(`TZ-68-点收记录-${new Date().toISOString().slice(0, 10)}.json`, app.state.ledger)
}
function pickImport() { fileInput.value?.click() }
async function onImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const data = JSON.parse(await file.text()) as Record<string, unknown>
    const ledger = (data.kind === 'sheet-receipt-ledger' ? data : (data.ledger as never)) as typeof app.state.ledger
    if (!ledger || typeof ledger !== 'object' || !ledger.sheets || typeof ledger.nextSeq !== 'number') {
      notify('导入失败：不是有效的点收记录 JSON。')
      return
    }
    tiling.commitLedger(ledger)
    notify('点收记录已导入并恢复，下一张按记录续收。', 'info')
  } catch {
    notify('导入失败：JSON 无法解析。')
  }
}
function resetDemo() {
  if (readonly.value) { notify('访客身份仅可查看。'); return }
  if (window.confirm('重置本套全部出纸与点收记录？（拼印参数与轮廓版本保留）')) {
    tiling.resetLedger()
    notify('点收台账已重置，可以重新演练逐张点收。', 'info')
  }
}
function clock(iso: string | null | undefined) {
  if (!iso) return ''
  return rowTime(iso)
}
</script>

<template>
  <section class="panel til-receipt">
    <div class="til-panel-head">
      <h2>师傅逐张点收 · 出纸台账</h2>
      <StatusPill :tone="count === pageIds.length ? 'good' : 'warn'">已点收 {{ count }} / {{ pageIds.length }} 张（按不同纸页计）</StatusPill>
    </div>

    <div :class="['til-resume-banner', hint.kind === 'all-done' ? 'done' : hint.kind === 'interrupted' ? 'interrupt' : '']" role="status">
      <strong>按点收记录恢复：</strong>{{ hint.reason }}
    </div>

    <div class="til-third-row">
      <span>第三张纸状态：
        <StatusPill :tone="app.state.thirdArrived ? 'good' : 'neutral'">{{ app.state.thirdArrived ? 'P3 已到纸（明早）' : '未到（明早到）' }}</StatusPill>
      </span>
      <AppButton v-if="!app.state.thirdArrived && !readonly" class="small-button" @click="markArrived">模拟明早第三张到纸</AppButton>
    </div>

    <div class="til-sheet-grid">
      <article v-for="page in plan.pages" :key="page.pageId" class="til-sheet-card" :data-page="page.pageId">
        <header>
          <strong>{{ page.pageId }}</strong>
          <StatusPill :tone="statusMeta[sheetOf(page.pageId)?.status ?? 'pending'].tone">
            {{ statusMeta[sheetOf(page.pageId)?.status ?? 'pending'].label }}
          </StatusPill>
        </header>
        <p class="til-sheet-meta">
          窗位 {{ Math.round(page.windowStart) }}–{{ Math.round(page.windowEnd) }} mm ·
          {{ page.availability === 'tonight' ? '今晚在手' : '明早到纸' }}
        </p>
        <p v-if="sheetOf(page.pageId)?.tag" class="til-sheet-tag">
          纸页标签：轮廓 {{ sheetOf(page.pageId)!.tag!.contourRevision }} 版 · 第 {{ sheetOf(page.pageId)!.tag!.generation }} 代 ·
          指纹 {{ sheetOf(page.pageId)!.tag!.contentHash.slice(0, 8) }}
        </p>
        <p v-if="sheetOf(page.pageId)?.accepted" class="til-sheet-receipt">
          收字第 {{ sheetOf(page.pageId)!.acceptedSeq }} 张 · {{ clock(sheetOf(page.pageId)!.acceptedAt) }}
        </p>
        <p v-if="gate(page.pageId)" class="til-gate">{{ gate(page.pageId) }}</p>
        <div class="til-sheet-actions">
          <AppButton v-if="(sheetOf(page.pageId)?.status ?? 'pending') === 'pending'" primary :disabled="readonly || !!gate(page.pageId)" @click="printPage(page.pageId)">开始出纸</AppButton>
          <template v-else-if="sheetOf(page.pageId)?.status === 'printing'">
            <AppButton primary :disabled="readonly" @click="completePage(page.pageId)">出纸完成</AppButton>
            <AppButton :disabled="readonly" @click="interruptPage(page.pageId)">模拟中断</AppButton>
          </template>
          <AppButton v-else-if="sheetOf(page.pageId)?.status === 'interrupted'" primary :disabled="readonly" @click="resumePage(page.pageId)">按记录恢复出纸</AppButton>
          <template v-else-if="sheetOf(page.pageId)?.status === 'printed'">
            <AppButton primary :disabled="readonly" @click="acceptPage(page.pageId)">师傅点收</AppButton>
            <AppButton :disabled="readonly" @click="acceptPage(page.pageId)">重试点收</AppButton>
          </template>
          <template v-else-if="sheetOf(page.pageId)?.status === 'accepted'">
            <AppButton :disabled="readonly" @click="acceptPage(page.pageId)">重试点收（验证不重复计张）</AppButton>
          </template>
        </div>
      </article>
    </div>

    <p v-if="feedback" :class="['til-feedback', feedbackTone]" role="status">{{ feedback }}</p>

    <div class="til-ledger-log">
      <h3>点收流水（最近 12 条，中断后据此恢复）</h3>
      <ol>
        <li v-for="event in app.state.ledger.log.slice(0, 12)" :key="event.at + event.type + event.pageId + (event.seq ?? '')">
          <span class="til-log-time">{{ clock(event.at) }}</span>
          <span class="til-log-type" :data-type="event.type">{{ eventLabel[event.type] }}</span>
          <span class="til-log-page">{{ event.pageId }}</span>
          <span class="til-log-msg">{{ event.message }}</span>
        </li>
        <li v-if="!app.state.ledger.log.length" class="til-log-empty">暂无出纸/点收记录。</li>
      </ol>
    </div>

    <div class="actions til-ledger-tools">
      <AppButton @click="exportLedger">导出点收记录 JSON</AppButton>
      <AppButton @click="pickImport">导入记录恢复</AppButton>
      <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="onImportFile" />
      <AppButton :disabled="readonly" @click="resetDemo">重置演示台账</AppButton>
    </div>
  </section>
</template>
