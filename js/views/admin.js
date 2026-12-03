// 管理（管理者のみ）：申請の承認、システム英単語、期間限定ガチャ
import { state, isAdmin, folderWords } from "../state.js";
import { specialThemeForEvent, activeGachaEvent } from "../logic.js";
import {
  loadMaster, approveWord, rejectWord, approveUiItem, rejectUiItem,
  createFolder, addSystemWord, deleteSystemWord, deleteFolder, saveEvent, deleteEvent
} from "../data.js";
import { $, $$, esc, safeColor, toast, busy, confirmDialog, onActions, setSegment } from "../ui.js";

let tab = "words";
let working = false;           // 全承認／全却下の二重実行防止
const inFlight = new Set();    // 承認・却下の二重押し防止
const openFolders = new Set();

const KINDS = {
  word: { list: () => state.wordRequests, approve: approveWord, reject: rejectWord },
  ui: { list: () => state.uiRequests, approve: approveUiItem, reject: rejectUiItem }
};

function mount(root) {
  root.innerHTML = `
    <div class="segment wrap" role="group" aria-label="管理の内容">
      <button data-seg="tab" data-value="words" data-action="tab">単語申請 <b id="n-word"></b></button>
      <button data-seg="tab" data-value="ui" data-action="tab">デザイン申請 <b id="n-ui"></b></button>
      <button data-seg="tab" data-value="system" data-action="tab">システム英単語</button>
      <button data-seg="tab" data-value="events" data-action="tab">限定ガチャ</button>
    </div>

    <div data-tab="words">
      <p class="muted">承認すると、その単語が出題されるようになります。</p>
      <div class="bulk" id="bulk-word"></div>
      <ul class="rows" id="req-word"></ul>
    </div>
    <div data-tab="ui">
      <p class="muted">承認すると、ガチャの景品に追加されます。</p>
      <div class="bulk" id="bulk-ui"></div>
      <ul class="rows" id="req-ui"></ul>
    </div>

    <div data-tab="system">
      <form class="panel stack" id="folder-form">
        <h2>フォルダを作る</h2>
        <div class="with-button"><input name="folder" placeholder="Unit 1" aria-label="フォルダ名"><button class="btn">作る</button></div>
      </form>
      <form class="panel stack" id="sys-form">
        <h2>単語を追加</h2>
        <label class="field">追加先フォルダ<select name="folderId"></select></label>
        <label class="field">英単語<input name="en" autocapitalize="off" spellcheck="false" placeholder="apple"></label>
        <label class="field">日本語訳<input name="ja" placeholder="りんご"></label>
        <label class="field">出題形式<select name="mode"><option value="choice">選択式</option><option value="spell">スペル</option></select></label>
        <button class="btn btn-primary">単語を追加</button>
      </form>
      <h2>フォルダ一覧</h2>
      <div id="folders"></div>
    </div>

    <div data-tab="events">
      <form class="panel stack" id="event-form">
        <h2>期間限定ガチャを作る</h2>
        <label class="field">ガチャ名<input name="eventName" placeholder="夏祭りガチャ"></label>
        <label class="field">開始<input type="datetime-local" name="start"></label>
        <label class="field">終了<input type="datetime-local" name="end"></label>
        <label class="field">特別テーマ（1%で排出）<select name="special"></select></label>
        <button class="btn btn-primary">限定ガチャを保存</button>
        <p class="muted">内容を変えるときは、削除してから作り直してください。</p>
      </form>
      <h2>設定済み</h2>
      <ul class="rows" id="events"></ul>
    </div>`;

  $("#folder-form", root).addEventListener("submit", e => {
    e.preventDefault();
    const input = e.target.folder;
    const name = input.value.trim();
    if (!name) return toast("フォルダ名を入力してください。", "error");
    if (state.folders.some(f => f.name === name)) return toast("同じ名前のフォルダがすでにあります。", "error");
    busy($("button", e.target), async () => {
      await createFolder(name);
      input.value = "";
      toast(`フォルダ「${name}」を作りました。`);
    }, "作成できませんでした");
  });

  $("#sys-form", root).addEventListener("submit", e => {
    e.preventDefault();
    const f = e.target;
    const folderId = f.folderId.value;
    const en = f.en.value.trim();
    const ja = f.ja.value.trim();
    if (!folderId) return toast("先にフォルダを作ってください。", "error");
    if (!en || !ja) return toast("英単語と日本語訳の両方を入力してください。", "error");
    if (folderWords(folderId).some(w => (w.en || "").toLowerCase() === en.toLowerCase())) {
      return toast("そのフォルダにはすでに同じ単語があります。", "error");
    }
    busy($("button", f), async () => {
      await addSystemWord({ folderId, en, ja, mode: f.mode.value });
      f.en.value = f.ja.value = "";
      f.en.focus(); // 続けて入力できる
      toast(`「${en}」を追加しました。`);
    }, "追加できませんでした");
  });

  $("#event-form", root).addEventListener("submit", e => {
    e.preventDefault();
    const f = e.target;
    const name = f.eventName.value.trim();
    const { value: start } = f.start;
    const { value: end } = f.end;
    const specialThemeId = f.special.value;
    if (!name || !start || !end || !specialThemeId) return toast("ガチャ名・開始・終了・特別テーマをすべて入力してください。", "error");
    if (new Date(start) >= new Date(end)) return toast("終了日時は開始日時より後にしてください。", "error");
    busy($("button", f), async () => {
      await saveEvent({ name, start, end, specialThemeId });
      f.reset();
      toast(`限定ガチャ「${name}」を保存しました。`);
    }, "保存できませんでした");
  });

  root.addEventListener("toggle", e => {
    const id = e.target.dataset?.folder;
    if (id) openFolders[e.target.open ? "add" : "delete"](id);
  }, true);

  onActions(root, {
    tab: el => { tab = el.dataset.value; update(root); },
    approve: el => decide(el.dataset.kind, el.dataset.id, "approve"),
    reject: el => decide(el.dataset.kind, el.dataset.id, "reject"),
    approveAll: el => decideAll(root, el.dataset.kind, "approve"),
    rejectAll: el => decideAll(root, el.dataset.kind, "reject"),
    delWord: async el => {
      if (await confirmDialog({ title: `「${el.dataset.label}」を削除しますか？`, ok: "削除する", danger: true })) {
        busy(el, () => deleteSystemWord(el.dataset.id), "削除できませんでした");
      }
    },
    delFolder: async el => {
      if (await confirmDialog({ title: `フォルダ「${el.dataset.label}」を削除しますか？`, body: "中の単語もすべて削除されます。", ok: "削除する", danger: true })) {
        busy(el, () => deleteFolder(el.dataset.id), "削除できませんでした");
      }
    },
    delEvent: async el => {
      if (await confirmDialog({ title: `「${el.dataset.label}」を削除しますか？`, ok: "削除する", danger: true })) {
        busy(el, () => deleteEvent(el.dataset.id), "削除できませんでした");
      }
    }
  });
}

