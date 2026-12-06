// 纸样拼印领域模型：所有几何量均以毫米（mm）为单位，打印按 1:1 实物大小。

export type Pt = { x: number; y: number }

/** 纸页规格：alongMm 为拼印轴（x 向）纸长，crossMm 为另一向纸宽。 */
export type PaperSpec = {
  id: string
  name: string
  alongMm: number
  crossMm: number
  /** 纸边留给裁切线/打印机不可印区的边距 */
  marginMm: number
}

export type CriticalKind = 'undercut-tip' | 'sharp-corner'

export type CriticalPoint = {
  id: string
  label: string
  x: number
  y: number
  kind: CriticalKind
}

export type SectionStation = { x: number; label: string }

/** 一版轮廓（初版 A / 改轮廓后的补印版 B …）。 */
export type ContourVersion = {
  id: string
  setId: string
  revision: string
  label: string
  at: string
  note: string
  points: Pt[]
  criticals: CriticalPoint[]
  stations: SectionStation[]
  /** 轮廓几何指纹（规范化坐标的 FNV-1a） */
  hash: string
}

export type PlanPolicy = 'safe-center' | 'tonight-first' | 'seam-station'
export type SheetAvailability = 'tonight' | 'tomorrow'
export type Edition = 'front' | 'back'

export type TilingParams = {
  paper: PaperSpec
  /** 相邻纸页搭边宽度，车间规定 5 mm */
  overlapMm: number
  /** 倒扣尖角距搭边带边缘的最小安全距 */
  tipClearanceMm: number
  /** 今晚在手纸页数 */
  tonightSheets: number
  policy: PlanPolicy
  /** 锚点候选的取整步长（mm） */
  snapMm: number
}

export type PageWindow = {
  index: number
  pageId: string
  /** 该页印样窗口在纸样坐标系中的起点（沿拼印轴） */
  windowStart: number
  /** 窗口终点 = windowStart + tileLengthMm */
  windowEnd: number
  availability: SheetAvailability
}

export type RegistrationMark = {
  id: string
  seamId: string
  /** 对位线在纸样坐标系中的公共位置：相邻两页印同一坐标，搭边合拢后重合 */
  x: number
  y: number
  position: 'top' | 'bottom'
  label: string
  /** 同一对位线在相邻两页上的局部位置与距搭边外缘的偏移 */
  pair: { pageId: string; localAlongMm: number; overlapEdgeOffsetMm: number }[]
}

export type SeamBand = {
  id: string
  /** 相邻两页 pageId */
  between: [string, string]
  /** 5 mm 搭边带在纸样坐标中的区间 [bandStart, bandEnd] */
  bandStart: number
  bandEnd: number
  /** 接缝中线（搭边中央的接缝/裁切线） */
  lineX: number
  marks: RegistrationMark[]
}

export type TipPlacement = {
  criticalId: string
  label: string
  x: number
  y: number
  /** 尖角完整落入的纸页 */
  pageId: string
  nearestSeamId: string
  /** 尖角到最近搭边带边缘的净距；落在带内为 0 */
  gapToBandMm: number
  clearanceOk: boolean
}

export type PlanDiagnostic = { level: 'ok' | 'warn' | 'error'; code: string; message: string }

/** 锁定的接缝网格：改轮廓补印时沿用同一套页窗与接缝坐标。 */
export type GridSpec = {
  setId: string
  gridId: string
  axis: 'x'
  paper: PaperSpec
  overlapMm: number
  tipClearanceMm: number
  snapMm: number
  policy: PlanPolicy
  pageCount: number
  anchor: number
  tileLengthMm: number
  stepMm: number
}

export type TilingPlan = {
  setId: string
  gridId: string
  edition: Edition
  axis: 'x'
  params: TilingParams
  grid: GridSpec
  contourRef: { revision: string; hash: string }
  bounds: { xMin: number; xMax: number; yMin: number; yMax: number }
  /** 单页有效印长 T = paper.alongMm - 2*marginMm */
  tileLengthMm: number
  /** 页窗步进 d = T - overlapMm */
  stepMm: number
  anchor: number
  pageCount: number
  pages: PageWindow[]
  seams: SeamBand[]
  tipPlacements: TipPlacement[]
  /** 今晚在手页（前 tonightSheets 页）覆盖到的轮廓区间 */
  tonightRange: { start: number; end: number; lengthMm: number; pageIds: string[] }
  /** 明早到纸页覆盖的轮廓区间（与今晚区间在接缝搭边处衔接） */
  tomorrowRange: { start: number; end: number; lengthMm: number; pageIds: string[] } | null
  coverageOk: boolean
  crossAxisOk: boolean
  constraintsOk: boolean
  gridLocked: boolean
  diagnostics: PlanDiagnostic[]
}

