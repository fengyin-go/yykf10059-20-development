import {
  DEFECT_WORDS,
  CHANGE_EVENT,
  appendNoteText,
  claimNote,
  filterFieldNotes,
  getTransfer,
  installGlobalApi,
  linkEquipment,
  listDefectRows,
  listEquipment,
  loadFieldNotes,
  loadFlow,
  onFlowChange,
  retrieveDefect,
  transferNote,
} from "./desk-core.js";

installGlobalApi();

const $ = (id) => document.getElementById(id);

const els = {
  form: $("flow-filter"),
  keyword: $("flow-keyword"),
  region: $("flow-region"),
  scope: $("flow-scope"),
  reset: $("flow-reset"),
  chips: $("keyword-chips"),
  keywordList: $("defect-word-list"),
  regionList: $("region-list"),
  status: $("flow-status"),
  summary: $("flow-summary"),
  items: $("flow-items"),
  defectItems: $("defect-items"),
  defectCount: $("defect-count"),
  modal: $("flow-modal"),
  modalTitle: $("flow-modal-title"),
  modalBody: $("flow-modal-body"),
  modalOk: $("flow-modal-ok"),
  modalCancel: $("flow-modal-cancel"),
};

const filters = { keyword: "", region: "", scope: "pending" };
const busyKeys = new Set();
let allNotes = [];
let renderSeq = 0;
let modalContext = null; // { kind: 'append' | 'equipment', key }

