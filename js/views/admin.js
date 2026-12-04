// 管理（管理者のみ）：システム英単語、期間限定ガチャ、お知らせ投稿（申請受付は終了したため承認機能はない）
import { state, isAdmin, folderWords } from "../state.js";
import { specialThemeForEvent, activeGachaEvents } from "../logic.js";
import {
  loadSystemWords,
  createFolder, addSystemWord, deleteSystemWord, deleteFolder, saveEvent, updateEvent, deleteEvent, postNotice
} from "../data.js";
import { $, $$, esc, toast, busy, confirmDialog, onActions, setSegment } from "../ui.js";

let tab = "system";
let editingEventId = null; // 限定ガチャの編集中イベント（null は新規作成）
const openFolders = new Set();

function mount(root) {
  root.innerHTML = `
    <div class="segment wrap" role="group" aria-label="管理の内容">
      <button data-seg="tab" data-value="system" data-action="tab">システム英単語</button>
      <button data-seg="tab" data-value="events" data-action="tab">限定ガチャ</button>
      <button data-seg="tab" data-value="notices" data-action="tab">通知投稿</button>
    </div>
    <p class="muted">単語・デザインの申請受付は終了しました。</p>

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
        <h2 id="event-form-title">期間限定ガチャを作る</h2>
        <label class="field">ガチャ名<input name="eventName" placeholder="夏祭りガチャ"></label>
        <label class="field">開始<input type="datetime-local" name="start"></label>
        <label class="field">終了<input type="datetime-local" name="end"></label>
        <label class="field">特別テーマ（1%で排出）<select name="special"></select></label>
        <button class="btn btn-primary" id="event-submit">限定ガチャを保存</button>
        <button class="btn" type="button" data-action="cancelEventEdit" id="event-cancel" hidden>編集をやめる</button>
        <p class="muted">限定ガチャは複数作れて、期間が重なれば同時開催になります。内容を変えるときは「設定済み」の編集ボタンから。</p>
      </form>
      <h2>設定済み</h2>
      <ul class="rows" id="events"></ul>
    </div>

    <div data-tab="notices">
      <form class="panel stack" id="notice-form">
        <h2>お知らせを投稿</h2>
        <label class="field">タイトル<input name="noticeTitle" placeholder="メンテナンスのお知らせ"></label>
        <label class="field">本文<textarea name="noticeBody" rows="5" placeholder="本文を入力してください"></textarea></label>
        <button class="btn btn-primary">投稿する</button>
        <p class="muted">投稿すると、全ユーザーのログイン時にダイアログで表示され、マイページの通知にも載ります。</p>
      </form>
      <h2>投稿済み</h2>
      <ul class="rows" id="notices"></ul>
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

  $("#notice-form", root).addEventListener("submit", e => {
    e.preventDefault();
    const f = e.target;
    const title = f.noticeTitle.value.trim();
    const body = f.noticeBody.value.trim();
    if (!title || !body) return toast("タイトルと本文の両方を入力してください。", "error");
    busy($("button", f), async () => {
      await postNotice({ title, body });
      f.reset();
      toast("お知らせを投稿しました。");
    }, "投稿できませんでした");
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
    const editing = editingEventId;
    busy($("#event-submit", f), async () => {
      if (editing) await updateEvent(editing, { name, start, end, specialThemeId });
      else await saveEvent({ name, start, end, specialThemeId });
      editingEventId = null;
      f.reset();
      syncEventForm(root);
      toast(editing ? `限定ガチャ「${name}」を変更しました。` : `限定ガチャ「${name}」を保存しました。`);
    }, "保存できませんでした");
  });

  root.addEventListener("toggle", e => {
    const id = e.target.dataset?.folder;
    if (id) openFolders[e.target.open ? "add" : "delete"](id);
  }, true);

  onActions(root, {
    tab: el => { tab = el.dataset.value; update(root); },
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
    editEvent: el => {
      const ev = state.events.find(e => e.id === el.dataset.id);
      if (!ev) return;
      const f = $("#event-form", root);
      f.eventName.value = ev.name || "";
      f.start.value = toLocalInput(ev.startAt);
      f.end.value = toLocalInput(ev.endAt);
      if (ev.specialThemeId) f.special.value = ev.specialThemeId;
      editingEventId = ev.id;
      syncEventForm(root);
      f.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    cancelEventEdit: () => {
      editingEventId = null;
      $("#event-form", root).reset();
      syncEventForm(root);
    },
    delEvent: async el => {
      if (await confirmDialog({ title: `「${el.dataset.label}」を削除しますか？`, ok: "削除する", danger: true })) {
        if (editingEventId === el.dataset.id) {
          editingEventId = null;
          $("#event-form", root).reset();
          syncEventForm(root);
        }
        busy(el, () => deleteEvent(el.dataset.id), "削除できませんでした");
      }
    }
  });
}

// ISO文字列 → datetime-local の値（ローカル時刻）
function toLocalInput(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 限定ガチャフォームの見出し・ボタンを作成／編集モードに合わせる
function syncEventForm(root) {
  const editing = editingEventId != null;
  $("#event-form-title", root).textContent = editing ? "期間限定ガチャを編集" : "期間限定ガチャを作る";
  $("#event-submit", root).textContent = editing ? "変更を保存" : "限定ガチャを保存";
  $("#event-cancel", root).hidden = !editing;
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

  // システム英単語はログイン時には読んでいないので、管理画面で初めて読み込む
  if (!state.systemLoaded) loadSystemWords();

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
  syncEventForm(root);
  const date = v => (v ? new Date(v).toLocaleString("ja-JP") : "?");
  const activeIds = new Set(activeGachaEvents(state.events).map(ev => ev.id));
  $("#events", root).innerHTML = state.events.map(ev => `
    <li>
      <div class="grow">
        <strong>${esc(ev.name || "期間限定ガチャ")}</strong> ${activeIds.has(ev.id) ? `<span class="tag tag-hot">開催中</span>` : ""} ${editingEventId === ev.id ? `<span class="tag">編集中</span>` : ""}
        <div class="muted">${esc(date(ev.startAt))} 〜 ${esc(date(ev.endAt))}</div>
        <div class="muted">特別テーマ：${esc(specialThemeForEvent(ev, state.items)?.name || "未設定（限定テーマからランダム）")}${ev.enabled === false ? "、無効（旧形式の設定）" : ""}</div>
      </div>
      <button class="btn btn-small" data-action="editEvent" data-id="${esc(ev.id)}">編集</button>
      <button class="btn btn-small" data-action="delEvent" data-id="${esc(ev.id)}" data-label="${esc(ev.name || "期間限定ガチャ")}">削除</button>
    </li>`).join("") || `<li class="empty">限定ガチャは未設定です。</li>`;

  const noticeDate = t => {
    const d = t?.toDate ? t.toDate() : t ? new Date(t) : null;
    return d && !Number.isNaN(d.getTime()) ? d.toLocaleString("ja-JP") : "";
  };
  $("#notices", root).innerHTML = state.notices.map(n => `
    <li>
      <div class="grow">
        <strong>${esc(n.title || "お知らせ")}</strong>
        ${noticeDate(n.createdAt) ? `<div class="muted">${esc(noticeDate(n.createdAt))}</div>` : ""}
        <div>${esc(n.body || "")}</div>
      </div>
    </li>`).join("") || `<li class="empty">お知らせはまだありません。</li>`;
}

export default { mount, update, reset() { tab = "system"; editingEventId = null; openFolders.clear(); } };