export type TwoSheetTipReport = {
  criticalId: string
  label: string
  x: number
  /** 所有合法两页锚点下，是否每一条接缝带都盖住该尖角 */
  everyBandCoversTip: boolean
  /** 尖角到接缝带的最小/最大净距（mm） */
  minGapMm: number
  maxGapMm: number
  /** 所有可能接缝中线的滑动范围是否包含尖角坐标 */
  seamLineTravel: { min: number; max: number }
  /** 所有合法挪缝位置下接缝搭边带（5mm 区间）的滑动并集 */
  seamBandTravel: { min: number; max: number }
}

export type TwoSheetDiagnosis = {
  pageCount: number
  covers: boolean
  coverageSpanMm: number
  patternLengthMm: number
  /** 合法锚点区间（页窗起点 A） */
  anchorRange: { min: number; max: number }
  /** 单条接缝带位置的滑动并集 */
  seamBandUnion: { min: number; max: number }
  tipReports: TwoSheetTipReport[]
  feasibleWithClearance: boolean
  reason: string
}

export type PlanComputation = {
  diagnosis: TwoSheetDiagnosis
  /** 每个页数下按策略排序的可行方案（含未过安全距的候选仅作诊断） */
  plansByCount: Record<number, TilingPlan[]>
  recommended: TilingPlan
  /** 推荐方案的候选总数与被否方案说明 */
  candidateCount: number
}

/** 清单中一页的档案（原套组成）。 */
export type PageManifest = {
  pageId: string
  index: number
  windowStart: number
  windowEnd: number
  availability: SheetAvailability
  contourRevision: string
  contourHash: string
  contentHash: string
  /** 该页当前印张的补印代数：1 = 初印，2 = 第一次补印 … */
  generation: number
  reprintOf?: string
}

export type TileSetManifest = {
  kind: 'tiling-manifest'
  setId: string
  title: string
  gridId: string
  createdAt: string
  grid: GridSpec
  contour: { revision: string; hash: string }
  pages: PageManifest[]
  overlapMm: number
}

/** 一张实际点收的纸页所携带的版本标签（来自点收记录）。 */
export type SheetTag = {
  setId: string
  gridId: string
  pageId: string
  windowStart: number
  windowEnd: number
  contourRevision: string
  contourHash: string
  contentHash: string
  generation: number
}

export type ReassemblyCheck = { id: string; label: string; ok: boolean; detail: string }
export type ReassemblyResult = {
  ok: boolean
  canAssemble: boolean
  checks: ReassemblyCheck[]
  missing: string[]
  duplicate: string[]
  gridMismatch: string[]
  mixedRevisions: { pageId: string; revision: string; generation: number }[]
  alignmentOk: boolean
  coverageOk: boolean
}

// ---- 逐张点收台账（纯数据 + 纯函数归并，便于中断恢复与幂等重试） ----

export type SheetStatus = 'pending' | 'printing' | 'printed' | 'interrupted' | 'accepted'

export type LedgerEventType =
  | 'print-start'
  | 'print-done'
  | 'print-interrupt'
  | 'resume-print'
  | 'accept'
  | 'accept-retry-duplicate'

export type LedgerEvent = {
  seq: number | null
  at: string
  type: LedgerEventType
  pageId: string
  message: string
  idempotencyKey?: string
}

export type SheetReceipt = {
  setId: string
  pageId: string
  status: SheetStatus
  printAttempts: number
  accepted: boolean
  acceptedSeq: number | null
  acceptedAt: string | null
  acceptKey: string | null
  tag: SheetTag | null
  events: LedgerEvent[]
}

export type SheetLedger = {
  kind: 'sheet-receipt-ledger'
  setId: string
  nextSeq: number
  sheets: Record<string, SheetReceipt>
  log: LedgerEvent[]
}

export type ReprintJob = {
  id: string
  setId: string
  pageId: string
  contourRevision: string
  contourHash: string
  contentHash: string
  generation: number
  reason: string
  at: string
}

export type TilingPersisted = {
  schema: 1
  setId: string
  title: string
  revisions: ContourVersion[]
  activeRevisionId: string
  params: TilingParams
  edition: Edition
  thirdArrived: boolean
  ledger: SheetLedger
  reprintJobs: ReprintJob[]
  updatedAt: string
}
