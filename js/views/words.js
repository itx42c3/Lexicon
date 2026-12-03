// 単語帳：登録済みの単語を探す（赤シートで暗記もできる）／追加を申請する
import { state, prefs } from "../state.js";
import { requestWord } from "../data.js";
import { $, esc, toast, busy, onActions, setSegment } from "../ui.js";

let filter = "all";

function mount(root) {
  root.innerHTML = `
    <details class="panel" id="add">
      <summary>新しい単語を申請する</summary>
      <form class="stack" novalidate>
        <label class="field">英単語<input name="en" autocapitalize="off" spellcheck="false" placeholder="resilient"></label>
        <label class="field">日本語訳<input name="ja" placeholder="回復力のある"></label>
        <label class="field">出題形式
          <select name="mode"><option value="choice">選択式向け</option><option value="spell">スペル入力向け</option></select>
        </label>
        <button class="btn btn-primary">追加を申請</button>
        <p class="muted">管理者が承認すると、出題と単語帳に反映されます。</p>
      </form>
    </details>
    <p class="muted" id="mine" hidden></p>

    <div class="sticky-tools">
      <input type="search" id="search" placeholder="英単語か日本語で検索" aria-label="単語を検索">
      <div class="toolbar">
        <div class="segment" role="group" aria-label="出題形式で絞り込み">
          <button data-seg="filter" data-value="all" data-action="filter">すべて</button>
          <button data-seg="filter" data-value="choice" data-action="filter">選択</button>
          <button data-seg="filter" data-value="spell" data-action="filter">スペル</button>
        </div>
        <label class="switch"><input type="checkbox" id="sheet"> 赤シート</label>
      </div>
    </div>
    <p class="muted" id="count"></p>
    <ul class="rows words" id="list"></ul>`;

  const form = $("form", root);
  form.addEventListener("submit", e => {
    e.preventDefault();
    const en = form.en.value.trim();
    const ja = form.ja.value.trim();
    if (!en || !ja) return toast("英単語と日本語訳の両方を入力してください。", "error");
    const key = en.toLowerCase();
    if (state.words.some(w => (w.en || "").toLowerCase() === key)) return toast(`「${en}」はすでに登録されています。`, "error");
    if (state.wordRequests.some(w => (w.en || "").toLowerCase() === key)) return toast(`「${en}」はすでに申請中です。`, "error");
    busy($("button", form), async () => {
      await requestWord({ en, ja, mode: form.mode.value });
      form.en.value = form.ja.value = "";
      form.en.focus();
      toast(`「${en}」の追加を申請しました。`);
    }, "申請できませんでした");
  });

  $("#search", root).addEventListener("input", () => update(root));
  const sheet = $("#sheet", root);
  sheet.checked = prefs.get("redsheet", false);
  sheet.addEventListener("change", () => { prefs.set("redsheet", sheet.checked); update(root); });
  onActions(root, {
    filter: el => { filter = el.dataset.value; update(root); },
    reveal: el => el.classList.toggle("shown")
  });
}

function update(root) {
  if (!state.profile) return;
  setSegment(root, "filter", filter);
  const keyword = $("#search", root).value.trim().toLowerCase();
  const hide = $("#sheet", root).checked;
  const list = state.words
    .filter(w => filter === "all" || (w.mode === "spell" ? "spell" : "choice") === filter)
    .filter(w => !keyword || (w.en || "").toLowerCase().includes(keyword) || (w.ja || "").toLowerCase().includes(keyword))
    .sort((a, b) => String(a.en).localeCompare(String(b.en)));

  const mine = state.wordRequests.filter(r => r.requestedBy === state.user.uid);
  $("#mine", root).hidden = !mine.length;
  $("#mine", root).textContent = `承認待ちのあなたの申請：${mine.map(r => r.en).join("、")}`;

  $("#count", root).textContent = state.master === "ready"
    ? `${list.length}語 / 全${state.words.length}語${hide ? "（訳はタップで表示）" : ""}` : "読み込み中…";
  $("#list", root).innerHTML = list.map(w => `
    <li>
      <strong class="en">${esc(w.en)}</strong>
      ${hide ? `<button class="redsheet" data-action="reveal"><span>${esc(w.ja)}</span></button>` : `<span>${esc(w.ja)}</span>`}
      <span class="tag">${w.mode === "spell" ? "スペル" : "選択"}</span>
    </li>`).join("")
    || (state.master !== "ready" ? "" : `<li class="empty">${state.words.length ? "条件に合う単語はありません。" : "まだ単語がありません。上のフォームから申請できます。"}</li>`);
}

export default { mount, update };