function setStatus(message, isError = false) {
  if (!els.status) return;
  els.status.textContent = message || "";
  els.status.classList.toggle("error", Boolean(isError));
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatTime(iso) {
  if (!iso) return "采集时间未知";
  const t = Date.parse(typeof iso === "string" ? iso.replace(" ", "T") : iso);
  if (Number.isNaN(t)) return String(iso);
  const d = new Date(t);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function badge(text, className, testid) {
  const span = document.createElement("span");
  span.className = `badge ${className}`;
  span.textContent = text;
  if (testid) span.setAttribute("data-testid", testid);
  return span;
}

// ── 筛选器辅助 ────────────────────────────────────────────────

function populateAuxLists(notes) {
  if (els.keywordList && !els.keywordList.options.length) {
    for (const word of DEFECT_WORDS.slice(0, 18)) {
      const opt = document.createElement("option");
      opt.value = word;
      els.keywordList.appendChild(opt);
    }
  }
  if (els.regionList) {
    const regions = [...new Set(notes.map((n) => n.region).filter(Boolean))].sort();
    const current = new Set([...els.regionList.options].map((o) => o.value));
    for (const region of regions) {
      if (current.has(region)) continue;
      const opt = document.createElement("option");
      opt.value = region;
      els.regionList.appendChild(opt);
    }
  }
  if (els.chips && !els.chips.childElementCount) {
    for (const word of ["泄漏", "泵", "异响", "振动", "渗漏", "过热", "松动", "故障"]) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.textContent = word;
      chip.dataset.testid = "keyword-chip";
      chip.addEventListener("click", () => {
        els.keyword.value = word;
        filters.keyword = word;
        void render({ query: true });
      });
      els.chips.appendChild(chip);
    }
  }
}

function readFiltersFromForm() {
  filters.keyword = els.keyword.value.trim();
  filters.region = els.region.value.trim();
  filters.scope = els.scope.value;
}

// ── 行渲染 ────────────────────────────────────────────────────

function renderRow(note, flow) {
  const key = note.key;
  const claim = flow.claims[key];
  const transfer = flow.transfers[key];
  const article = document.createElement("article");
  article.className = "flow-row";
  article.dataset.testid = "flow-row";
  article.dataset.noteKey = key;
  article.dataset.noteId = String(note.id);
  article.dataset.claimed = claim ? "true" : "false";
  article.dataset.transferState = transfer ? transfer.status : "none";
  if (claim) article.classList.add("is-claimed");
  if (transfer) article.classList.add("is-transferred", `is-${transfer.status}`);

  const head = document.createElement("div");
  head.className = "row-head";

  const name = document.createElement("strong");
  name.className = "row-name";
  name.textContent = note.name;
  name.setAttribute("data-testid", "note-name");
  head.appendChild(name);

  if (note.region) head.appendChild(badge(note.region, "badge-region", "note-region"));
  const collectedRaw = note.row["记录时间"] ?? note.row["采集时间"] ?? note.row.created ?? note.collectedAt;
  head.appendChild(badge(`采集 ${formatTime(collectedRaw)}`, "badge-time", "note-collected-at"));

  if (claim) {
    const claimBadge = badge("已领取", "badge-claim", "claimed-badge");
    claimBadge.title = `领取人：${claim.by || "值班员"} · ${formatTime(claim.claimedAt)}`;
    head.appendChild(claimBadge);
  }

  let stateText = "待登记";
  let stateClass = "badge-state state-pending";
  if (transfer?.status === "accepting") {
    stateText = "转办受理中";
    stateClass = "badge-state state-accepting";
  } else if (transfer?.status === "accepted") {
    stateText = "已受理";
    stateClass = "badge-state state-accepted";
  } else if (claim) {
    stateText = "已领取·待转办";
    stateClass = "badge-state state-claimed";
  }
  head.appendChild(badge(stateText, stateClass, "row-state"));
  article.appendChild(head);

  const text = document.createElement("p");
  text.className = "row-text";
  text.dataset.testid = "note-text";
  text.textContent = note.text || "（笔记无文字内容）";
  article.appendChild(text);

  const meta = document.createElement("div");
  meta.className = "row-meta";
  if (note.pumpNo) meta.appendChild(badge(`泵号 ${note.pumpNo}`, "badge-pump", "pump-no"));
  if (note.equipmentCode) {
    const eq = badge(`关联设备 ${note.equipmentCode}`, "badge-equip", "equipment-link");
    meta.appendChild(eq);
  }
  if (meta.childElementCount) article.appendChild(meta);

  if (transfer) {
    const codeLine = document.createElement("div");
    codeLine.className = "row-defect";
    codeLine.dataset.testid = "defect-code-line";

    const label = document.createElement("span");
    label.className = "defect-label";
    label.textContent = "缺陷受理编号：";
    codeLine.appendChild(label);

    const code = document.createElement("code");
    code.className = "defect-code";
    code.dataset.testid = "defect-code";
    code.textContent = transfer.defectCode;
    codeLine.appendChild(code);

    const accept = document.createElement("span");
    accept.className = "defect-accept";
    accept.dataset.testid = "defect-accept-state";
    accept.textContent = transfer.status === "accepted" ? "缺陷端已受理，编号已回写" : "缺陷端受理中，编号回传中…";
    codeLine.appendChild(accept);
    article.appendChild(codeLine);
  }

  const snapshot = document.createElement("div");
  snapshot.className = "row-snapshot";
  snapshot.dataset.testid = "snapshot-box";
  snapshot.hidden = true;
  const snapshotLabel = document.createElement("div");
  snapshotLabel.className = "snapshot-label";
  snapshotLabel.textContent = "首次转办所用原文（补写不覆盖此快照）";
  const quote = document.createElement("blockquote");
  quote.className = "snapshot-text";
  quote.dataset.testid = "snapshot-text";
  quote.textContent = transfer?.sourceText || "";
  snapshot.append(snapshotLabel, quote);
  article.appendChild(snapshot);

  const actions = document.createElement("div");
  actions.className = "row-actions";
  actions.appendChild(makeActionButton("claim", claim ? "已领取" : "领取", "claim-btn", {
    disabled: Boolean(claim),
    variant: claim ? "secondary" : "secondary",
  }));
  actions.appendChild(makeActionButton("transfer", "转办缺陷", "transfer-btn", { variant: "primary" }));
  actions.appendChild(makeActionButton("retrieve", "取回原号", "retrieve-btn", { variant: "secondary" }));
  actions.appendChild(makeActionButton("snapshot", "转办原文", "snapshot-btn", { variant: "secondary" }));
  actions.appendChild(makeActionButton("append", "补充说明", "append-btn", { variant: "secondary" }));
  actions.appendChild(makeActionButton("equipment", "关联设备", "link-equip-btn", { variant: "secondary" }));
  article.appendChild(actions);

  return article;
}

function makeActionButton(action, label, testid, options = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `btn small ${options.variant === "primary" ? "primary" : "secondary"}`;
  button.dataset.action = action;
  button.dataset.testid = testid;
  button.textContent = label;
  if (options.disabled) button.disabled = true;
  return button;
}

function renderRegistry() {
  const defects = listDefectRows();
  els.defectCount.textContent = defects.length ? `（${defects.length} 条）` : "";
  if (!els.defectItems) return;
  els.defectItems.replaceChildren();
  if (!defects.length) {
    const empty = document.createElement("p");
    empty.className = "registry-empty";
    empty.textContent = "缺陷端暂无受理记录；手机端转办后会在此建档并回写编号。";
    els.defectItems.appendChild(empty);
    return;
  }
  for (const defect of defects.slice().reverse()) {
    const item = document.createElement("article");
    item.className = "defect-item";
    item.dataset.testid = "defect-row";
    item.dataset.defectCode = String(defect["登记编号"] ?? "");
    const code = document.createElement("strong");
    code.textContent = String(defect["登记编号"] ?? "—");
    const part = document.createElement("span");
    part.textContent = `${String(defect["缺陷部位"] ?? "")} · ${String(defect["严重等级"] ?? "")} · ${String(defect.status ?? "")}`;
    const src = document.createElement("small");
    src.textContent = `来源笔记：${String(defect.sourceNoteKey ?? "—")}`;
    item.append(code, part, src);
    els.defectItems.appendChild(item);
  }
}

// 搜索页结果集：显式筛选时按条件重新取键；动作回写/跨页刷新只更新这些行的状态，
// 保留旧搜索页的行（旧手机/锁屏页/接班人页面都能从原行取回缺陷号）。
let resultKeys = null

async function render(options = {}) {
  const seq = ++renderSeq
  try {
    allNotes = await loadFieldNotes()
    const flow = loadFlow()
    const queried = filterFieldNotes(allNotes, {
      keyword: filters.keyword,
      region: filters.region,
      scope: filters.scope,
      flow,
    })

    if (options.query || resultKeys === null) {
      resultKeys = queried.map((n) => n.key)
    }
    const byKey = new Map(allNotes.map((n) => [n.key, n]))
    const visible = resultKeys.map((key) => byKey.get(key)).filter(Boolean)

    populateAuxLists(allNotes)

    const totalPending = allNotes.filter((n) => !flow.transfers[n.key]).length
    const transferredCount = Object.keys(flow.transfers).length

    els.summary.innerHTML = "";
    const summaryText = document.createElement("span");
    summaryText.dataset.testid = "flow-summary-text";
    summaryText.textContent = `本搜索页保留 ${visible.length} 条 · 条件命中 ${queried.length} 条 · 全部待登记 ${totalPending} 条 · 已转办 ${transferredCount} 条`;
    els.summary.appendChild(summaryText);

    els.items.replaceChildren();
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "flow-empty";
      empty.dataset.testid = "flow-empty";
      empty.textContent = filters.scope === "transferred"
        ? "还没有已转办的笔记。"
        : "没有符合缺陷词/区域条件的未转办现场记录，可换个缺陷词或清空区域再试。";
      els.items.appendChild(empty);
    } else {
      for (const note of visible) {
        if (seq !== renderSeq) return;
        els.items.appendChild(renderRow(note, flow));
      }
    }
    renderRegistry();
    lastSignature = currentSignature();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "列表读取失败", true);
  }
}

