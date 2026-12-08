<template>
  <section class="nd-panel" data-testid="note-defect-flow" aria-labelledby="nd-title">
    <div class="nd-head">
      <div>
        <h2 id="nd-title" class="nd-title">待登记缺陷清单</h2>
        <p class="nd-sub">
          用缺陷词筛选笔记，再按区域搜索未转办的现场记录；同名笔记按最近采集时间排序，领取后只标记你选中的那一条。
        </p>
      </div>
    </div>

    <form class="nd-filter" data-testid="flow-filter" @submit.prevent="applyFilters">
      <label class="nd-field">
        <span>缺陷词</span>
        <input
          v-model="draft.keyword"
          data-testid="defect-keyword"
          list="nd-defect-words"
          placeholder="例如：泄漏 / 泵 / 异响"
          autocomplete="off"
        />
        <datalist id="nd-defect-words">
          <option v-for="word in DEFECT_WORDS.slice(0, 18)" :key="word" :value="word" />
        </datalist>
      </label>
      <label class="nd-field">
        <span>区域</span>
        <input
          v-model="draft.region"
          data-testid="region-filter"
          list="nd-region-list"
          placeholder="例如：东区 / 南区"
          autocomplete="off"
        />
        <datalist id="nd-region-list">
          <option v-for="region in regionOptions" :key="region" :value="region" />
        </datalist>
      </label>
      <label class="nd-field nd-scope">
        <span>清单范围</span>
        <select v-model="draft.scope" data-testid="scope-filter">
          <option value="pending">未转办（待登记）</option>
          <option value="all">全部记录</option>
          <option value="transferred">已转办</option>
        </select>
      </label>
      <div class="nd-btns">
        <button class="nd-btn primary" type="submit" data-testid="flow-search">筛选</button>
        <button class="nd-btn secondary" type="button" data-testid="flow-reset" @click="resetFilters">重置</button>
      </div>
    </form>

    <div class="nd-chips" data-testid="keyword-chips">
      <button
        v-for="word in CHIP_WORDS"
        :key="word"
        type="button"
        class="nd-chip"
        data-testid="keyword-chip"
        @click="useChip(word)"
      >
        {{ word }}
      </button>
    </div>

    <output class="nd-status" :class="{ error: statusError }" aria-live="polite" data-testid="flow-status">
      {{ statusMessage }}
    </output>

    <div class="nd-summary" data-testid="flow-summary">
      <span data-testid="flow-summary-text">
        当前筛选命中 {{ visibleNotes.length }} 条 · 全部待登记 {{ pendingTotal }} 条 · 已转办 {{ transferredTotal }} 条
      </span>
    </div>

    <div class="nd-list" data-testid="flow-list">
      <article
        v-for="note in visibleNotes"
        :key="note.key"
        class="nd-row"
        :class="{
          'is-claimed': !!flow.claims[note.key],
          'is-transferred': !!flow.transfers[note.key],
          [`is-${flow.transfers[note.key]?.status ?? ''}`]: !!flow.transfers[note.key],
        }"
        data-testid="flow-row"
        :data-note-key="note.key"
        :data-note-id="String(note.id)"
        :data-claimed="flow.claims[note.key] ? 'true' : 'false'"
        :data-transfer-state="flow.transfers[note.key]?.status ?? 'none'"
      >
        <div class="nd-row-head">
          <strong class="nd-name" data-testid="note-name">{{ note.name }}</strong>
          <span v-if="note.region" class="nd-badge region" data-testid="note-region">{{ note.region }}</span>
          <span class="nd-badge time" data-testid="note-collected-at">采集 {{ formatTime(note.collectedAt) }}</span>
          <span v-if="flow.claims[note.key]" class="nd-badge claim" data-testid="claimed-badge" :title="claimTitle(note.key)">
            已领取
          </span>
          <span class="nd-badge" :class="stateClass(note.key)" data-testid="row-state">{{ stateText(note.key) }}</span>
        </div>

        <p class="nd-text" data-testid="note-text">{{ note.text || '（笔记无文字内容）' }}</p>

        <div v-if="note.pumpNo || note.equipmentCode" class="nd-meta">
          <span v-if="note.pumpNo" class="nd-badge pump" data-testid="pump-no">泵号 {{ note.pumpNo }}</span>
          <span v-if="note.equipmentCode" class="nd-badge equip" data-testid="equipment-link">
            关联设备 {{ note.equipmentCode }}
          </span>
        </div>

        <div v-if="transferOf(note.key)" class="nd-defect" data-testid="defect-code-line">
          <span class="nd-defect-label">缺陷受理编号：</span>
          <code class="nd-defect-code" data-testid="defect-code">{{ transferOf(note.key)!.defectCode }}</code>
          <span class="nd-defect-accept" data-testid="defect-accept-state">
            {{ transferOf(note.key)!.status === 'accepted' ? '缺陷端已受理，编号已回写' : '缺陷端受理中，编号回传中…' }}
          </span>
        </div>

        <div v-if="snapshotOpen[note.key]" class="nd-snapshot" data-testid="snapshot-box">
          <div class="nd-snapshot-label">首次转办所用原文（补写不覆盖此快照）</div>
          <blockquote class="nd-snapshot-text" data-testid="snapshot-text">
            {{ transferOf(note.key)?.sourceText ?? '' }}
          </blockquote>
        </div>

        <div class="nd-actions">
          <button
            type="button"
            class="nd-btn small secondary"
            data-testid="claim-btn"
            :disabled="!!flow.claims[note.key] || busyKey === note.key"
            @click="onClaim(note)"
          >
            {{ flow.claims[note.key] ? '已领取' : '领取' }}
          </button>
          <button
            type="button"
            class="nd-btn small primary"
            data-testid="transfer-btn"
            :disabled="busyKey === note.key"
            @click="onTransfer(note)"
          >
            转办缺陷
          </button>
          <button
            type="button"
            class="nd-btn small secondary"
            data-testid="retrieve-btn"
            :disabled="busyKey === note.key"
            @click="onRetrieve(note)"
          >
            取回原号
          </button>
          <button
            type="button"
            class="nd-btn small secondary"
            data-testid="snapshot-btn"
            @click="toggleSnapshot(note)"
          >
            转办原文
          </button>
          <button
            type="button"
            class="nd-btn small secondary"
            data-testid="append-btn"
            @click="openAppend(note)"
          >
            补充说明
          </button>
          <button
            type="button"
            class="nd-btn small secondary"
            data-testid="link-equip-btn"
            @click="openEquipment(note)"
          >
            关联设备
          </button>
        </div>
      </article>

      <div v-if="!visibleNotes.length" class="nd-empty" data-testid="flow-empty">
        {{ applied.scope === 'transferred' ? '还没有已转办的笔记。' : '没有符合缺陷词/区域条件的未转办现场记录，可换个缺陷词或清空区域再试。' }}
      </div>
    </div>

    <details class="nd-registry" data-testid="defect-registry">
      <summary>缺陷受理台（缺陷端）<span class="nd-registry-count">{{ defects.length ? `（${defects.length} 条）` : '' }}</span></summary>
      <div class="nd-defect-items">
        <p v-if="!defects.length" class="nd-registry-empty">缺陷端暂无受理记录；手机端转办后会在此建档并回写编号。</p>
        <article v-for="defect in [...defects].reverse()" :key="Number(defect.id)" class="nd-defect-item" data-testid="defect-row">
          <strong data-testid="defect-registry-code">{{ String(defect['登记编号'] ?? '—') }}</strong>
          <span>{{ String(defect['缺陷部位'] ?? '') }} · {{ String(defect['严重等级'] ?? '') }} · {{ String(defect.status ?? '') }}</span>
          <small>来源笔记：{{ String(defect.sourceNoteKey ?? '—') }}</small>
        </article>
      </div>
    </details>

    <div v-if="modal" class="nd-modal-backdrop" data-testid="flow-modal" @click.self="closeModal">
      <div class="nd-modal" role="dialog" aria-modal="true">
        <h3>{{ modal.kind === 'append' ? '补充现场说明' : '关联设备（不影响待登记清单）' }}</h3>
        <label v-if="modal.kind === 'append'" class="nd-modal-field">
          <span>追加到笔记原文（首次转办快照不会被改写）</span>
          <textarea
            v-model="appendText"
            data-testid="append-text"
            rows="4"
            placeholder="例如：复测发现泄漏点位于机械密封处，地面有少量积水。"
          ></textarea>
        </label>
        <label v-else class="nd-modal-field">
          <span>选择设备清册中的设备，或直接填写设备编号</span>
          <select v-model="equipmentSelect" data-testid="equipment-select">
            <option value="">— 选择设备 —</option>
            <option v-for="eq in equipmentOptions" :key="eq.code" :value="eq.code">
              {{ eq.code }} {{ eq.name }}{{ eq.region ? `（${eq.region}）` : '' }}
            </option>
          </select>
          <input
            v-model="equipmentCode"
            data-testid="equipment-code-input"
            placeholder="或手工填写设备编号，如 PUMP-03"
            autocomplete="off"
          />
        </label>
        <div class="nd-modal-actions">
          <button class="nd-btn secondary" type="button" data-testid="modal-cancel" @click="closeModal">取消</button>
          <button class="nd-btn primary" type="button" data-testid="modal-ok" @click="confirmModal">确认</button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import type { EntryRow } from '@/data/types'
