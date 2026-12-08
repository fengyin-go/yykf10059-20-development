/**
 * 笔记 → 缺陷 一次办理的领域内核（Vue 工作台侧）。
 *
 * 与手机端 public/desk/desk-core.js 共用同一份 localStorage 契约：
 *  - patrol-notes:entries      工作台数据层（note / defect 等模块行）
 *  - patrol-notes:note-flow:v1 领取与转办台账（幂等事实来源）
 *
 * 不变量：
 *  1. 转办按笔记稳定 key 幂等，重复提交只认首次缺陷号；
 *  2. 首次转办固化原文快照，后续补写不覆盖；
 *  3. 待登记判定只看转办台账，关联设备 / 待办标记均不能移走笔记；
 *  4. 同名笔记以 key（note:<id>）区分，不同现场可独立办理；
 *  5. 结果按最近采集时间倒序。
 */
import type { EntryRow } from '@/data/types'

export const ENTRIES_KEY = 'patrol-notes:entries'
export const FLOW_KEY = 'patrol-notes:note-flow:v1'
export const SEED_FLAG_KEY = 'patrol-notes:note-flow-seeded:v1'
export const CHANNEL_NAME = 'patrol-notes-flow'
export const CHANGE_EVENT = 'patrol-notes:flow-changed'
export const ACCEPT_DELAY_MS = 500

export const DEFECT_WORDS = [
  '泄漏', '漏水', '渗漏', '漏液', '漏油', '泵', '异响', '异音', '噪声', '震动', '振动',
  '过热', '温度偏高', '高温', '冒烟', '起火', '焦糊', '锈蚀', '腐蚀', '松动', '破裂',
  '裂纹', '断裂', '变形', '故障', '报警', '停机', '超压', '压力波动', '压力异常',
  '缺油', '堵塞', '漏电', '火花', '积水', '故障码',
]

export interface ClaimRecord {
  key: string
  claimedAt: string
  by: string
}

export interface TransferEvent {
  at: string
  type: 'submit' | 'duplicate' | 'accepted'
  page?: string
}

export type TransferStatus = 'accepting' | 'accepted'

export interface TransferRecord {
  key: string
  noteId: string | number
  origin: string
  defectId: number
  defectCode: string
  status: TransferStatus
  requestedAt: string
  acceptedAt: string | null
  keyword: string
  operator: string
  sourceText: string
  sourceName: string
  sourceRegion: string
  sourceCollectedAt: string
  attempts: number
  duplicates: number
  events: TransferEvent[]
}

export interface NoteFlowState {
  version: number
  rev: number
  updatedAt?: string
  claims: Record<string, ClaimRecord>
  transfers: Record<string, TransferRecord>
}

export interface FieldNote {
  key: string
  id: string | number
  row: EntryRow
  name: string
  region: string
  text: string
  collectedAt: number
  pumpNo: string
  equipmentCode: string
}

export interface FilterOptions {
  keyword?: string
  region?: string
  scope?: 'pending' | 'all' | 'transferred'
  flow?: NoteFlowState
}

export interface TransferResult {
  ok: boolean
  duplicate: boolean
  transfer: TransferRecord
  defectCode: string
}

export interface RetrieveResult {
  ok: boolean
  pending?: boolean
  transfer: TransferRecord | null
  defectCode: string | null
  defect: EntryRow | null
  message?: string
}

// ── 存储基础 ─────────────────────────────────────────────────

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

export function nowISO(): string {
  return new Date().toISOString()
}

let pageIdValue = ''
export function pageId(): string {
  if (!pageIdValue) pageIdValue = `page-${Math.random().toString(36).slice(2, 8)}`
  return pageIdValue
}

