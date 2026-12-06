import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import { tiling } from './workspace'

export const useTiling = defineStore('tiling', () => {
  const state = shallowRef(tiling.state())
  tiling.subscribe(() => { state.value = tiling.state() })
  return { state }
})

export { tiling }
