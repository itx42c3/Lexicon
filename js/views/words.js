// 単語帳：登録済みの単語を探す（赤シートで暗記もできる）
import { state, prefs } from "../state.js";
import { $, esc, onActions, setSegment } from "../ui.js";

const PAGE = 150; // 一度に表示する語数。1500語を超えても入力が重くならないようにする
let filter = "all";
let shown = PAGE;

function mount(root) {
  shown = PAGE;
  root.innerHTML = `
    <div class="sticky-tools">
      <input type="search" id="search" enterkeyhint="search" autocomplete="off" placeholder="英単語か日本語で検索" aria-label="単語を検索">
      <div class="toolbar">
        <div class="segment" role="group" aria-label="出題形式で絞り込み">
          <button data-seg="filter" data-value="all" data-action="filter">すべて</button>
          <button data-seg="filter" data-value="choice" data-action="filter">選択</button>
          <button data-seg="filter" data-value="spell" data-action="filter">スペル</button>
        </div>
        <label class="switch"><input type="checkbox" id="sheet"> 赤シート</label>
      </div>
    </div>
    <p class="muted" id="count" role="status"></p>
    <ul class="rows words" id="list"></ul>
    <button class="btn more" id="more" data-action="more" hidden></button>`;

  // 打ち鍵のたびに描き直さず、入力が止まってから絞り込む
  let wait;
  $("#search", root).addEventListener("input", () => {
    clearTimeout(wait);
    wait = setTimeout(() => { shown = PAGE; update(root); }, 120);
  });
  const sheet = $("#sheet", root);
  sheet.checked = prefs.get("redsheet", false);
  sheet.addEventListener("change", () => { prefs.set("redsheet", sheet.checked); update(root); });
  onActions(root, {
    filter: el => { filter = el.dataset.value; shown = PAGE; update(root); },
    more: () => { shown += PAGE; update(root); },
    reveal: el => {
      el.classList.toggle("shown");
      el.setAttribute("aria-pressed", String(el.classList.contains("shown")));
    }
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
  const visible = list.slice(0, shown);

  $("#count", root).textContent = state.master === "ready"
    ? `${list.length}語 / 全${state.words.length}語${hide ? "（訳はタップで表示）" : ""}` : "読み込み中…";
  // 赤シートのボタンは訳が隠れて名前が空になるので、読み上げ用に名前を付ける
  $("#list", root).innerHTML = visible.map(w => `
    <li>
      <strong class="en">${esc(w.en)}</strong>
      ${hide ? `<button class="redsheet" data-action="reveal" aria-pressed="false" aria-label="${esc(w.en)}の意味を表示"><span>${esc(w.ja)}</span></button>` : `<span>${esc(w.ja)}</span>`}
      <span class="tag">${w.mode === "spell" ? "スペル" : "選択"}</span>
    </li>`).join("")
    || (state.master !== "ready" ? "" : `<li class="empty">${state.words.length ? "条件に合う単語はありません。" : "まだ単語がありません。マイページの「申請」から追加を申請できます。"}</li>`);

  const more = $("#more", root);
  more.hidden = list.length <= visible.length;
  more.textContent = `さらに${Math.min(PAGE, list.length - visible.length)}語を表示（残り${list.length - visible.length}語）`;
}

export default { mount, update };