function readJSON<T>(key: string, fallback: T): T {
  const ls = storage()
  if (!ls) return fallback
  try {
    const raw = ls.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJSON(key: string, value: unknown): void {
  storage()?.setItem(key, JSON.stringify(value))
}

export function loadEntries(): Record<string, EntryRow[]> {
  const obj = readJSON<Record<string, EntryRow[]> | null>(ENTRIES_KEY, null)
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}
}

export function saveEntries(entries: Record<string, EntryRow[]>): void {
  writeJSON(ENTRIES_KEY, entries)
  emitChange({ kind: 'entries' })
}

export function loadFlow(): NoteFlowState {
  const flow = readJSON<Partial<NoteFlowState> | null>(FLOW_KEY, null)
  if (flow && flow.claims && flow.transfers) {
    return { version: 1, rev: flow.rev ?? 0, claims: flow.claims, transfers: flow.transfers }
  }
  return { version: 1, rev: 0, claims: {}, transfers: {} }
}

export function saveFlow(flow: NoteFlowState): void {
  flow.version = 1
  flow.rev = (Number(flow.rev) || 0) + 1
  flow.updatedAt = nowISO()
  writeJSON(FLOW_KEY, flow)
  emitChange({ kind: 'flow', rev: flow.rev })
}

// ── 跨页面通知 ────────────────────────────────────────────────

let channel: BroadcastChannel | null | undefined
function getChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel
  try {
    channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null
    if (channel) channel.onmessage = () => emitLocalChange()
  } catch {
    channel = null
  }
  return channel
}

export function emitChange(detail: Record<string, unknown> = {}): void {
  try {
    getChannel()?.postMessage({ type: 'change', at: Date.now(), ...detail })
  } catch {
    /* ignore */
  }
  emitLocalChange(detail)
}

function emitLocalChange(detail: Record<string, unknown> = {}): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail }))
    }
  } catch {
    /* ignore */
  }
}

export function onFlowChange(handler: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const wrapped = () => handler()
  const storageHandler = (e: StorageEvent) => {
    if (e.key === FLOW_KEY || e.key === ENTRIES_KEY) handler()
  }
  window.addEventListener(CHANGE_EVENT, wrapped)
  window.addEventListener('storage', storageHandler)
  return () => {
    window.removeEventListener(CHANGE_EVENT, wrapped)
    window.removeEventListener('storage', storageHandler)
  }
}

// ── 情景播种数据（与 public/desk/desk-core.js 保持一致） ───────

export const FIXTURE_EQUIPMENT: EntryRow[] = [
  {
    id: 101, status: '已确认', pending: false, abnormal: false,
    设备编号: 'EQUI-PUMP-01', 设备名称: '1号给水泵', 型号规格: 'GSB-200',
    所属区域: '北区·给水泵房', 登记编号: 'EQUI-PUMP-01', 负责人: '设备班',
    生效版本: 'v1.0', 附注: '',
  },
  {
    id: 102, status: '已确认', pending: false, abnormal: false,
    设备编号: 'EQUI-PUMP-03', 设备名称: '3号循环泵', 型号规格: 'CYL-300',
    所属区域: '东区·一泵站', 登记编号: 'EQUI-PUMP-03', 负责人: '设备班',
    生效版本: 'v1.0', 附注: '',
  },
  {
    id: 103, status: '已确认', pending: false, abnormal: false,
    设备编号: 'EQUI-COOL-02', 设备名称: '2号冷却塔风机', 型号规格: 'LF-2',
    所属区域: '南区·冷却塔', 登记编号: 'EQUI-COOL-02', 负责人: '设备班',
    生效版本: 'v1.0', 附注: '',
  },
]