import {
  ACCEPT_DELAY_MS,
  CHANGE_EVENT,
  DEFECT_WORDS,
  appendNoteText,
  claimNote,
  filterFieldNotes,
  getTransfer,
  linkEquipment,
  listDefectRows,
  listEquipment,
  loadFieldNotesAsync,
  loadFlow,
  onFlowChange,
  retrieveDefect,
  transferNote,
  type FieldNote,
  type NoteFlowState,
  type TransferRecord,
} from '@/domain/note-defect'

const CHIP_WORDS = ['泄漏', '泵', '异响', '振动', '渗漏', '过热', '松动', '故障']

const draft = reactive({ keyword: '', region: '', scope: 'pending' as 'pending' | 'all' | 'transferred' })
const applied = reactive({ keyword: '', region: '', scope: 'pending' as 'pending' | 'all' | 'transferred' })

const notes = ref<FieldNote[]>([])
const flow = ref<NoteFlowState>({ version: 1, rev: 0, claims: {}, transfers: {} })
const defects = ref<EntryRow[]>([])
const equipmentOptions = ref<{ code: string; name: string; region: string }[]>([])
const snapshotOpen = reactive<Record<string, boolean>>({})
const busyKey = ref<string | null>(null)
const statusMessage = ref('')
const statusError = ref(false)
const modal = ref<{ kind: 'append' | 'equipment'; key: string } | null>(null)
const appendText = ref('')
const equipmentSelect = ref('')
const equipmentCode = ref('')