async function runDecision(kind, request, action) {
  if (inFlight.has(request.id)) return false;
  inFlight.add(request.id);
  try {
    await KINDS[kind][action](request);
    return true;
  } catch (err) {
    toast(`${action === "approve" ? "承認" : "却下"}できませんでした：${err.message}`, "error");
    return false;
  } finally {
    inFlight.delete(request.id);
  }
}

async function decide(kind, id, action) {
  if (!isAdmin() || working) return;
  const request = KINDS[kind].list().find(r => r.id === id);
  if (request && await runDecision(kind, request, action)) await loadMaster();
}

async function decideAll(root, kind, action) {
  const list = [...KINDS[kind].list()];
  if (!isAdmin() || working || !list.length) return;
  const verb = action === "approve" ? "承認" : "却下";
  const ok = await confirmDialog({ title: `${list.length}件をすべて${verb}しますか？`, ok: `すべて${verb}`, danger: action === "reject" });
  if (!ok || working) return;
  working = true;
  update(root);
  let done = 0;
  try {
    for (const request of list) if (await runDecision(kind, request, action)) done++;
  } finally {
    working = false;
    await loadMaster();
    toast(`${done}件を${verb}しました。`);
  }
}

function requestRows(kind) {
  const list = KINDS[kind].list();
  if (!list.length) return `<li class="empty">承認待ちはありません。</li>`;
  return list.map(r => {
    const body = kind === "word"
      ? `<strong class="en">${esc(r.en)}</strong> ${esc(r.ja)} <span class="tag">${r.mode === "spell" ? "スペル" : "選択"}</span>`
      : `<span class="tag rarity-${esc(r.rarity || "R")}">${esc(r.rarity || "R")}</span> <strong>${esc(r.name)}</strong>
         <span class="tag">${r.type === "title" ? "称号" : "テーマ"}</span>
         ${r.type === "title" ? `<div>「${esc(r.title)}」</div>` : ""}
         ${r.type === "theme" && r.colors ? `<div class="dots">${["bg", "surface", "text", "accent", "border"].map(k => `<i title="${k}" style="background:${safeColor(r.colors[k], "#fff")}"></i>`).join("")}</div>` : ""}`;
    return `
      <li>
        <div class="grow">${body}<div class="muted">申請者：${esc(r.requestedByName || "不明")}</div></div>
        <div class="row-actions">
          <button class="btn btn-small btn-primary" data-action="approve" data-kind="${kind}" data-id="${esc(r.id)}" ${working ? "disabled" : ""}>承認</button>
          <button class="btn btn-small" data-action="reject" data-kind="${kind}" data-id="${esc(r.id)}" ${working ? "disabled" : ""}>却下</button>
        </div>
      </li>`;
  }).join("");
}

