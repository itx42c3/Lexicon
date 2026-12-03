// ホーム：遊び方を選ぶ。次の目標とガチャの状況もここで分かる
import { state, ownedIds, folderWords, prefs } from "../state.js";
import { activeGachaEvent } from "../logic.js";
import { nameBand, titleBand } from "../theme.js";
import { $, esc, fmt, onActions, setSegment } from "../ui.js";
import { startGame } from "./game.js";

const COUNTS = [["5", "5問"], ["10", "10問"], ["15", "15問"], ["20", "20問"], ["0", "全部"]];
const KIND = { clears: ["クリア", "回"], score: ["累計スコア", "pt"], battles: ["対戦", "回"] };

// まだ持っていない行動報酬のうち、達成に一番近いもの
function nextGoal() {
  const owned = ownedIds();
  return state.items
    .filter(i => i.rewardOnly && i.reward && !owned.has(i.id))
    .map(i => ({ item: i, now: state.profile[i.reward.kind] ?? 0 }))
    .sort((a, b) => b.now / b.item.reward.threshold - a.now / a.item.reward.threshold)[0];
}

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

    <section class="panel">
      <h2>システム英単語</h2>
      <p class="muted">フォルダを選んで出題。正答率60%以上でチケットが1枚もらえます。</p>
      <label class="field">フォルダ<select id="home-folder"></select></label>
      <div class="segment wrap" role="group" aria-label="問題数">
        ${COUNTS.map(([v, l]) => `<button type="button" data-seg="count" data-value="${v}" data-action="count">${l}</button>`).join("")}
      </div>
      <button class="btn btn-block" data-action="system" id="home-system">このフォルダで始める</button>
    </section>

    <a class="panel link-row" href="#/gacha" id="home-gacha"></a>
    <a class="panel link-row" href="#/me" id="home-goal"></a>`;

  let count = prefs.get("count", "5");
  setSegment(root, "count", count);
  const folder = $("#home-folder", root);
  folder.addEventListener("change", () => prefs.set("folder", folder.value));

  onActions(root, {
    study: () => startGame({ mode: "study" }),
    battle: () => startGame({ mode: "battle" }),
    count: el => { count = el.dataset.value; prefs.set("count", count); setSegment(root, "count", count); },
    system: () => startGame({ mode: "system", folderId: folder.value, count })
  });
}

function update(root) {
  const p = state.profile;
  const ready = state.master === "ready";

  $(".hello", root).innerHTML = `
    <div class="who">${nameBand(p.nickname || "プレイヤー", p.equippedTheme)} ${titleBand(p.equippedTitle)}</div>
    <dl class="stats">
      <div><dt>累計スコア</dt><dd>${fmt(p.score)}</dd></div>
      <div><dt>クリア</dt><dd>${fmt(p.clears)}</dd></div>
      <div><dt>対戦</dt><dd>${fmt(p.battles)}</dd></div>
    </dl>`;

  const hasWords = state.words.some(w => w.en && w.ja);
  const notice = $("#home-notice", root);
  notice.hidden = ready && hasWords;
  notice.innerHTML = state.master === "loading" ? "単語を読み込んでいます…"
    : state.master === "error" ? "データを読み込めませんでした。ページを再読み込みしてください。"
    : `出題できる単語がまだありません。<a href="#/words">単語帳</a>から追加を申請してください。`;
  root.querySelectorAll("[data-play]").forEach(b => { b.disabled = !ready || !hasWords; });

  const select = $("#home-folder", root);
  const chosen = select.value || prefs.get("folder", "");
  const playable = state.folders.map(f => ({ ...f, n: folderWords(f.id).length })).filter(f => f.n > 0);
  select.innerHTML = playable.length
    ? playable.map(f => `<option value="${esc(f.id)}">${esc(f.name || "無題フォルダ")}（${f.n}語）</option>`).join("")
    : `<option value="">${ready ? "遊べるフォルダはまだありません" : "読み込み中…"}</option>`;
  if (playable.some(f => f.id === chosen)) select.value = chosen;
  select.disabled = !playable.length;
  $("#home-system", root).disabled = !playable.length;

  const event = activeGachaEvent(state.events);
  const tickets = p.tickets ?? 0;
  $("#home-gacha", root).innerHTML = `
    <div>
      <h2>ガチャ ${event ? `<span class="tag tag-hot">限定開催中</span>` : ""}</h2>
      <p class="muted">${tickets ? `チケットが ${fmt(tickets)} 枚あります。` : "チケットは単語学習で集められます。"}</p>
    </div>
    <span class="chevron" aria-hidden="true">›</span>`;

  const goal = ready && nextGoal();
  const goalEl = $("#home-goal", root);
  goalEl.hidden = !goal;
  if (goal) {
    const { threshold, kind } = goal.item.reward;
    const [label, unit] = KIND[kind] || ["", ""];
    goalEl.innerHTML = `
      <div class="grow">
        <h2>次の称号「${esc(goal.item.title)}」</h2>
        <p class="muted">${label}あと ${fmt(Math.max(0, threshold - goal.now))}${unit}</p>
        <progress max="${threshold}" value="${Math.min(goal.now, threshold)}"></progress>
      </div>
      <span class="chevron" aria-hidden="true">›</span>`;
  }
}

export default { mount, update };