function currentSignature() {
  try {
    return `${localStorage.getItem("patrol-notes:note-flow:v1") || ""}#${localStorage.getItem("patrol-notes:entries") || ""}`;
  } catch {
    return "";
  }
}
let lastSignature = "";

// ── 行内动作 ─────────────────────────────────────────────────

function rowKeyFromEvent(event) {
  const row = event.target.closest(".flow-row");
  return row ? row.dataset.noteKey : null;
}

async function withRowBusy(key, button, fn) {
  if (busyKeys.has(key)) return;
  busyKeys.add(key);
  if (button) {
    button.setAttribute("aria-busy", "true");
    button.disabled = true;
  }
  try {
    await fn();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : "操作失败", true);
  } finally {
    busyKeys.delete(key);
    if (button) {
      button.removeAttribute("aria-busy");
      // 重新渲染会替换按钮；若按钮仍在文档中则恢复可点（幂等重提需要）
      if (button.isConnected && button.dataset.action !== "claim") button.disabled = false;
    }
    await render();
  }
}

els.items.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const key = rowKeyFromEvent(event);
  if (!key) return;
  const action = button.dataset.action;

  if (action === "claim") {
    void withRowBusy(key, button, async () => {
      const result = claimNote(key);
      setStatus(result.duplicated ? "这条笔记已领取过" : "已领取：重新筛选时只会标记这一条原笔记，同题其他条目不受影响");
    });
    return;
  }

  if (action === "transfer") {
    void withRowBusy(key, button, async () => {
      const keyword = filters.keyword || "";
      const result = await transferNote(key, { keyword });
      if (result.duplicate) {
        setStatus(`该笔记已转办，重复提交只认首次缺陷号：${result.defectCode}`);
      } else {
        setStatus(`转办已送达缺陷端，首次缺陷号 ${result.defectCode}，受理结果正在回写笔记待办…`);
      }
      // 等待受理回写完成后给出明确结果
      const fetched = await retrieveDefect(key, { timeoutMs: 5000 });
      if (fetched.ok && !fetched.pending) {
        setStatus(result.duplicate
          ? `沿用首次缺陷号 ${fetched.defectCode}，未重复创建缺陷`
          : `缺陷端已受理，缺陷编号 ${fetched.defectCode} 已回写笔记待办`);
      }
    });
    return;
  }

  if (action === "retrieve") {
    void withRowBusy(key, button, async () => {
      const result = await retrieveDefect(key);
      if (!result.ok) {
        setStatus(result.message || "该笔记尚未转办", true);
        return;
      }
      if (result.pending) {
        setStatus(`缺陷号 ${result.defectCode} 已生成，缺陷端受理回传中，请稍后再点「取回原号」`);
      } else {
        setStatus(`已取回该笔记的受理缺陷编号：${result.defectCode}`);
      }
    });
    return;
  }

  if (action === "snapshot") {
    const box = event.target.closest(".flow-row")?.querySelector('[data-testid="snapshot-box"]');
    const transfer = getTransfer(key);
    if (!transfer) {
      setStatus("该笔记尚未转办，暂无首次转办原文快照", true);
      return;
    }
    if (box) {
      box.hidden = !box.hidden;
      if (!box.hidden) box.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    setStatus(`首次转办原文已留存（${formatTime(transfer.requestedAt)}），后续补写不会改变它`);
    return;
  }

  if (action === "append") {
    openAppendModal(key);
    return;
  }

  if (action === "equipment") {
    openEquipmentModal(key);
  }
});

