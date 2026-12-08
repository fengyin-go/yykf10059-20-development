/**
 * 笔记 → 缺陷 一次办理的共享领域内核（手机端 /desk 使用，纯 ESM、无 DOM 依赖）。
 *
 * 存储契约（与 Vue 端 src/domain/note-defect.ts 保持一致，同源 localStorage 互通）：
 *  - patrol-notes:entries      工作台数据层（{ note: EntryRow[], defect: EntryRow[], ... }）
 *  - patrol-notes:note-flow:v1 领取记录 + 转办台账（幂等的唯一事实来源）
 *
 * 关键不变量：
 *  1. 转办按「笔记稳定 key」幂等：同一笔记的任意旧搜索页/重复提交都只认首次缺陷号；
 *  2. 首次转办时固化原文快照 sourceText，之后笔记补写不覆盖快照；
 *  3. 是否属于「待登记缺陷」只取决于是否已有转办记录，与是否关联设备、待办标记无关；
 *  4. 同名笔记以 note:<id> 区分身份，同题不同现场可各自独立办理；
 *  5. 列表按采集时间倒序。
 */

export const ENTRIES_KEY = 'patrol-notes:entries'
export const FLOW_KEY = 'patrol-notes:note-flow:v1'
export const SEED_FLAG_KEY = 'patrol-notes:note-flow-seeded:v1'
export const CHANNEL_NAME = 'patrol-notes-flow'
export const CHANGE_EVENT = 'patrol-notes:flow-changed'

/** 缺陷词字典：未输入具体缺陷词时，用它从全部笔记中挑出「疑似待转缺陷」记录。 */
export const DEFECT_WORDS = [
  '泄漏', '漏水', '渗漏', '漏液', '漏油', '泵', '异响', '异音', '噪声', '震动', '振动',
  '过热', '温度偏高', '高温', '冒烟', '起火', '焦糊', '锈蚀', '腐蚀', '松动', '破裂',
  '裂纹', '断裂', '变形', '故障', '报警', '停机', '超压', '压力波动', '压力异常',
  '缺油', '堵塞', '漏电', '火花', '积水', '故障码',
]

/** 模拟「缺陷端受理 → 编号回传手机」的异步时延（毫秒）。 */
export const ACCEPT_DELAY_MS = 500

const DESK_DB_NAME = 'field-notebook-v1'
const DESK_STORE = 'observations'

// ── 环境与基础存储 ──────────────────────────────────────────────

export function hasLocalStorage() {
  try {
    return typeof globalThis !== 'undefined' && !!globalThis.localStorage
  } catch {
    return false
  }
}

export function nowISO() {
  return new Date().toISOString()
}

export function pageId() {
  if (!pageId._id) pageId._id = `page-${Math.random().toString(36).slice(2, 8)}`
  return pageId._id
}

export function readJSON(key, fallback) {
  if (!hasLocalStorage()) return fallback
  try {
    const raw = globalThis.localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

export function writeJSON(key, value) {
  if (!hasLocalStorage()) return
  globalThis.localStorage.setItem(key, JSON.stringify(value))
}

export function loadEntries() {
  const obj = readJSON(ENTRIES_KEY, null)
  return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {}
}

export function saveEntries(entries) {
  writeJSON(ENTRIES_KEY, entries)
  emitChange({ kind: 'entries' })
}

export function loadFlow() {
  const flow = readJSON(FLOW_KEY, null)
  if (flow && typeof flow === 'object' && flow.claims && flow.transfers) {
    flow.claims = flow.claims || {}
    flow.transfers = flow.transfers || {}
    return flow
  }
  return { version: 1, rev: 0, claims: {}, transfers: {} }
}

export function saveFlow(flow) {
  flow.version = 1
  flow.rev = (Number(flow.rev) || 0) + 1
  flow.updatedAt = nowISO()
  writeJSON(FLOW_KEY, flow)
  emitChange({ kind: 'flow', rev: flow.rev })
}

// ── 跨页面 / 跨标签通知 ─────────────────────────────────────────

let channel = null
function getChannel() {
  if (channel !== null) return channel
  try {
    channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null
    if (channel) channel.onmessage = () => emitLocalChange()
  } catch {
    channel = null
  }
  return channel
}

export function emitChange(detail) {
  try {
    getChannel()?.postMessage({ type: 'change', at: Date.now(), ...detail })
  } catch {
    /* ignore */
  }
  emitLocalChange(detail)
}

function emitLocalChange(detail) {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.dispatchEvent) {
      globalThis.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: detail || {} }))
    }
  } catch {
    /* ignore */
  }
}