// 選択中の値を保ったまま <select> の中身を差し替える
function fillSelect(select, options, emptyLabel) {
  const previous = select.value;
  select.innerHTML = options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")
    || `<option value="">${emptyLabel}</option>`;
  if (options.some(([v]) => v === previous)) select.value = previous;
}

function update(root) {
  if (!state.profile || !isAdmin()) return;
  setSegment(root, "tab", tab);
  $$("[data-tab]", root).forEach(el => { el.hidden = el.dataset.tab !== tab; });

  for (const kind of ["word", "ui"]) {
    const n = KINDS[kind].list().length;
    $(`#n-${kind}`, root).textContent = n || "";
    $(`#req-${kind}`, root).innerHTML = requestRows(kind);
    $(`#bulk-${kind}`, root).innerHTML = n ? `
      <button class="btn btn-small btn-primary" data-action="approveAll" data-kind="${kind}" ${working ? "disabled" : ""}>全て承認（${n}件）</button>
      <button class="btn btn-small" data-action="rejectAll" data-kind="${kind}" ${working ? "disabled" : ""}>全て却下</button>` : "";
  }

  fillSelect($("#sys-form", root).folderId,
    state.folders.map(f => [f.id, `${f.name || "無題フォルダ"}（${folderWords(f.id).length}語）`]), "フォルダがまだありません");
  $("#folders", root).innerHTML = state.folders.map(f => {
    const words = folderWords(f.id);
    const name = f.name || "無題フォルダ";
    return `
      <details class="panel" data-folder="${esc(f.id)}" ${openFolders.has(f.id) ? "open" : ""}>
        <summary>${esc(name)} <span class="muted">${words.length}語</span></summary>
        <ul class="rows">${words.map(w => `
          <li><span class="grow"><strong class="en">${esc(w.en)}</strong> ${esc(w.ja)}</span>
          <button class="btn btn-small" data-action="delWord" data-id="${esc(w.id)}" data-label="${esc(w.en)}">削除</button></li>`).join("") || `<li class="empty">単語はまだありません。</li>`}
        </ul>
        <button class="btn btn-small btn-danger" data-action="delFolder" data-id="${esc(f.id)}" data-label="${esc(name)}">フォルダを削除</button>
      </details>`;
  }).join("") || `<p class="muted">フォルダはまだありません。上のフォームから作ってください。</p>`;

  fillSelect($("#event-form", root).special,
    state.items.filter(i => i.limitedOnly).map(i => [i.id, i.name]), "読み込み中…");
  const date = v => (v ? new Date(v).toLocaleString("ja-JP") : "?");
  const active = activeGachaEvent(state.events);
  $("#events", root).innerHTML = state.events.map(ev => `
    <li>
      <div class="grow">
        <strong>${esc(ev.name || "期間限定ガチャ")}</strong> ${active?.id === ev.id ? `<span class="tag tag-hot">開催中</span>` : ""}
        <div class="muted">${esc(date(ev.startAt))} 〜 ${esc(date(ev.endAt))}</div>
        <div class="muted">特別テーマ：${esc(specialThemeForEvent(ev, state.items)?.name || "未設定（3種からランダム）")}${ev.enabled === false ? "、無効（旧形式の設定）" : ""}</div>
      </div>
      <button class="btn btn-small" data-action="delEvent" data-id="${esc(ev.id)}" data-label="${esc(ev.name || "期間限定ガチャ")}">削除</button>
    </li>`).join("") || `<li class="empty">限定ガチャは未設定です。</li>`;
}

export default { mount, update, reset() { tab = "words"; working = false; openFolders.clear(); } };
