import { computeTiling } from './planner'
import { createLedger, ensureSheets, acceptSheet, finishPrint, interruptPrint, resumePrint, startPrint, defaultAcceptKey, type LedgerActionResult } from './ledger'
import { loadTiling, saveTiling } from './storage'
import { defaultParams, storyRevisionA, reviseStoryContour, SET_ID } from './presets'
import type {
  ReprintJob, SheetTag, TilingParams, TilingPersisted, Edition, ContourVersion,
} from './types'

function initialState(): TilingPersisted {
  const revisions = [storyRevisionA()]
  const params = defaultParams()
  const plan = computeTiling(revisions[0]!, params).recommended
  const ledger = ensureSheets(createLedger(SET_ID), plan.pages.map(p => p.pageId))
  return {
    schema: 1,
    setId: SET_ID,
    title: '水纹压坯模·夜班剖面纸样（原套 TZ-68）',
    revisions,
    activeRevisionId: revisions[0]!.id,
    params,
    edition: 'front',
    thirdArrived: false,
    ledger,
    reprintJobs: [],
    updatedAt: new Date().toISOString(),
  }
}

export function createTilingWorkspace() {
  let current: TilingPersisted = loadTiling() ?? initialState()
  const observers = new Set<() => void>()

  function commit(next: TilingPersisted): string {
    const stamped = { ...next, updatedAt: new Date().toISOString() }
    const error = saveTiling(stamped)
    if (!error) {
      current = stamped
      for (const refresh of observers) refresh()
    }
    return error
  }

  function activeRevision(state: TilingPersisted = current): ContourVersion {
    return state.revisions.find(r => r.id === state.activeRevisionId) ?? state.revisions[0]!
  }

  return {
    state: () => current,
    activeRevision,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    reload(): TilingPersisted {
      const loaded = loadTiling()
      if (loaded) current = loaded
      return current
    },
    updateParams(patch: Partial<TilingParams>) {
      commit({ ...current, params: { ...current.params, ...patch } })
    },
    setPaper(paper: TilingParams['paper']) {
      commit({ ...current, params: { ...current.params, paper } })
    },
    setEdition(edition: Edition) {
      commit({ ...current, edition })
    },
    chooseRevision(id: string) {
      if (current.revisions.some(r => r.id === id)) commit({ ...current, activeRevisionId: id })
    },
    /** 模拟修模改轮廓：生成 B 版并切换；B 已存在则直接切换。 */
    reviseStory(): string {
      const existing = current.revisions.find(r => r.id === `${SET_ID}-CV-B`)
      if (existing) {
        commit({ ...current, activeRevisionId: existing.id })
        return '已切换到修模改轮廓版 B（接缝网格保持不变）。'
      }
      const base = current.revisions.find(r => r.id === `${SET_ID}-CV-A`) ?? activeRevision()
      const revised = reviseStoryContour(base, new Date().toISOString())
      commit({ ...current, revisions: [...current.revisions, revised], activeRevisionId: revised.id })
      return `已生成 ${revised.revision} 版轮廓：${revised.note}`
    },
    setThirdArrived(arrived: boolean) {
      commit({ ...current, thirdArrived: arrived })
    },
    setLedger(ledger: TilingPersisted['ledger']) {
      commit({ ...current, ledger })
    },
    addReprintJob(job: Omit<ReprintJob, 'id' | 'at'>): ReprintJob {
      const full: ReprintJob = { ...job, id: crypto.randomUUID(), at: new Date().toISOString() }
      commit({ ...current, reprintJobs: [...current.reprintJobs, full] })
      return full
    },
    resetLedger() {
      const rev = activeRevision()
      const plan = computeTiling(rev, current.params).recommended
      const ledger = ensureSheets(createLedger(current.setId), plan.pages.map(p => p.pageId))
      commit({ ...current, ledger, reprintJobs: [] })
    },
    replaceState(next: TilingPersisted) {
      commit(next)
    },
    // ---- 点收台账动作（纯归并 + 持久化） ----
    startPrint(pageId: string): LedgerActionResult {
      const result = startPrint(current.ledger, pageId)
      if (result.ok && result.ledger !== current.ledger) commit({ ...current, ledger: result.ledger })
      return result
    },
    resumePrint(pageId: string): LedgerActionResult {
      const result = resumePrint(current.ledger, pageId)
      if (result.ok && result.ledger !== current.ledger) commit({ ...current, ledger: result.ledger })
      return result
    },
    finishPrint(pageId: string, tag: SheetTag): LedgerActionResult {
      const result = finishPrint(current.ledger, pageId, tag)
      if (result.ok) commit({ ...current, ledger: result.ledger })
      return result
    },
    interruptPrint(pageId: string): LedgerActionResult {
      const result = interruptPrint(current.ledger, pageId)
      if (result.ok) commit({ ...current, ledger: result.ledger })
      return result
    },
    accept(pageId: string): LedgerActionResult {
      const sheet = current.ledger.sheets[pageId]
      const generation = sheet?.tag?.generation ?? 1
      const key = defaultAcceptKey(current.setId, pageId, generation)
      const result = acceptSheet(current.ledger, pageId, key)
      if (result.ok) commit({ ...current, ledger: result.ledger })
      return result
    },
    /** 演示用：直接写入一份归并好的台账（演练组合 / 导入恢复）。 */
    commitLedger(ledger: TilingPersisted['ledger']) {
      commit({ ...current, ledger })
    },
  }
}

export const tiling = createTilingWorkspace()
