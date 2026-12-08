import type { EntryRow } from '@/data/types'
import { listRows } from '@/data/local-store'

export const MODULE = 'note'
export const ENTITY = '随手笔记'
export const NAME = '随手笔记'
export const OPERATION_TERM = "保存笔记"
export const FIELDS = ["记录时间","记录地点","简要描述","待办标记","登记编号","负责人","生效版本","附注"]
export const REQUIRED_FIELDS = ["记录时间","记录地点","简要描述"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"保存笔记": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

// ── 跨模块：笔记关联缺陷（受理结果回写待办，保留原文） ──
export async function linkNoteToDefect(noteId: number, defectId: number): Promise<boolean> {
  const notes = await listRows("note")
  const note = notes.find(r => Number(r.id) === noteId)
  const defects = await listRows("defect")
  const defect = defects.find(r => Number(r.id) === defectId)
  if (!note || !defect) return false
  const defectCode = String(defect["登记编号"] ?? "")
  const idx = notes.findIndex(r => Number(r.id) === noteId)
  const prevNote = String(note["附注"] ?? "")
  const nextNote = prevNote.includes(`关联缺陷:${defectCode}`)
    ? prevNote
    : prevNote ? `${prevNote}；关联缺陷:${defectCode}` : `关联缺陷:${defectCode}`
  notes[idx] = {
    ...note,
    ["待办标记"]: `已受理 ${defectCode}`,
    ["缺陷编号"]: defectCode,
    ["转办状态"]: "已受理",
    ["附注"]: nextNote,
  }
  const { saveRows } = await import("../data/local-store")
  await saveRows("note", notes)
  return true
}

// ── 跨模块：笔记关联设备 ──
// 注意：关联设备只是补充设备线索，不能把笔记移出「待登记缺陷」清单，
// 也不能覆盖简要描述里的泵号/故障文字；待登记状态只由是否已转办决定。
export async function linkNoteToEquipment(noteId: number, equipmentId: number): Promise<boolean> {
  const notes = await listRows("note")
  const note = notes.find(r => Number(r.id) === noteId)
  const equipments = await listRows("equipment")
  const equipment = equipments.find(r => Number(r.id) === equipmentId)
  if (!note || !equipment) return false
  const equipCode = String(equipment["设备编号"] ?? "")
  const idx = notes.findIndex(r => Number(r.id) === noteId)
  const prevNote = String(note["附注"] ?? "")
  const nextNote = prevNote.includes(equipCode)
    ? prevNote
    : prevNote ? `${prevNote}；关联设备:${equipCode}` : `关联设备:${equipCode}`
  const currentTodo = String(note["待办标记"] ?? "").trim()
  notes[idx] = {
    ...note,
    ["关联设备编号"]: equipCode,
    ["附注"]: nextNote,
    // 已有待办/转办标记时保持不变；仅在空白时补一个设备线索标记
    ["待办标记"]: currentTodo && currentTodo !== "随手笔记样例" ? currentTodo : "已关联设备",
  }
  const { saveRows } = await import("../data/local-store")
  await saveRows("note", notes)
  return true
}

// ── 搜索笔记：在描述/地点/待办/附注等全部文字字段中匹配故障词 ──
export async function searchNotes(keyword: string): Promise<EntryRow[]> {
  const kw = String(keyword ?? "").trim()
  const notes = await listRows("note")
  if (!kw) return notes
  const terms = kw.split(/[\s,，、;；]+/).filter(Boolean)
  return notes.filter((n) => {
    const hay = [
      n["简要描述"], n["记录地点"], n["待办标记"], n["附注"],
      n["区域"], n["泵号"], n["关联设备编号"], n["缺陷编号"],
    ].map((v) => String(v ?? "")).join("\n").toLowerCase()
    return terms.some((t) => hay.includes(t.toLowerCase()))
  })
}
