import type { LedgerEvent, SheetLedger, SheetReceipt, SheetStatus, SheetTag } from './types'

export function nowIso(): string {
  return new Date().toISOString()
}

export function createLedger(setId: string, at: string = nowIso()): SheetLedger {
  return { kind: 'sheet-receipt-ledger', setId, nextSeq: 1, sheets: {}, log: [] }
}

function emptySheet(setId: string, pageId: string): SheetReceipt {
  return {
    setId, pageId, status: 'pending', printAttempts: 0,
    accepted: false, acceptedSeq: null, acceptedAt: null, acceptKey: null,
    tag: null, events: [],
  }
}

/** 按当前拼版页清单确保台账里每张页都有记录（已有点收记录原样保留）。 */
export function ensureSheets(ledger: SheetLedger, pageIds: string[]): SheetLedger {
  let changed = false
  const sheets = { ...ledger.sheets }
  for (const pageId of pageIds) {
    if (!sheets[pageId]) { sheets[pageId] = emptySheet(ledger.setId, pageId); changed = true }
  }
  return changed ? { ...ledger, sheets } : ledger
}

function appendEvent(ledger: SheetLedger, pageId: string, event: Omit<LedgerEvent, 'at' | 'pageId'> & { at?: string }): SheetLedger {
  const at = event.at ?? nowIso()
  const full: LedgerEvent = { ...event, at, pageId }
  const sheet = ledger.sheets[pageId]
  const sheets = sheet
    ? { ...ledger.sheets, [pageId]: { ...sheet, events: [...sheet.events, full] } }
    : ledger.sheets
  return { ...ledger, sheets, log: [full, ...ledger.log].slice(0, 500) }
}

export type LedgerActionResult = {
  ledger: SheetLedger
  ok: boolean
  duplicated: boolean
  message: string
}

function fail(ledger: SheetLedger, message: string): LedgerActionResult {
  return { ledger, ok: false, duplicated: false, message }
}

/** 开始出纸（首次）。 */
export function startPrint(ledger: SheetLedger, pageId: string, at: string = nowIso()): LedgerActionResult {
  const sheet = ledger.sheets[pageId]
  if (!sheet) return fail(ledger, `点收记录中没有纸页 ${pageId}。`)
  if (sheet.accepted) return { ledger, ok: true, duplicated: true, message: `${pageId} 已点收，无需再次出纸。` }
  if (sheet.status === 'printing') return { ledger, ok: true, duplicated: false, message: `${pageId} 正在出纸。` }
  const nextSheet: SheetReceipt = { ...sheet, status: 'printing' as SheetStatus, printAttempts: sheet.printAttempts + 1 }
  const next = appendEvent(
    { ...ledger, sheets: { ...ledger.sheets, [pageId]: nextSheet } },
    pageId,
    { seq: null, type: 'print-start', message: `${pageId} 开始出纸（第 ${nextSheet.printAttempts} 次）`, at },
  )
  return { ledger: next, ok: true, duplicated: false, message: `${pageId} 开始出纸。` }
}

/** 出纸完成，登记该张纸携带的版本标签。 */
export function finishPrint(ledger: SheetLedger, pageId: string, tag: SheetTag, at: string = nowIso()): LedgerActionResult {
  const sheet = ledger.sheets[pageId]
  if (!sheet) return fail(ledger, `点收记录中没有纸页 ${pageId}。`)
  if (sheet.status !== 'printing') return fail(ledger, `${pageId} 当前状态为 ${sheet.status}，不能登记出纸完成。`)
  const nextSheet: SheetReceipt = { ...sheet, status: 'printed', tag }
  const next = appendEvent(
    { ...ledger, sheets: { ...ledger.sheets, [pageId]: nextSheet } },
    pageId,
    { seq: null, type: 'print-done', message: `${pageId} 出纸完成：轮廓 ${tag.contourRevision} 版 / 第 ${tag.generation} 代补印，内容指纹 ${tag.contentHash.slice(0, 8)}`, at },
  )
  return { ledger: next, ok: true, duplicated: false, message: `${pageId} 已出纸，等待师傅点收。` }
}

/** 出纸中断（卡纸/缺纸/断电）：该页未点收，记录中断以便按台账恢复。 */
export function interruptPrint(ledger: SheetLedger, pageId: string, at: string = nowIso()): LedgerActionResult {
  const sheet = ledger.sheets[pageId]
  if (!sheet) return fail(ledger, `点收记录中没有纸页 ${pageId}。`)
  if (sheet.status !== 'printing') return fail(ledger, `只有正在出纸的页面可以标记中断（${pageId} 当前 ${sheet.status}）。`)
  const nextSheet: SheetReceipt = { ...sheet, status: 'interrupted' }
  const next = appendEvent(
    { ...ledger, sheets: { ...ledger.sheets, [pageId]: nextSheet } },
    pageId,
    { seq: null, type: 'print-interrupt', message: `${pageId} 出纸中断，未点收；按点收记录可从该页恢复。`, at },
  )
  return { ledger: next, ok: true, duplicated: false, message: `${pageId} 已记录出纸中断。` }
}