// 搜索页结果集：显式筛选时按条件取键；动作回写/跨页刷新只更新行状态，
// 保留旧搜索页的行（旧手机/锁屏页/接班人页面都能从原行取回缺陷号）。
const resultKeys = ref<string[] | null>(null)

let offChange: (() => void) | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let lastSignature = ''
let refreshQueued = false

const regionOptions = computed(() =>
  [...new Set(notes.value.map((n) => n.region).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
)

function queryKeys(): string[] {
  return filterFieldNotes(notes.value, {
    keyword: applied.keyword,
    region: applied.region,
    scope: applied.scope,
    flow: flow.value,
  }).map((n) => n.key)
}

const visibleNotes = computed<FieldNote[]>(() => {
  if (resultKeys.value) {
    const byKey = new Map(notes.value.map((n) => [n.key, n]))
    return resultKeys.value.map((key) => byKey.get(key)).filter((n): n is FieldNote => Boolean(n))
  }
  return filterFieldNotes(notes.value, {
    keyword: applied.keyword,
    region: applied.region,
    scope: applied.scope,
    flow: flow.value,
  })
})

const pendingTotal = computed(() => notes.value.filter((n) => !flow.value.transfers[n.key]).length)
const transferredTotal = computed(() => Object.keys(flow.value.transfers).length)

function transferOf(key: string): TransferRecord | null {
  return flow.value.transfers[key] ?? getTransfer(key)
}

function setStatus(message: string, isError = false): void {
  statusMessage.value = message
  statusError.value = isError
}

function formatTime(ms: number): string {
  if (!ms) return '采集时间未知'
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function stateText(key: string): string {
  const t = flow.value.transfers[key]
  if (t?.status === 'accepting') return '转办受理中'
  if (t?.status === 'accepted') return '已受理'
  if (flow.value.claims[key]) return '已领取·待转办'
  return '待登记'
}

function stateClass(key: string): string {
  const t = flow.value.transfers[key]
  if (t?.status === 'accepting') return 'state-accepting'
  if (t?.status === 'accepted') return 'state-accepted'
  if (flow.value.claims[key]) return 'state-claimed'
  return 'state-pending'
}

function claimTitle(key: string): string {
  const claim = flow.value.claims[key]
  return claim ? `领取人：${claim.by || '值班员'} · ${formatTime(Date.parse(claim.claimedAt))}` : ''
}

function storageSignature(): string {
  try {
    return `${window.localStorage.getItem('patrol-notes:note-flow:v1') || ''}#${window.localStorage.getItem('patrol-notes:entries') || ''}`
  } catch {
    return ''
  }
}

async function refresh(): Promise<void> {
  try {
    notes.value = await loadFieldNotesAsync()
    flow.value = loadFlow()
    defects.value = listDefectRows()
    equipmentOptions.value = listEquipment()
    if (resultKeys.value === null) resultKeys.value = queryKeys()
    lastSignature = storageSignature()
  } catch (err) {
    setStatus(err instanceof Error ? err.message : '列表读取失败', true)
  }
}

function scheduleRefresh(): void {
  if (refreshQueued) return
  refreshQueued = true
  window.setTimeout(() => {
    refreshQueued = false
    if (!modal.value) void refresh()
  }, 120)
}

function applyFilters(): void {
  applied.keyword = draft.keyword.trim()
  applied.region = draft.region.trim()
  applied.scope = draft.scope
  resultKeys.value = queryKeys()
}

function resetFilters(): void {
  draft.keyword = ''
  draft.region = ''
  draft.scope = 'pending'
  applied.keyword = ''
  applied.region = ''
  applied.scope = 'pending'
  resultKeys.value = queryKeys()
}

function useChip(word: string): void {
  draft.keyword = word
  applied.keyword = word
  resultKeys.value = queryKeys()
}

async function runRowAction(key: string, fn: () => Promise<void>): Promise<void> {
  if (busyKey.value) return
  busyKey.value = key
  try {
    await fn()
  } catch (err) {
    setStatus(err instanceof Error ? err.message : '操作失败', true)
  } finally {
    busyKey.value = null
    await refresh()
  }
}

function onClaim(note: FieldNote): void {
  void runRowAction(note.key, async () => {
    const result = claimNote(note.key)
    setStatus(result.duplicated
      ? '这条笔记已领取过'
      : '已领取：重新筛选时只会标记这一条原笔记，同题其他条目不受影响')
  })
}

function onTransfer(note: FieldNote): void {
  void runRowAction(note.key, async () => {
    const result = await transferNote(note.key, { keyword: applied.keyword || '' })
    if (result.duplicate) {
      setStatus(`该笔记已转办，重复提交只认首次缺陷号：${result.defectCode}`)
    } else {
      setStatus(`转办已送达缺陷端，首次缺陷号 ${result.defectCode}，受理结果正在回写笔记待办…`)
    }
    const fetched = await retrieveDefect(note.key, ACCEPT_DELAY_MS + 4500)
    if (fetched.ok && !fetched.pending) {
      setStatus(result.duplicate
        ? `沿用首次缺陷号 ${fetched.defectCode}，未重复创建缺陷`
        : `缺陷端已受理，缺陷编号 ${fetched.defectCode} 已回写笔记待办`)
    }
  })
}

function onRetrieve(note: FieldNote): void {
  void runRowAction(note.key, async () => {
    const result = await retrieveDefect(note.key)
    if (!result.ok) {
      setStatus(result.message || '该笔记尚未转办', true)
      return
    }
    if (result.pending) {
      setStatus(`缺陷号 ${result.defectCode} 已生成，缺陷端受理回传中，请稍后再点「取回原号」`)
    } else {
      setStatus(`已取回该笔记的受理缺陷编号：${result.defectCode}`)
    }
  })
}

function toggleSnapshot(note: FieldNote): void {
  const transfer = getTransfer(note.key)
  if (!transfer) {
    setStatus('该笔记尚未转办，暂无首次转办原文快照', true)
    return
  }
  snapshotOpen[note.key] = !snapshotOpen[note.key]
  if (snapshotOpen[note.key]) {
    setStatus(`首次转办原文已留存（${formatTime(Date.parse(transfer.requestedAt))}），后续补写不会改变它`)
  }
}

function openAppend(note: FieldNote): void {
  modal.value = { kind: 'append', key: note.key }
  appendText.value = ''
}

function openEquipment(note: FieldNote): void {
  modal.value = { kind: 'equipment', key: note.key }
  equipmentSelect.value = note.equipmentCode
  equipmentCode.value = note.equipmentCode
}

function closeModal(): void {
  modal.value = null
  appendText.value = ''
  equipmentCode.value = ''
  equipmentSelect.value = ''
}

function confirmModal(): void {
  if (!modal.value) return
  const { kind, key } = modal.value
  try {
    if (kind === 'append') {
      appendNoteText(key, appendText.value)
      setStatus('补充说明已追加到笔记；首次转办所用原文仍可通过「转办原文」查回')
    } else {
      const code = equipmentCode.value.trim() || equipmentSelect.value
      linkEquipment(key, code)
      setStatus(`已关联设备 ${code.trim()}：笔记仍保留在待登记缺陷清单中，故障文字仍可检索`)
    }
    closeModal()
    void refresh()
  } catch (err) {
    setStatus(err instanceof Error ? err.message : '操作失败', true)
  }
}

function onVisibility(): void {
  if (document.visibilityState === 'visible') void refresh()
}

onMounted(() => {
  void refresh()
  offChange = onFlowChange(scheduleRefresh)
  window.addEventListener(CHANGE_EVENT, scheduleRefresh)
  document.addEventListener('visibilitychange', onVisibility)
  pollTimer = setInterval(() => {
    if (document.visibilityState !== 'visible' || modal.value) return
    if (storageSignature() !== lastSignature) void refresh()
  }, 1000)
})

onUnmounted(() => {
  offChange?.()
  window.removeEventListener(CHANGE_EVENT, scheduleRefresh)
  document.removeEventListener('visibilitychange', onVisibility)
  if (pollTimer) clearInterval(pollTimer)
})
</script>

<style scoped>
.nd-panel {
  background: #fff;
  border: 1px solid var(--border, #cfdbd5);
  border-top: 4px solid #166554;
  border-radius: 14px;
  padding: 18px;
  margin: 18px 0;
}
.nd-title {
  font-size: 22px;
  margin: 0 0 6px;
  letter-spacing: -0.02em;
}
.nd-sub {
  color: var(--muted, #50665e);
  font-size: 13px;
  margin: 0 0 14px;
  line-height: 1.7;
}
.nd-filter {
  display: grid;
  grid-template-columns: 1.5fr 1fr 1fr auto;
  gap: 10px;
  align-items: end;
  background: #f4f8f5;
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 12px;
  padding: 12px;
}
.nd-field {
  display: grid;
  gap: 5px;
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}
.nd-field span {
  color: var(--muted, #50665e);
}
.nd-field input,
.nd-field select {
  width: 100%;
  border: 1px solid #9eafa4;
  border-radius: 8px;
  padding: 8px 10px;
  font: inherit;
  min-height: 40px;
  background: #fff;
  color: #192e27;
}
.nd-btns {
  display: flex;
  gap: 8px;
}
.nd-btn {
  border: 1px solid var(--border, #cfdbd5);
  background: #fff;
  border-radius: 8px;
  padding: 8px 14px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  min-height: 40px;
  color: #192e27;
}
.nd-btn.primary {
  background: #166554;
  border-color: #166554;
  color: #fff;
}
.nd-btn.secondary {
  background: #edf2ef;
}
.nd-btn.small {
  min-height: 36px;
  padding: 6px 11px;
  font-size: 13px;
}
.nd-btn:disabled {
  opacity: 0.55;
  cursor: default;
}
.nd-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 10px 0 4px;
}
.nd-chip {
  border: 1px solid #b9d2c6;
  background: #e7f0ea;
  color: #164e3f;
  border-radius: 999px;
  padding: 4px 12px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  min-height: 32px;
}
.nd-status {
  display: block;
  min-height: 22px;
  margin: 8px 0 0;
  font-size: 14px;
  font-weight: 600;
  color: #166554;
}
.nd-status.error {
  color: #b42318;
}
.nd-summary {
  font-size: 13px;
  color: var(--muted, #50665e);
  margin: 6px 2px 10px;
}
.nd-list {
  display: grid;
  gap: 12px;
}
.nd-empty {
  border: 1px dashed var(--border, #cfdbd5);
  border-radius: 12px;
  padding: 26px 16px;
  text-align: center;
  color: var(--muted, #50665e);
  background: #fafcfb;
}
.nd-row {
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 14px;
  padding: 14px;
  background: #fff;
  display: grid;
  gap: 8px;
  overflow-wrap: anywhere;
}
.nd-row.is-claimed {
  border-color: #bc7223;
  box-shadow: 0 0 0 2px rgb(188 114 35 / 18%);
}
.nd-row.is-transferred {
  background: #f6faf7;
}
.nd-row.is-accepted {
  border-color: #7fae94;
}
.nd-row-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
}
.nd-name {
  font-size: 17px;
  margin-right: auto;
}
.nd-badge {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 12px;
  font-weight: 700;
  line-height: 1.7;
  white-space: nowrap;
  background: #edf2ef;
  color: #40564e;
}
.nd-badge.region { background: #e8eef7; color: #274a73; }
.nd-badge.time { background: #f1f0ea; color: #5c5640; }
.nd-badge.pump { background: #fdf0e2; color: #8a4b12; }
.nd-badge.equip { background: #ece9f7; color: #4a3a86; }
.nd-badge.claim { background: #fbe7cf; color: #8a4b12; border: 1px solid #e3b57e; }
.nd-badge.state-pending { background: #eef2f7; color: #475569; }
.nd-badge.state-claimed { background: #fbe7cf; color: #8a4b12; }
.nd-badge.state-accepting { background: #fff3d6; color: #8a6110; border: 1px solid #ecd28a; }
.nd-badge.state-accepted { background: #dff0e6; color: #166554; border: 1px solid #a9d3bb; }
.nd-text {
  margin: 0;
  font-size: 15px;
  line-height: 1.7;
  white-space: pre-wrap;
}
.nd-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.nd-defect {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  background: #eaf5ee;
  border: 1px solid #bddccb;
  border-radius: 10px;
  padding: 8px 12px;
  font-size: 14px;
}
.nd-defect-code {
  font-family: 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-weight: 700;
  color: #0f5132;
  font-size: 15px;
}
.nd-defect-accept {
  font-size: 12px;
  color: #3f7a5c;
}
.nd-snapshot {
  background: #fbfaf6;
  border: 1px solid #e3ddc9;
  border-radius: 10px;
  padding: 10px 12px;
}
.nd-snapshot-label {
  font-size: 12px;
  font-weight: 700;
  color: #7a6a3f;
  margin-bottom: 4px;
}
.nd-snapshot-text {
  margin: 0;
  padding-left: 10px;
  border-left: 3px solid #d8c78f;
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
  color: #4a4433;
}
.nd-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 2px;
}
.nd-registry {
  margin-top: 14px;
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 12px;
  background: #fff;
  padding: 12px 16px;
}
.nd-registry summary {
  font-weight: 700;
  cursor: pointer;
}
.nd-registry-count {
  color: var(--muted, #50665e);
  font-weight: 600;
}
.nd-defect-items {
  display: grid;
  gap: 8px;
  margin-top: 10px;
}
.nd-defect-item {
  border-top: 1px solid var(--border, #cfdbd5);
  padding: 8px 0;
  display: grid;
  gap: 2px;
}
.nd-defect-item:first-child { border-top: 0; }
.nd-defect-item strong {
  font-family: ui-monospace, Menlo, monospace;
  color: #0f5132;
}
.nd-defect-item span { font-size: 13px; }
.nd-defect-item small { color: var(--muted, #50665e); }
.nd-registry-empty { color: var(--muted, #50665e); font-size: 13px; margin: 6px 0; }
.nd-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgb(15 23 42 / 42%);
  display: grid;
  place-items: center;
  padding: 18px;
  z-index: 50;
}
.nd-modal {
  width: min(520px, 100%);
  max-height: 88vh;
  overflow: auto;
  background: #fff;
  border-radius: 16px;
  padding: 20px;
  box-shadow: 0 20px 50px rgb(15 23 42 / 25%);
  display: grid;
  gap: 12px;
}
.nd-modal h3 { margin: 0; font-size: 18px; }
.nd-modal-field {
  display: grid;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
}
.nd-modal-field textarea,
.nd-modal-field input,
.nd-modal-field select {
  font: inherit;
  border: 1px solid #8caaa3;
  border-radius: 8px;
  padding: 10px 12px;
  width: 100%;
  background: #fff;
  color: #192e27;
}
.nd-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
@media (max-width: 720px) {
  .nd-filter { grid-template-columns: 1fr 1fr; }
  .nd-field:first-child { grid-column: 1 / -1; }
  .nd-btns { grid-column: 1 / -1; }
  .nd-btns .nd-btn { flex: 1; }
  .nd-name { width: 100%; margin-right: 0; }
  .nd-actions .nd-btn.small { flex: 1 1 calc(50% - 8px); }
}
</style>
