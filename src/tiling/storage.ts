import { meta } from '../core/workspace'
import type { TilingPersisted } from './types'

const key = meta.slug + ':tiling:v1'

export function loadTiling(): TilingPersisted | undefined {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return undefined
    const data = JSON.parse(raw) as TilingPersisted
    if (data.schema !== 1 || !Array.isArray(data.revisions) || !data.params || !data.ledger?.sheets) return undefined
    return data
  } catch {
    return undefined
  }
}

export function saveTiling(state: TilingPersisted): string {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存拼印点收记录，请导出 JSON 备份后清理存储空间。'
  }
}

export function clearTilingStorage() {
  try { localStorage.removeItem(key) } catch { /* 忽略 */ }
}

export { key as tilingStorageKey }