/** 中断后恢复出纸（重试该页输出）。 */
export function resumePrint(ledger: SheetLedger, pageId: string, at: string = nowIso()): LedgerActionResult {
  const sheet = ledger.sheets[pageId]
  if (!sheet) return fail(ledger, `点收记录中没有纸页 ${pageId}。`)
  if (sheet.accepted) return { ledger, ok: true, duplicated: true, message: `${pageId} 已点收，无需恢复。` }
  const nextSheet: SheetReceipt = { ...sheet, status: 'printing' as SheetStatus, printAttempts: sheet.printAttempts + 1 }
  const next = appendEvent(
    { ...ledger, sheets: { ...ledger.sheets, [pageId]: nextSheet } },
    pageId,
    { seq: null, type: 'resume-print', message: `${pageId} 按点收记录恢复出纸（第 ${nextSheet.printAttempts} 次）`, at },
  )
  return { ledger: next, ok: true, duplicated: false, message: `已从点收记录恢复 ${pageId} 的出纸。` }
}

/**
 * 师傅逐张点收。幂等：
 * - 同一 acceptKey 重试 / 已点收页再次提交：返回 duplicated，不分配新收字序号、不计张；
 * - 首次点收：分配连续「收字第 N 张」序号并计入已点收张数。
 */
export function acceptSheet(
  ledger: SheetLedger,
  pageId: string,
  idempotencyKey: string,
  at: string = nowIso(),
): LedgerActionResult {
  const sheet = ledger.sheets[pageId]
  if (!sheet) return fail(ledger, `点收记录中没有纸页 ${pageId}。`)
  if (sheet.accepted) {
    const next = appendEvent(ledger, pageId, {
      seq: sheet.acceptedSeq,
      type: 'accept-retry-duplicate',
      idempotencyKey,
      message: `重试点收 ${pageId}：该页已收（收字第 ${sheet.acceptedSeq} 张，${sheet.acceptKey ? '同一点收凭据' : ''}），不重复计张。`,
      at,
    })
    return { ledger: next, ok: true, duplicated: true, message: `${pageId} 已点收过，重试未重复计张（当前共 ${acceptedCount(next)} 张）。` }
  }
  if (sheet.status !== 'printed') {
    return fail(ledger, `${pageId} 尚未完成出纸，不能点收（当前状态：${sheet.status}）。`)
  }
  const seq = ledger.nextSeq
  const nextSheet: SheetReceipt = {
    ...sheet,
    status: 'accepted',
    accepted: true,
    acceptedSeq: seq,
    acceptedAt: at,
    acceptKey: idempotencyKey,
  }
  let next: SheetLedger = {
    ...ledger,
    nextSeq: ledger.nextSeq + 1,
    sheets: { ...ledger.sheets, [pageId]: nextSheet },
  }
  next = appendEvent(next, pageId, {
    seq,
    type: 'accept',
    idempotencyKey,
    message: `师傅点收 ${pageId}：收字第 ${seq} 张${sheet.tag ? `（${sheet.tag.contourRevision} 版 / 第 ${sheet.tag.generation} 代）` : ''}。`,
    at,
  })
  return { ledger: next, ok: true, duplicated: false, message: `${pageId} 点收完成，收字第 ${seq} 张。` }
}

/** 已点收张数按「已接受的不同纸页」计，天然防重复。 */
export function acceptedCount(ledger: SheetLedger, pageIds?: string[]): number {
  const ids = pageIds ?? Object.keys(ledger.sheets)
  return ids.filter(id => ledger.sheets[id]?.accepted).length
}

export type ResumeHint = {
  pageId: string | null
  kind: 'all-done' | 'interrupted' | 'printing-stale' | 'ready-accept' | 'pending'
  reason: string
}

/** 出纸中断/刷新后按点收记录恢复：给出下一张应处理的页。 */
export function resumeHint(ledger: SheetLedger, pageIds: string[]): ResumeHint {
  for (const pageId of pageIds) {
    const sheet = ledger.sheets[pageId]
    if (!sheet || !sheet.accepted) {
      if (!sheet || sheet.status === 'pending') {
        return { pageId, kind: 'pending', reason: `点收记录显示 ${pageId} 尚未出纸，从该页开始。` }
      }
      if (sheet.status === 'interrupted') {
        return { pageId, kind: 'interrupted', reason: `${pageId} 上次出纸中断且未点收，按记录从 ${pageId} 恢复出纸。` }
      }
      if (sheet.status === 'printing') {
        return { pageId, kind: 'printing-stale', reason: `${pageId} 停在出纸中（可能中断/刷新），按点收记录恢复该页输出。` }
      }
      if (sheet.status === 'printed') {
        return { pageId, kind: 'ready-accept', reason: `${pageId} 已出纸待师傅点收。` }
      }
    }
  }
  return { pageId: null, kind: 'all-done', reason: '本套纸页已全部点收。' }
}

export function defaultAcceptKey(setId: string, pageId: string, generation: number): string {
  return `accept:${setId}:${pageId}:g${generation}`
}
