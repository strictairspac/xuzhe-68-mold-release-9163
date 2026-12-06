<script setup lang="ts">
import { computed, ref } from 'vue'
import { assemblyModel } from '../../tiling/printLayout'
import type { ContourVersion, TilingPlan } from '../../tiling/types'

const props = defineProps<{ plan: TilingPlan; contour: ContourVersion }>()
const svgRef = ref<SVGSVGElement | null>(null)
const model = computed(() => assemblyModel(props.plan, props.contour))

defineExpose({
  svgEl: () => svgRef.value,
  model: () => model.value,
})
</script>

<template>
  <figure class="til-figure" data-tiling-assembly>
    <figcaption>
      <span>整版拼印示意（坐标单位 mm，视图按比例缩放；打印页另出 1:1 文件）</span>
      <span class="til-figure-scale">链长 {{ Math.round(model.widthMm) }} × {{ Math.round(model.heightMm) }} mm 画布</span>
    </figcaption>
    <div class="til-svg-wrap">
      <svg ref="svgRef" class="til-svg" :viewBox="model.viewBox" role="img" aria-label="纸样拼版与接缝示意图"
        xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id="til-hatch" width="3" height="3" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
            <line x1="0" y1="0" x2="0" y2="3" stroke="#c0392b" stroke-width="0.5" opacity="0.55" />
          </pattern>
        </defs>
        <rect :x="0" :y="0" :width="model.widthMm" :height="model.heightMm" fill="#fbfaf6" />

        <!-- 截面站线 -->
        <g class="til-stations">
          <line v-for="s in model.stations" :key="'st' + s.x" :x1="s.sx" :y1="24" :x2="s.sx" :y2="model.pageTopY - 4"
            stroke="#9aa7ab" stroke-width="0.3" stroke-dasharray="1.5 1.2" />
          <text v-for="s in model.stations" :key="'stl' + s.x" :x="s.sx" :y="16" text-anchor="middle" class="til-station-label">{{ s.label }}</text>
        </g>

        <!-- 纸页框 -->
        <g v-for="page in model.pages" :key="page.pageId">
          <rect :x="page.x" :y="page.y" :width="page.w" :height="page.h" rx="1.2"
            :class="['til-page', page.availability]" />
          <text :x="page.x + 6" :y="page.y + 20" class="til-page-label">{{ page.pageId }} · {{ page.availability === 'tonight' ? '今晚贴' : '明早到' }}</text>
        </g>

        <!-- 搭边带 -->
        <g v-for="band in model.bands" :key="band.seamId">
          <rect :x="band.x" :y="model.pageTopY" :width="band.w" :height="model.pageBottomY - model.pageTopY"
            fill="url(#til-hatch)" stroke="#c0392b" stroke-width="0.35" />
        </g>

        <!-- 轮廓 -->
        <path :d="model.contourD" class="til-contour" />

        <!-- 接缝中线 -->
        <g v-for="line in model.seamLines" :key="'sl' + line.id">
          <line :x1="line.x" :y1="line.y1" :x2="line.x" :y2="line.y2" class="til-seam-line" />
          <text :x="line.x" :y="model.seamLabelY" text-anchor="middle" class="til-seam-label">
            {{ model.bands.find(b => b.seamId === line.id)?.label }}
          </text>
        </g>

        <!-- 对位线 -->
        <g v-for="mark in model.marks" :key="mark.id">
          <circle :cx="mark.x" :cy="mark.y" r="1.6" class="til-mark-dot" />
          <line :x1="mark.x - 3.2" :y1="mark.y" :x2="mark.x + 3.2" :y2="mark.y" class="til-mark-cross" />
          <line :x1="mark.x" :y1="mark.y - 3.2" :x2="mark.x" :y2="mark.y + 3.2" class="til-mark-cross" />
          <text :x="mark.x + 4.5" :y="mark.position === 'top' ? mark.y - 6 : mark.y + 12" class="til-mark-label">{{ mark.id }}</text>
        </g>

        <!-- 倒扣尖角 -->
        <g v-for="c in model.criticals" :key="c.id">
          <path :d="`M ${c.x} ${c.y - 5} L ${c.x + 5} ${c.y} L ${c.x} ${c.y + 5} L ${c.x - 5} ${c.y} Z`" class="til-tip" />
          <text :x="c.x + 7" :y="c.y - 7" class="til-tip-label">{{ c.id }} 倒扣尖角</text>
        </g>

        <!-- 今晚 / 明早范围括号 -->
        <g v-for="b in model.brackets" :key="b.tone + b.y">
          <line :x1="b.x1" :y1="b.y" :x2="b.x2" :y2="b.y" :class="['til-bracket', b.tone]" />
          <line :x1="b.x1" :y1="b.y - 3" :x2="b.x1" :y2="b.y + 3" :class="['til-bracket', b.tone]" />
          <line :x1="b.x2" :y1="b.y - 3" :x2="b.x2" :y2="b.y + 3" :class="['til-bracket', b.tone]" />
          <text :x="(b.x1 + b.x2) / 2" :y="b.y + 15" text-anchor="middle" :class="['til-bracket-label', b.tone]">{{ b.label }}</text>
        </g>
      </svg>
    </div>
    <div class="til-legend">
      <span><i class="lg lg-page-tonight" />今晚两页 P1/P2</span>
      <span><i class="lg lg-page-tomorrow" />明早 P3</span>
      <span><i class="lg lg-band" />5 mm 搭边带</span>
      <span><i class="lg lg-seam" />接缝中线</span>
      <span><i class="lg lg-mark" />搭边对位线</span>
      <span><i class="lg lg-tip" />倒扣尖角（须留在单页内）</span>
    </div>
  </figure>