/** 供 UI 注册：其他页面写入、storage 事件或本页面动作都会触发。 */
export function onFlowChange(handler) {
  if (typeof globalThis === 'undefined' || !globalThis.addEventListener) return () => {}
  const wrapped = () => handler()
  globalThis.addEventListener(CHANGE_EVENT, wrapped)
  const storageHandler = (e) => {
    if (e.key === FLOW_KEY || e.key === ENTRIES_KEY) handler()
  }
  globalThis.addEventListener('storage', storageHandler)
  return () => {
    globalThis.removeEventListener(CHANGE_EVENT, wrapped)
    globalThis.removeEventListener('storage', storageHandler)
  }
}

// ── 内置情景数据（首次打开、且没有任何笔记数据时播种） ───────────

export const FIXTURE_EQUIPMENT = [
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

export const FIXTURE_NOTES = [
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

/** 首次打开工作流时播种情景数据；已有笔记数据（测试播种或工作台数据）时绝不覆盖。 */
export function ensureSeed() {
  if (!hasLocalStorage()) return { seeded: false, reason: 'no-storage' }
  if (globalThis.localStorage.getItem(SEED_FLAG_KEY)) return { seeded: false, reason: 'flag' }
  const entries = loadEntries()
  const hasNotes = Array.isArray(entries.note) && entries.note.length > 0
  if (hasNotes) {
    writeJSON(SEED_FLAG_KEY, { at: nowISO(), reason: 'existing-notes' })
    return { seeded: false, reason: 'existing' }
  }
  entries.note = JSON.parse(JSON.stringify(FIXTURE_NOTES))
  if (!Array.isArray(entries.equipment) || entries.equipment.length === 0) {
    entries.equipment = JSON.parse(JSON.stringify(FIXTURE_EQUIPMENT))
  }
  if (!Array.isArray(entries.defect)) entries.defect = []
  saveEntriesSilent(entries)
  writeJSON(SEED_FLAG_KEY, { at: nowISO(), reason: 'fixture' })
  return { seeded: true }
}

function saveEntriesSilent(entries) {
  writeJSON(ENTRIES_KEY, entries)
}

// ── 旧版手机本机日志（IndexedDB field-notebook-v1）读取与迁移 ─────

function openDeskDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用'))
      return
    }
    const request = indexedDB.open(DESK_DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DESK_STORE)) {
        request.result.createObjectStore(DESK_STORE, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('本机日志存储打开失败'))
  })
}

export async function readDeskObservations() {
  try {
    const db = await openDeskDB()
    return await new Promise((resolve, reject) => {
      const request = db.transaction(DESK_STORE, 'readonly').objectStore(DESK_STORE).getAll()
      request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : [])
      request.onerror = () => reject(request.error)
    })
  } catch {
    return []
  }
}