export const FIXTURE_NOTES: EntryRow[] = [
  {
    id: 101, status: '待确认', pending: true, abnormal: false, origin: 'seed',
    记录时间: '2026-12-08T08:10:00+08:00',
    记录地点: '3号循环泵',
    简要描述: '3号循环泵（泵号 PUMP-03）巡检发现驱动端异响，轴承位温度偏高，机械密封处疑似泄漏，需转缺陷处理。',
    待办标记: '待登记', 登记编号: 'NOTE-101', 负责人: '值班员', 生效版本: 'v1.0', 附注: '',
    区域: '东区·一泵站', 泵号: 'PUMP-03',
  },
  {
    id: 102, status: '草稿', pending: true, abnormal: false, origin: 'seed',
    记录时间: '2026-12-07T16:40:00+08:00',
    记录地点: '3号循环泵',
    简要描述: '西区二泵站的3号循环泵开机后振动明显，地脚螺栓松动，运行声音异常，需安排紧固处理。',
    待办标记: '待登记', 登记编号: 'NOTE-102', 负责人: '值班员', 生效版本: 'v1.0', 附注: '',
    区域: '西区·二泵站', 泵号: 'PUMP-03W',
  },
  {
    id: 103, status: '已确认', pending: false, abnormal: false, origin: 'seed',
    记录时间: '2026-12-08T09:05:00+08:00',
    记录地点: '1号给水泵',
    简要描述: '1号给水泵（泵号 GSB-01）出口法兰渗漏，压力表波动大，地面有少量积水，暂未外溢。',
    待办标记: '已关联设备', 登记编号: 'NOTE-103', 负责人: '值班员', 生效版本: 'v1.0',
    附注: '关联设备:EQUI-PUMP-01',
    区域: '北区·给水泵房', 泵号: 'GSB-01', 关联设备编号: 'EQUI-PUMP-01',
  },
  {
    id: 104, status: '待确认', pending: true, abnormal: false, origin: 'seed',
    记录时间: '2026-12-08T07:50:00+08:00',
    记录地点: '2号冷却塔风机',
    简要描述: '2号冷却塔风机叶片有异响，振动检测值超标，建议停机检查叶片动平衡。',
    待办标记: '待登记', 登记编号: 'NOTE-104', 负责人: '值班员', 生效版本: 'v1.0', 附注: '',
    区域: '南区·冷却塔',
  },
  {
    id: 105, status: '草稿', pending: true, abnormal: false, origin: 'seed',
    记录时间: '2026-12-06T10:20:00+08:00',
    记录地点: '5号排污泵',
    简要描述: '集水坑水位偏高，5号排污泵泵体渗漏，启停频繁，疑似浮球故障。',
    待办标记: '待登记', 登记编号: 'NOTE-105', 负责人: '值班员', 生效版本: 'v1.0', 附注: '',
    区域: '东区·一泵站', 泵号: 'PW-05',
  },
  {
    id: 106, status: '已确认', pending: false, abnormal: false, origin: 'seed',
    记录时间: '2026-12-08T10:00:00+08:00',
    记录地点: '厂区主干道',
    简要描述: '今日巡检路线畅通，宣传栏内容已更新，绿化浇水正常，无异常。',
    待办标记: '无需转办', 登记编号: 'NOTE-106', 负责人: '值班员', 生效版本: 'v1.0', 附注: '',
    区域: '中区·办公区',
  },
]

export function ensureNoteWorkflowSeed(): { seeded: boolean; reason?: string } {
  const ls = storage()
  if (!ls) return { seeded: false, reason: 'no-storage' }
  if (ls.getItem(SEED_FLAG_KEY)) return { seeded: false, reason: 'flag' }
  const entries = loadEntries()
  const hasNotes = Array.isArray(entries.note) && entries.note.length > 0
  if (hasNotes) {
    writeJSON(SEED_FLAG_KEY, { at: nowISO(), reason: 'existing-notes' })
    return { seeded: false, reason: 'existing' }
  }
  entries.note = JSON.parse(JSON.stringify(FIXTURE_NOTES)) as EntryRow[]
  if (!Array.isArray(entries.equipment) || entries.equipment.length === 0) {
    entries.equipment = JSON.parse(JSON.stringify(FIXTURE_EQUIPMENT)) as EntryRow[]
  }
  if (!Array.isArray(entries.defect)) entries.defect = []
  writeJSON(ENTRIES_KEY, entries)
  writeJSON(SEED_FLAG_KEY, { at: nowISO(), reason: 'fixture' })
  return { seeded: true }
}

// ── 旧手机 IndexedDB 观察记录迁移（与 desk-core 对齐） ─────────

interface DeskObservation {
  id?: string
  site?: string
  note?: string
  created?: string
  region?: string
  area?: string
  point?: { lat?: number; lon?: number; accuracy?: number }
}

function openDeskDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用'))
      return
    }
    const request = indexedDB.open('field-notebook-v1', 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('observations')) {
        request.result.createObjectStore('observations', { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function migrateDeskObservations(): Promise<number> {
  let observations: DeskObservation[] = []
  try {
    const db = await openDeskDB()
    observations = await new Promise<DeskObservation[]>((resolve, reject) => {
      const request = db.transaction('observations', 'readonly').objectStore('observations').getAll()
      request.onsuccess = () => resolve(Array.isArray(request.result) ? (request.result as DeskObservation[]) : [])
      request.onerror = () => reject(request.error)
    })
  } catch {
    return 0
  }
  if (!observations.length) return 0

  const entries = loadEntries()
  const notes = Array.isArray(entries.note) ? entries.note : []
  const existingDeskIds = new Set(notes.map((n) => String(n.deskId ?? '')))
  let maxId = notes.reduce((m, n) => Math.max(m, Number(n.id) || 0), 0)
  let added = 0
  for (const obs of observations) {
    const deskId = String(obs.id ?? '')
    if (!deskId || existingDeskIds.has(deskId)) continue
    maxId += 1
    const created = obs.created || nowISO()
    const row: EntryRow = {
      id: maxId,
      status: '草稿',
      pending: true,
      abnormal: false,
      origin: 'desk',
      deskId,
      记录时间: created,
      记录地点: String(obs.site ?? '未命名点位'),
      简要描述: String(obs.note ?? ''),
      待办标记: '待登记',
      登记编号: `NOTE-DESK-${maxId}`,
      负责人: '',
      生效版本: 'v1.0',
      附注: obs.point ? `定位：${obs.point.lat?.toFixed?.(5) ?? ''}, ${obs.point.lon?.toFixed?.(5) ?? ''}` : '',
      区域: String(obs.region ?? obs.area ?? ''),
    }
    notes.push(row)
    existingDeskIds.add(deskId)
    added += 1
  }
  if (added) {
    entries.note = notes
    writeJSON(ENTRIES_KEY, entries)
    emitChange({ kind: 'entries' })
  }
  return added
}

// ── 统一笔记视图 ──────────────────────────────────────────────

export function noteKey(row: EntryRow): string {
  return `note:${row.id ?? ''}`
}

export function noteName(row: EntryRow): string {
  return String(
    row['记录地点'] ?? row['点位名称'] ?? row.site ?? row.name ?? row['简要描述'] ?? row.note ?? '未命名笔记',
  ).trim()
}

export function noteRegion(row: EntryRow): string {
  return String(row['区域'] ?? row['巡检区域'] ?? row['所属区域'] ?? row.region ?? row.area ?? '').trim()
}

export function noteText(row: EntryRow): string {
  return String(row['简要描述'] ?? row.note ?? row.text ?? row.description ?? '')
}

export function noteCollectedAt(row: EntryRow): number {
  const raw = row['记录时间'] ?? row['采集时间'] ?? row.collectedAt ?? row.created ?? row.collectTime
  if (raw === undefined || raw === null || raw === '') return 0
  const normalized = typeof raw === 'string' ? raw.replace(' ', 'T') : String(raw)
  const t = Date.parse(normalized)
  return Number.isNaN(t) ? 0 : t
}

export function notePumpNo(row: EntryRow): string {
  const explicit = row['泵号'] ?? row.pumpNo
  if (explicit) return String(explicit)
  const text = noteText(row)
  const labeled = text.match(/(?:泵号|泵编号)\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9#\-_]*)/)
  if (labeled) return labeled[1]
  const numbered = text.match(/(\d+\s*#?\s*泵)/)
  return numbered ? numbered[1].replace(/\s+/g, '') : ''
}

export function toFieldNote(row: EntryRow): FieldNote {
  return {
    key: noteKey(row),
    id: row.id,
    row,
    name: noteName(row),
    region: noteRegion(row),
    text: noteText(row),
    collectedAt: noteCollectedAt(row),
    pumpNo: notePumpNo(row),
    equipmentCode: String(row['关联设备编号'] ?? row.equipmentCode ?? ''),
  }
}

export function loadFieldNotes(): FieldNote[] {
  ensureNoteWorkflowSeed()
  const entries = loadEntries()
  const notes = Array.isArray(entries.note) ? entries.note : []
  return notes.map(toFieldNote)
}

export async function loadFieldNotesAsync(): Promise<FieldNote[]> {
  await migrateDeskObservations()
  return loadFieldNotes()
}

export function listEquipment(): { code: string; name: string; region: string }[] {
  const entries = loadEntries()
  return (Array.isArray(entries.equipment) ? entries.equipment : [])
    .map((e) => ({
      code: String(e['设备编号'] ?? '').trim(),
      name: String(e['设备名称'] ?? '').trim(),
      region: String(e['所属区域'] ?? '').trim(),
    }))
    .filter((e) => e.code)
}

export function listDefectRows(): EntryRow[] {
  return Array.isArray(loadEntries().defect) ? loadEntries().defect : []
}

// ── 筛选排序 ──────────────────────────────────────────────────

function keywordTerms(keyword: string): string[] {
  return keyword.split(/[\s,，、;；|/]+/).map((s) => s.trim()).filter(Boolean)
}

export function detectKeyword(text: string): string {
  return DEFECT_WORDS.find((w) => String(text ?? '').includes(w)) ?? ''
}

export function filterFieldNotes(notes: FieldNote[], options: FilterOptions = {}): FieldNote[] {
  const { keyword = '', region = '', scope = 'pending', flow = loadFlow() } = options
  const terms = keywordTerms(keyword)
  const regionQ = region.trim()

  const matched = notes.filter((n) => {
    const hay = [
      n.text, n.name, n.region, n.pumpNo, n.equipmentCode,
      String(n.row['附注'] ?? ''), String(n.row['待办标记'] ?? ''),
    ].join('\n')

    if (terms.length > 0) {
      const lower = hay.toLowerCase()
      if (!terms.some((t) => lower.includes(t.toLowerCase()))) return false
    } else if (!DEFECT_WORDS.some((w) => hay.includes(w))) {
      return false
    }

    if (regionQ) {
      const regionHay = `${n.region}\n${n.name}\n${String(n.row['记录地点'] ?? '')}`
      if (!regionHay.includes(regionQ)) return false
    }

    const transferred = Boolean(flow.transfers[n.key])
    if (scope === 'pending' && transferred) return false
    if (scope === 'transferred' && !transferred) return false
    return true
  })

  return matched.sort((a, b) => {
    if (b.collectedAt !== a.collectedAt) return b.collectedAt - a.collectedAt
    return a.key.localeCompare(b.key, 'zh-Hans-CN')
  })
}

// ── 行级辅助 ──────────────────────────────────────────────────

function findNoteRow(entries: Record<string, EntryRow[]>, key: string): EntryRow | null {
  const id = key.startsWith('note:') ? key.slice(5) : key
  const notes = Array.isArray(entries.note) ? entries.note : []
  return notes.find((n) => String(n.id) === String(id)) ?? null
}

function patchNoteRow(key: string, mutator: (row: EntryRow) => void): EntryRow | null {
  const entries = loadEntries()
  const row = findNoteRow(entries, key)
  if (!row) return null
  mutator(row)
  saveEntries(entries)
  return row
}

function nextNumericId(rows: EntryRow[] | undefined): number {
  return Math.max(0, ...(Array.isArray(rows) ? rows : []).map((r) => Number(r.id) || 0)) + 1
}

function nextDefectCode(entries: Record<string, EntryRow[]>, at: Date = new Date()): string {
  const ymd = `${at.getFullYear()}${String(at.getMonth() + 1).padStart(2, '0')}${String(at.getDate()).padStart(2, '0')}`
  const pattern = new RegExp(`^DEFE-${ymd}-(\\d+)$`)
  let seq = 1
  for (const defect of Array.isArray(entries.defect) ? entries.defect : []) {
    const match = String(defect['登记编号'] ?? '').match(pattern)
    if (match) seq = Math.max(seq, Number(match[1]) + 1)
  }
  for (const transfer of Object.values(loadFlow().transfers)) {
    const match = String(transfer.defectCode ?? '').match(pattern)
    if (match) seq = Math.max(seq, Number(match[1]) + 1)
  }
  return `DEFE-${ymd}-${String(seq).padStart(3, '0')}`
}

function severityOf(text: string): '严重' | '一般' {
  if (/严重|起火|冒烟|火花|破裂|断裂|停机|漏电/.test(text)) return '严重'
  return '一般'
}

// ── 领取 ──────────────────────────────────────────────────────

export function claimNote(key: string, by = '值班员'): { ok: true; duplicated: boolean; claim: ClaimRecord } {
  const flow = loadFlow()
  const existing = flow.claims[key]
  if (existing) return { ok: true, duplicated: true, claim: existing }
  const claim: ClaimRecord = { key, claimedAt: nowISO(), by: String(by || '值班员') }
  flow.claims[key] = claim
  saveFlow(flow)
  patchNoteRow(key, (row) => {
    row['领取状态'] = '已领取'
    row['领取时间'] = claim.claimedAt
    row['领取人'] = claim.by
    const todo = String(row['待办标记'] ?? '')
    if (!todo || /样例|待登记/.test(todo)) row['待办标记'] = '已领取'
  })
  return { ok: true, duplicated: false, claim }
}

// ── 关联设备（不移出待登记、不破坏原文） ───────────────────────

export function linkEquipment(key: string, equipmentCode: string): { ok: true; equipmentCode: string; row: FieldNote } {
  const code = String(equipmentCode ?? '').trim()
  if (!code) throw new Error('请选择或填写设备编号')
  const row = patchNoteRow(key, (note) => {
    note['关联设备编号'] = code
    const prev = String(note['附注'] ?? '')
    if (!prev.includes(code)) {
      note['附注'] = prev ? `${prev}；关联设备:${code}` : `关联设备:${code}`
    }
    if (!String(note['待办标记'] ?? '').trim()) note['待办标记'] = '已关联设备'
  })
  if (!row) throw new Error('没有找到这条笔记，列表可能已过期，请重新筛选')
  return { ok: true, equipmentCode: code, row: toFieldNote(row) }
}

// ── 补充说明（快照不被覆盖） ──────────────────────────────────

export function appendNoteText(key: string, addition: string): { ok: true; row: FieldNote } {
  const text = String(addition ?? '').trim()
  if (!text) throw new Error('补充说明不能为空')
  const stamp = nowISO().slice(0, 16).replace('T', ' ')
  const row = patchNoteRow(key, (note) => {
    const current = noteText(note)
    const separator = current && !current.endsWith('\n') ? '\n' : ''
    const appended = `${current}${separator}【补充 ${stamp}】${text}`
    if (typeof note['简要描述'] === 'string' || !('note' in note)) note['简要描述'] = appended
    else note.note = appended
    note['最近补充时间'] = nowISO()
  })
  if (!row) throw new Error('没有找到这条笔记，列表可能已过期，请重新筛选')
  return { ok: true, row: toFieldNote(row) }
}

// ── 转办幂等核心 ────────────────────────────────────────────────

const acceptanceTimers = new Set<string>()

function scheduleAcceptance(key: string, delay: number = ACCEPT_DELAY_MS): void {
  if (acceptanceTimers.has(key)) return
  acceptanceTimers.add(key)
  window.setTimeout(() => {
    acceptanceTimers.delete(key)
    try {
      finalizeAcceptance(key)
    } catch (err) {
      console.error('受理回写失败', err)
    }
  }, delay)
}

export function finalizeAcceptance(key: string): TransferRecord | null {
  const flow = loadFlow()
  const rec = flow.transfers[key]
  if (!rec) return null
  if (rec.status !== 'accepted') {
    rec.status = 'accepted'
    rec.acceptedAt = nowISO()
    rec.events.push({ at: rec.acceptedAt, type: 'accepted', page: pageId() })
    saveFlow(flow)
    patchNoteRow(key, (note) => {
      note['转办状态'] = '已受理'
      note['待办标记'] = `已受理 ${rec.defectCode}`
    })
    emitChange({ kind: 'accepted', key, defectCode: rec.defectCode })
  }
  return rec
}

export function recoverPendingAcceptances(): void {
  const flow = loadFlow()
  for (const rec of Object.values(flow.transfers)) {
    if (rec.status === 'accepting') {
      const age = Date.now() - Date.parse(rec.requestedAt)
      if (Number.isFinite(age) && age >= ACCEPT_DELAY_MS) finalizeAcceptance(rec.key)
      else scheduleAcceptance(rec.key, Math.max(0, ACCEPT_DELAY_MS - age))
    }
  }
}

export function transferNote(key: string, options: { keyword?: string; operator?: string } = {}): Promise<TransferResult> {
  const operator = String(options.operator || '值班员')
  const flow = loadFlow()
  const existing = flow.transfers[key]

  if (existing) {
    existing.attempts = (Number(existing.attempts) || 1) + 1
    existing.duplicates = (Number(existing.duplicates) || 0) + 1
    existing.events.push({ at: nowISO(), type: 'duplicate', page: pageId() })
    saveFlow(flow)
    recoverPendingAcceptances()
    return Promise.resolve({ ok: true, duplicate: true, transfer: existing, defectCode: existing.defectCode })
  }

  const entries = loadEntries()
  const note = findNoteRow(entries, key)
  if (!note) {
    return Promise.reject(new Error('没有找到这条笔记，旧搜索页的数据可能已失效，请重新筛选后再办'))
  }

  const field = toFieldNote(note)
  const keyword = String(options.keyword || detectKeyword(field.text) || '')
  const code = nextDefectCode(entries)
  const defectId = nextNumericId(entries.defect)
  const ts = nowISO()
  const snapshot = field.text

  const defectRow: EntryRow = {
    id: defectId,
    status: '已确认',
    pending: false,
    abnormal: /严重|起火|冒烟|火花|破裂|断裂|停机|漏电/.test(snapshot),
    发现时间: ts.slice(0, 10),
    缺陷部位: [field.region, field.name].filter(Boolean).join(' · ') || field.name,
    严重等级: severityOf(snapshot),
    编号照片: '',
    登记编号: code,
    负责人: operator,
    生效版本: 'v1.0',
    附注: `由随手笔记 ${key} 转办（缺陷词：${keyword || '未指定'}）；首次转办原文已留存快照`,
    sourceNoteKey: key,
    sourceTextSnapshot: snapshot,
    transferAt: ts,
  }
  entries.defect = Array.isArray(entries.defect) ? [...entries.defect, defectRow] : [defectRow]

  note['缺陷编号'] = code
  note['转办状态'] = '受理中'
  note['转办时间'] = ts
  note['转办关键词'] = keyword
  note['转办原文快照'] = snapshot
  note['待办标记'] = '转办受理中'
  saveEntries(entries)

  const record: TransferRecord = {
    key,
    noteId: note.id,
    origin: String(note.origin ?? 'workbench'),
    defectId,
    defectCode: code,
    status: 'accepting',
    requestedAt: ts,
    acceptedAt: null,
    keyword,
    operator,
    sourceText: snapshot,
    sourceName: field.name,
    sourceRegion: field.region,
    sourceCollectedAt: String(note['记录时间'] ?? note.created ?? ''),
    attempts: 1,
    duplicates: 0,
    events: [{ at: ts, type: 'submit', page: pageId() }],
  }
  flow.transfers[key] = record
  saveFlow(flow)
  scheduleAcceptance(key)

  return Promise.resolve({ ok: true, duplicate: false, transfer: record, defectCode: code })
}

export async function retrieveDefect(key: string, timeoutMs = 6000): Promise<RetrieveResult> {
  const started = Date.now()
  for (;;) {
    const flow = loadFlow()
    const rec = flow.transfers[key] ?? null
    if (rec && rec.status === 'accepted') {
      const defect = listDefectRows().find((d) => String(d['登记编号']) === rec.defectCode) ?? null
      return { ok: true, transfer: rec, defectCode: rec.defectCode, defect }
    }
    if (rec && rec.status === 'accepting') {
      recoverPendingAcceptances()
      if (Date.now() - started > timeoutMs) {
        return { ok: true, pending: true, transfer: rec, defectCode: rec.defectCode, defect: null }
      }
      await new Promise((r) => window.setTimeout(r, 120))
      continue
    }
    return { ok: false, transfer: null, defectCode: null, defect: null, message: '该笔记尚未转办，没有缺陷编号可取' }
  }
}

export function getTransfer(key: string): TransferRecord | null {
  return loadFlow().transfers[key] ?? null
}

export function getClaim(key: string): ClaimRecord | null {
  return loadFlow().claims[key] ?? null
}

/** 便于浏览器控制台 / 自动化脚本调用的全局句柄。 */
export function installNoteDefectGlobalApi(): void {
  if (typeof globalThis === 'undefined') return
  const api = {
    ENTRIES_KEY, FLOW_KEY, DEFECT_WORDS, ACCEPT_DELAY_MS,
    ensureNoteWorkflowSeed, loadFieldNotes, loadFieldNotesAsync, filterFieldNotes,
    claimNote, transferNote, retrieveDefect, getTransfer, getClaim,
    appendNoteText, linkEquipment, listEquipment, listDefectRows,
    recoverPendingAcceptances, finalizeAcceptance, migrateDeskObservations,
    toFieldNote, noteKey,
  }
  ;(globalThis as unknown as { NoteDefectFlow?: typeof api }).NoteDefectFlow = api
}

if (typeof window !== 'undefined') {
  try {
    recoverPendingAcceptances()
    installNoteDefectGlobalApi()
  } catch {
    /* ignore */
  }
}