</template>

<style scoped>
.til-figure { margin: 0; border: 1px solid var(--line); background: var(--panel); }
.til-figure figcaption { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 12px 16px; font-size: 13px; color: var(--muted); border-bottom: 1px solid var(--line); }
.til-figure-scale { font-family: var(--code); font-size: 12px; }
.til-svg-wrap { overflow: auto; padding: 10px; background: var(--bg); }
.til-svg { display: block; width: 100%; min-width: 760px; height: auto; }
.til-station-label { font-size: 7px; fill: var(--muted); font-family: var(--code); paint-order: stroke; stroke: #fbfaf6; stroke-width: 1.6px; stroke-linejoin: round; }
.til-page { stroke-width: 0.5; }
.til-page.tonight { fill: color-mix(in oklch, var(--accent-soft) 70%, #fff); stroke: var(--accent); }
.til-page.tomorrow { fill: #ece7da; stroke: #8a8372; stroke-dasharray: 3 2; }
.til-page-label { font-size: 8px; font-weight: 700; fill: var(--fg); paint-order: stroke; stroke: #fbfaf6; stroke-width: 1.8px; stroke-linejoin: round; }
.til-page-range { font-size: 6.5px; fill: var(--muted); font-family: var(--code); }
.til-contour { fill: rgba(32, 48, 51, 0.07); stroke: #203033; stroke-width: 0.9; stroke-linejoin: miter; }
.til-seam-line { stroke: #c0392b; stroke-width: 0.7; stroke-dasharray: 3 2.2; }
.til-seam-label { font-size: 7.5px; font-weight: 700; fill: #b03a2e; paint-order: stroke; stroke: #fbfaf6; stroke-width: 1.6px; stroke-linejoin: round; }
.til-mark-cross { stroke: #14181a; stroke-width: 0.55; }
.til-mark-dot { fill: #fff; stroke: #14181a; stroke-width: 0.5; }
.til-mark-label { font-size: 6.2px; fill: #14181a; font-family: var(--code); paint-order: stroke; stroke: #fbfaf6; stroke-width: 1.5px; stroke-linejoin: round; }
.til-tip { fill: #fff; stroke: #d23b2f; stroke-width: 0.9; }
.til-tip-label { font-size: 8px; font-weight: 700; fill: #b3261e; paint-order: stroke; stroke: #fbfaf6; stroke-width: 1.8px; stroke-linejoin: round; }
.til-bracket { stroke-width: 0.8; }
.til-bracket.tonight { stroke: var(--accent); }
.til-bracket.tomorrow { stroke: #8a8372; }
.til-bracket-label { font-size: 8px; font-weight: 600; paint-order: stroke; stroke: #fbfaf6; stroke-width: 1.6px; stroke-linejoin: round; }
.til-bracket-label.tonight { fill: var(--accent); }
.til-bracket-label.tomorrow { fill: #6f6757; }
.til-legend { display: flex; flex-wrap: wrap; gap: 14px; padding: 10px 16px; border-top: 1px solid var(--line); font-size: 12.5px; color: var(--muted); }
.til-legend span { display: inline-flex; align-items: center; gap: 6px; }
.lg { width: 16px; height: 10px; display: inline-block; border: 1px solid var(--line); }
.lg-page-tonight { background: var(--accent-soft); border-color: var(--accent); }
.lg-page-tomorrow { background: #ece7da; border-color: #8a8372; }
.lg-band { background: repeating-linear-gradient(45deg, #c0392b 0 2px, transparent 2px 4px); }
.lg-seam { height: 0; border: 0; border-top: 2px dashed #c0392b; width: 18px; }
.lg-mark { border: 0; width: 12px; height: 12px; background:
  linear-gradient(#14181a,#14181a) center/100% 1.5px no-repeat,
  linear-gradient(#14181a,#14181a) center/1.5px 100% no-repeat; }
.lg-tip { width: 11px; height: 11px; transform: rotate(45deg); background: #fff; border: 2px solid #d23b2f; }
</style>
