// ホーム：遊び方を選ぶ
import { state, folderWords, prefs } from "../state.js";
import { loadSystemWords } from "../data.js";
import { nameBand, titleBand } from "../theme.js";
import { $, esc, fmt, onActions, setSegment, toast } from "../ui.js";
import { startGame } from "./game.js";

let systemLoading = false;

const COUNTS = [["5", "5問"], ["10", "10問"], ["15", "15問"], ["20", "20問"], ["0", "全部"]];
function mount(root) {
  root.innerHTML = `
    <header class="hello"></header>
    <p class="notice" id="home-notice" hidden></p>

    <section class="card ringed study">
      <h2>単語学習</h2>
      <p>4択とスペル入力の5問。3問以上正解でガチャチケットが1枚もらえます。</p>
      <button class="btn btn-primary btn-big" data-action="study" data-play>学習をはじめる</button>
    </section>

    <section class="panel mode-row">
      <div>
        <h2>スコア対戦</h2>
        <p class="muted">正答率とスピードで競う5問の一発勝負。結果はランキングに載ります。</p>
      </div>
      <button class="btn" data-action="battle" data-play>対戦する</button>
    </section>

    <a class="panel link-row" href="#/training">
      <div>
        <h2>定期考査対策</h2>
        <p class="muted">長文の穴埋めと例文の並び替え。ひとりでも、最大4人の対戦でも。</p>
      </div>
      <span class="chevron" aria-hidden="true">›</span>
    </a>

    <section class="panel">
      <h2>システム英単語</h2>
      <p class="muted">フォルダを選んで出題。正答率60%以上でチケットが1枚もらえます。</p>
      <label class="field">フォルダ<select id="home-folder"></select></label>
      <div class="segment wrap" role="group" aria-label="問題数">
        ${COUNTS.map(([v, l]) => `<button type="button" data-seg="count" data-value="${v}" data-action="count">${l}</button>`).join("")}
      </div>
      <button class="btn btn-block" data-action="system" id="home-system">フォルダを読み込む</button>
    </section>`;

  let count = prefs.get("count", "5");
  setSegment(root, "count", count);
  const folder = $("#home-folder", root);
  folder.addEventListener("change", () => prefs.set("folder", folder.value));

  onActions(root, {
    study: () => startGame({ mode: "study" }),
    battle: () => startGame({ mode: "battle" }),
    count: el => { count = el.dataset.value; prefs.set("count", count); setSegment(root, "count", count); },
    // システム英単語はホーム表示では読まず、開始ボタンが押されたときに初めて読む。
    // 読み込んだ直後はフォルダ一覧を表示し、フォルダを選んでもう一度押すと出題する。
    system: async () => {
      if (state.systemLoaded) return startGame({ mode: "system", folderId: folder.value, count });
      systemLoading = true;
      update(root); // ボタンの表示は update() が状態から決める
      try {
        await loadSystemWords();
      } catch (err) {
        toast(`フォルダを読み込めませんでした：${err.message}`, "error");
      } finally {
        systemLoading = false; // 失敗してもボタンが押せないままにならないようにする
        update(root);
      }
      if (state.folders.some(f => folderWords(f.id).length)) toast("フォルダを読み込みました。フォルダを選んで始めてください。");
    }
  });
}

function update(root) {
  const p = state.profile;
  const ready = state.master === "ready";

  $(".hello", root).innerHTML = `
    <div class="who">${nameBand(p.nickname || "プレイヤー", p.equippedTheme)} ${titleBand(p.equippedTitle)}</div>
    <dl class="stats">
      <div><dt>累計スコア</dt><dd>${fmt(p.score)}</dd></div>
      <div><dt>今月のスコア</dt><dd>${fmt(p.monthlyScore)}</dd></div>
      <div><dt>クリア</dt><dd>${fmt(p.clears)}</dd></div>
    </dl>`;

  const hasWords = state.words.some(w => w.en && w.ja);
  const notice = $("#home-notice", root);
  notice.hidden = ready && hasWords;
  notice.innerHTML = state.master === "loading" ? "単語を読み込んでいます…"
    : state.master === "error" ? "データを読み込めませんでした。ページを再読み込みしてください。"
    : `出題できる単語がまだありません。<a href="#/me">マイページ</a>の「申請」から追加できます。`;
  root.querySelectorAll("[data-play]").forEach(b => { b.disabled = !ready || !hasWords; });

  // システム英単語はホーム表示では読まない（読み込みは開始ボタン押下時）
  const select = $("#home-folder", root);
  const chosen = select.value || prefs.get("folder", "");
  const playable = state.folders.map(f => ({ ...f, n: folderWords(f.id).length })).filter(f => f.n > 0);
  select.innerHTML = playable.length
    ? playable.map(f => `<option value="${esc(f.id)}">${esc(f.name || "無題フォルダ")}（${f.n}語）</option>`).join("")
    : `<option value="">${systemLoading ? "読み込み中…" : state.systemLoaded ? "遊べるフォルダはまだありません" : "「フォルダを読み込む」を押すと読み込みます"}</option>`;
  if (playable.some(f => f.id === chosen)) select.value = chosen;
  select.disabled = !playable.length;
  // 未読み込みのうちは「押すと読み込む」ために有効にしておく。何が起きるかをボタンの文言で伝える
  const start = $("#home-system", root);
  start.disabled = systemLoading || (state.systemLoaded ? !playable.length : !ready);
  start.textContent = systemLoading ? "読み込み中…" : state.systemLoaded ? "このフォルダで始める" : "フォルダを読み込む";
}

export default { mount, update };
