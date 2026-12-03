// 単語帳：登録済みの単語を探す（赤シートで暗記もできる）
import { state, prefs } from "../state.js";
import { $, esc, onActions, setSegment } from "../ui.js";

let filter = "all";

function mount(root) {
  root.innerHTML = `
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

  $("#count", root).textContent = state.master === "ready"
    ? `${list.length}語 / 全${state.words.length}語${hide ? "（訳はタップで表示）" : ""}` : "読み込み中…";
  $("#list", root).innerHTML = list.map(w => `
    <li>
      <strong class="en">${esc(w.en)}</strong>
      ${hide ? `<button class="redsheet" data-action="reveal"><span>${esc(w.ja)}</span></button>` : `<span>${esc(w.ja)}</span>`}
      <span class="tag">${w.mode === "spell" ? "スペル" : "選択"}</span>
    </li>`).join("")
    || (state.master !== "ready" ? "" : `<li class="empty">${state.words.length ? "条件に合う単語はありません。" : "まだ単語がありません。マイページの「申請」から追加を申請できます。"}</li>`);
}

export default { mount, update };