// ── 弹窗（补充说明 / 关联设备） ─────────────────────────────────

function openModal(title, bodyBuilder, onConfirm) {
  els.modalTitle.textContent = title;
  els.modalBody.replaceChildren();
  bodyBuilder(els.modalBody);
  els.modal.hidden = false;
  els.modalOk.onclick = async () => {
    try {
      await onConfirm(els.modalBody);
      closeModal();
      await render();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "操作失败", true);
    }
  };
}

function closeModal() {
  els.modal.hidden = true;
  modalContext = null;
  els.modalOk.onclick = null;
}

els.modalCancel.addEventListener("click", closeModal);
els.modal.addEventListener("click", (e) => {
  if (e.target === els.modal) closeModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !els.modal.hidden) closeModal();
});

function openAppendModal(key) {
  modalContext = { kind: "append", key };
  openModal("补充现场说明", (body) => {
    const label = document.createElement("label");
    label.className = "modal-field";
    const span = document.createElement("span");
    span.textContent = "追加到笔记原文（首次转办快照不会被改写）";
    const textarea = document.createElement("textarea");
    textarea.id = "append-text";
    textarea.dataset.testid = "append-text";
    textarea.rows = 4;
    textarea.placeholder = "例如：复测发现泄漏点位于机械密封处，地面有少量积水。";
    label.append(span, textarea);
    body.appendChild(label);
    setTimeout(() => textarea.focus(), 0);
  }, async (body) => {
    const value = body.querySelector("#append-text")?.value || "";
    appendNoteText(key, value);
    setStatus("补充说明已追加到笔记；首次转办所用原文仍可通过「转办原文」查回");
  });
}