/** 把旧版本机观察记录并入共享笔记清单（按 deskId 去重，稳定分配数字 id）。 */
export async function migrateDeskObservations(notes, entries) {
  const observations = await readDeskObservations()
  if (!observations.length) return notes
  const existingDeskIds = new Set(notes.map((n) => String(n.deskId ?? '')))
  let maxId = notes.reduce((m, n) => Math.max(m, Number(n.id) || 0), 0)
  let changed = false
  const next = [...notes]
  for (const obs of observations) {
    const deskId = String(obs.id ?? '')
    if (!deskId || existingDeskIds.has(deskId)) continue
    maxId += 1
    const created = obs.created || nowISO()
    const row = {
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
    next.push(row)
    existingDeskIds.add(deskId)
    changed = true
  }
  if (changed) {
    entries.note = next
    saveEntries(entries)
  }
  return next
}

// ── 统一的现场笔记视图 ─────────────────────────────────────────

export function noteKey(row) {
  return `note:${row && row.id != null ? row.id : ''}`
}

export function noteName(row) {
  return String(
    row['记录地点'] ?? row['点位名称'] ?? row.site ?? row.name ?? row['简要描述'] ?? row.note ?? '未命名笔记',
  ).trim()
}

export function noteRegion(row) {
  return String(row['区域'] ?? row['巡检区域'] ?? row['所属区域'] ?? row.region ?? row.area ?? '').trim()
}

export function noteText(row) {
  return String(row['简要描述'] ?? row.note ?? row.text ?? row.description ?? '')
}

export function noteCollectedAt(row) {
  const raw = row['记录时间'] ?? row['采集时间'] ?? row.collectedAt ?? row.created ?? row.collectTime
  if (raw === undefined || raw === null || raw === '') return 0
  const normalized = typeof raw === 'string' ? raw.replace(' ', 'T') : raw
  const t = Date.parse(normalized)
  return Number.isNaN(t) ? 0 : t
}

export function notePumpNo(row) {
  const explicit = row['泵号'] ?? row.pumpNo
  if (explicit) return String(explicit)
  const text = noteText(row)
  const labeled = text.match(/(?:泵号|泵编号)\s*[:：]?\s*([A-Za-z0-9][A-Za-z0-9#\-_]*)/)
  if (labeled) return labeled[1]
  const numbered = text.match(/(\d+\s*#?\s*泵)/)
  return numbered ? numbered[1].replace(/\s+/g, '') : ''
}

export function toFieldNote(row) {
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

export async function loadFieldNotes() {
  // 若测试/旧版本已经在手机本机 IndexedDB 里写了现场记录，则以这些记录为准，
  // 不再注入内置情景数据（迁移会把它们并入共享笔记清单）。
  const existingObservations = await readDeskObservations()
  const entriesBefore = loadEntries()
  const hasSharedNotes = Array.isArray(entriesBefore.note) && entriesBefore.note.length > 0
  if (!hasSharedNotes && existingObservations.length === 0) ensureSeed()
  else if (!hasSharedNotes && existingObservations.length > 0) {
    writeJSON(SEED_FLAG_KEY, { at: nowISO(), reason: 'desk-indexeddb' })
  }
  const entries = loadEntries()
  let notes = Array.isArray(entries.note) ? entries.note : []
  notes = await migrateDeskObservations(notes, entries)
  return notes.map(toFieldNote)
}

export function listEquipment() {
  const entries = loadEntries()
  return (Array.isArray(entries.equipment) ? entries.equipment : [])
    .map((e) => ({
      code: String(e['设备编号'] ?? '').trim(),
      name: String(e['设备名称'] ?? '').trim(),
      region: String(e['所属区域'] ?? '').trim(),
    }))
    .filter((e) => e.code)
}

export function listDefectRows() {
  const entries = loadEntries()
  return Array.isArray(entries.defect) ? entries.defect : []
}

// ── 筛选与排序 ─────────────────────────────────────────────────

function keywordTerms(keyword) {
  return String(keyword ?? '')
    .split(/[\s,，、;；|/]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

export function detectKeyword(text) {
  const hay = String(text ?? '')
  return DEFECT_WORDS.find((w) => hay.includes(w)) || ''
}

/**
 * 缺陷词 + 区域 + 转办范围筛选；结果按最近采集时间倒序（同名笔记同样适用）。
 * scope: 'pending' 仅未转办（待登记清单，默认） | 'all' 全部 | 'transferred' 已转办
 */
export function filterFieldNotes(notes, options = {}) {
  const { keyword = '', region = '', scope = 'pending', flow = loadFlow() } = options
  const terms = keywordTerms(keyword)
  const regionQ = String(region ?? '').trim()

  const matched = notes.filter((n) => {
    const hay = [
      n.text, n.name, n.region, n.pumpNo, n.equipmentCode,
      String(n.row['附注'] ?? ''), String(n.row['待办标记'] ?? ''),
    ].join('\n')

    if (terms.length > 0) {
      const lower = hay.toLowerCase()
      if (!terms.some((t) => lower.includes(t.toLowerCase()))) return false
    } else if (!DEFECT_WORDS.some((w) => hay.includes(w))) {
      // 没有指定缺陷词时，待登记清单只保留命中缺陷词字典的现场记录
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

/** 同题（同名）分组，仅用于 UI 提示；身份始终是 key。 */
export function sameNameSiblings(notes, targetKey) {
  const target = notes.find((n) => n.key === targetKey)
  if (!target) return []
  return notes.filter((n) => n.key !== targetKey && n.name === target.name)
}

// ── 行级存储辅助 ───────────────────────────────────────────────

function findNoteRow(entries, key) {
  const id = String(key).startsWith('note:') ? key.slice(5) : key
  const notes = Array.isArray(entries.note) ? entries.note : []
  return notes.find((n) => String(n.id) === String(id)) || null
}

export function getNoteRow(key) {
  return findNoteRow(loadEntries(), key)
}

function patchNoteRow(key, mutator) {
  const entries = loadEntries()
  const row = findNoteRow(entries, key)
  if (!row) return null
  mutator(row)
  saveEntries(entries)
  return row
}

function nextNumericId(rows) {
  return Math.max(0, ...(Array.isArray(rows) ? rows : []).map((r) => Number(r.id) || 0)) + 1
}

function nextDefectCode(entries, at = new Date()) {
  const y = at.getFullYear()
  const m = String(at.getMonth() + 1).padStart(2, '0')
  const d = String(at.getDate()).padStart(2, '0')
  const ymd = `${y}${m}${d}`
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

function severityOf(text) {
  if (/严重|起火|冒烟|火花|破裂|断裂|停机|漏电/.test(text)) return '严重'
  if (/泄漏|渗漏|异响|振动|过热|超压|故障|松动|裂纹/.test(text)) return '一般'
  return '一般'
}

// ── 领取 ──────────────────────────────────────────────────────

export function claimNote(key, by = '值班员') {
  const flow = loadFlow()
  const existing = flow.claims[key]
  if (existing) return { ok: true, duplicated: true, claim: existing }
  const claim = { key, claimedAt: nowISO(), by: String(by || '值班员') }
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

// ── 关联设备（不得把笔记移出待登记清单，不得破坏故障原文） ────────

export function linkEquipment(key, equipmentCode) {
  const code = String(equipmentCode ?? '').trim()
  if (!code) throw new Error('请选择或填写设备编号')
  const row = patchNoteRow(key, (note) => {
    note['关联设备编号'] = code
    const prev = String(note['附注'] ?? '')
    if (!prev.includes(code)) {
      note['附注'] = prev ? `${prev}；关联设备:${code}` : `关联设备:${code}`
    }
    // 注意：不改写简要描述，也不把待办标记改成「已完成」；
    // 待登记判定只看转办台账，因此关联设备后笔记仍在清单中。
    if (!String(note['待办标记'] ?? '').trim()) note['待办标记'] = '已关联设备'
  })
  if (!row) throw new Error('没有找到这条笔记，列表可能已过期，请重新筛选')
  return { ok: true, equipmentCode: code, row: toFieldNote(row) }
}

// ── 补充说明（原文追加；转办快照保持首次文字） ──────────────────

export function appendNoteText(key, addition) {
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

// ── 转办（幂等核心） ──────────────────────────────────────────

const acceptanceTimers = new Set()

function scheduleAcceptance(key, delay = ACCEPT_DELAY_MS) {
  if (acceptanceTimers.has(key)) return
  acceptanceTimers.add(key)
  setTimeout(() => {
    acceptanceTimers.delete(key)
    try {
      finalizeAcceptance(key)
    } catch (err) {
      console.error('受理回写失败', err)
    }
  }, delay)
}

export function finalizeAcceptance(key) {
  const flow = loadFlow()
  const rec = flow.transfers[key]
  if (!rec) return null
  if (rec.status !== 'accepted') {
    rec.status = 'accepted'
    rec.acceptedAt = nowISO()
    rec.events = Array.isArray(rec.events) ? rec.events : []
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

/** 页面初始化 / 重新可见时，恢复尚未完成的受理回写。 */
export function recoverPendingAcceptances() {
  const flow = loadFlow()
  for (const rec of Object.values(flow.transfers)) {
    if (rec.status === 'accepting') {
      const age = Date.now() - Date.parse(rec.requestedAt || 0)
      if (Number.isFinite(age) && age >= ACCEPT_DELAY_MS) finalizeAcceptance(rec.key)
      else scheduleAcceptance(rec.key, Math.max(0, ACCEPT_DELAY_MS - age))
    }
  }
}

/**
 * 把一条笔记转办为缺陷。
 * 同步完成「台账占位 + 缺陷建档 + 笔记回写」，因此同一笔记的并发/重复提交
 * 只会得到第一次的缺陷号；异步模拟缺陷端受理后再把状态翻成 accepted。
 *
 * 返回 { ok, duplicate, transfer, defectCode }。
 */
export function transferNote(key, options = {}) {
  const operator = String(options.operator || '值班员')
  const flow = loadFlow()
  const existing = flow.transfers[key]

  if (existing) {
    existing.attempts = (Number(existing.attempts) || 1) + 1
    existing.duplicates = (Number(existing.duplicates) || 0) + 1
    existing.events = Array.isArray(existing.events) ? existing.events : []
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
  const snapshot = field.text // 首次转办所用文字快照，此后永不被补写覆盖

  const defectRow = {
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

  // 缺陷受理结果回写笔记待办（保留原文与其它字段）
  note['缺陷编号'] = code
  note['转办状态'] = '受理中'
  note['转办时间'] = ts
  note['转办关键词'] = keyword
  note['转办原文快照'] = snapshot
  note['待办标记'] = '转办受理中'
  saveEntries(entries)

  const record = {
    key,
    noteId: note.id,
    origin: note.origin || 'workbench',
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
    sourceCollectedAt: note['记录时间'] ?? note.created ?? '',
    attempts: 1,
    duplicates: 0,
    events: [{ at: ts, type: 'submit', page: pageId() }],
  }
  flow.transfers[key] = record
  saveFlow(flow)
  scheduleAcceptance(key)

  return Promise.resolve({ ok: true, duplicate: false, transfer: record, defectCode: code })
}

/** 取回原号：读取台账与缺陷端记录；若仍在受理回传中则等待受理完成。 */
export async function retrieveDefect(key, { timeoutMs = 6000 } = {}) {
  const started = Date.now()
  for (;;) {
    const flow = loadFlow()
    const rec = flow.transfers[key] || null
    if (rec && rec.status === 'accepted') {
      const defect = listDefectRows().find((d) => String(d['登记编号']) === rec.defectCode) || null
      return { ok: true, transfer: rec, defectCode: rec.defectCode, defect }
    }
    if (rec && rec.status === 'accepting') {
      recoverPendingAcceptances()
      if (Date.now() - started > timeoutMs) {
        return { ok: true, pending: true, transfer: rec, defectCode: rec.defectCode, defect: null }
      }
      await new Promise((r) => setTimeout(r, 120))
      continue
    }
    return { ok: false, transfer: null, defectCode: null, defect: null, message: '该笔记尚未转办，没有缺陷编号可取' }
  }
}

export function getTransfer(key) {
  return loadFlow().transfers[key] || null
}

export function getClaim(key) {
  return loadFlow().claims[key] || null
}

/** 供自动化/调试使用的全局句柄。 */
export function installGlobalApi(target = globalThis) {
  target.NoteDeskFlow = {
    ENTRIES_KEY, FLOW_KEY, DEFECT_WORDS, ACCEPT_DELAY_MS,
    ensureSeed, loadFieldNotes, filterFieldNotes, claimNote, transferNote,
    retrieveDefect, getTransfer, getClaim, appendNoteText, linkEquipment,
    listEquipment, listDefectRows, recoverPendingAcceptances, finalizeAcceptance,
    readDeskObservations, migrateDeskObservations, toFieldNote, noteKey,
  }
  return target.NoteDeskFlow
}

// 模块加载即恢复可能未完成的受理回写（新打开的手机页面也能取到已受理编号）。
if (hasLocalStorage()) {
  try {
    recoverPendingAcceptances()
    installGlobalApi()
  } catch {
    /* ignore */
  }
}