function openEquipmentModal(key) {
  modalContext = { kind: "equipment", key };
  const equipments = listEquipment();
  openModal("关联设备（不影响待登记清单）", (body) => {
    const label = document.createElement("label");
    label.className = "modal-field";
    const span = document.createElement("span");
    span.textContent = "选择设备清册中的设备，或直接填写设备编号";
    const select = document.createElement("select");
    select.id = "equipment-select";
    select.dataset.testid = "equipment-select";
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "— 选择设备 —";
    select.appendChild(placeholder);
    for (const eq of equipments) {
      const opt = document.createElement("option");
      opt.value = eq.code;
      opt.textContent = `${eq.code} ${eq.name}${eq.region ? `（${eq.region}）` : ""}`;
      select.appendChild(opt);
    }
    const input = document.createElement("input");
    input.id = "equipment-code";
    input.dataset.testid = "equipment-code-input";
    input.placeholder = "或手工填写设备编号，如 PUMP-03";
    input.autocomplete = "off";
    select.addEventListener("change", () => {
      if (select.value) input.value = select.value;
    });
    label.append(span, select, input);
    body.appendChild(label);
  }, async (body) => {
    const code = body.querySelector("#equipment-code")?.value || body.querySelector("#equipment-select")?.value || "";
    linkEquipment(key, code);
    setStatus(`已关联设备 ${code.trim()}：笔记仍保留在待登记缺陷清单中，故障文字仍可检索`);
  });
}

// ── 筛选表单与刷新联动 ────────────────────────────────────────

els.form.addEventListener("submit", (e) => {
  e.preventDefault();
  readFiltersFromForm();
  void render({ query: true });
});

els.reset.addEventListener("click", () => {
  els.keyword.value = "";
  els.region.value = "";
  els.scope.value = "pending";
  filters.keyword = "";
  filters.region = "";
  filters.scope = "pending";
  void render({ query: true });
});

// 其他手机/标签页写入后自动刷新（storage 事件 + BroadcastChannel + 本页事件）
let refreshScheduled = false;
function scheduleRefresh() {
  if (refreshScheduled) return;
  refreshScheduled = true;
  setTimeout(() => {
    refreshScheduled = false;
    if (els.modal && els.modal.hidden) void render();
  }, 120);
}
onFlowChange(scheduleRefresh);
window.addEventListener(CHANGE_EVENT, scheduleRefresh);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void render();
});
// 轮询兜底：页面长时间停留（锁屏恢复）时，仅在存储确实变化后重渲染，
// 避免打断展开的快照或正在进行的点击。
setInterval(() => {
  if (document.visibilityState !== "visible" || !els.modal.hidden) return;
  if (currentSignature() !== lastSignature) void render();
}, 1000);

// 首屏
void render();
