// ランキング（累計スコア／月別スコア／対戦TOP15）
import { state } from "../state.js";
import { loadRanking } from "../data.js";
import { nameBand, titleBand } from "../theme.js";
import { $, esc, num, fmt, onActions, setSegment } from "../ui.js";
import { periodKeys } from "../rewards.js";

let board = "total";
let data = null;
let error = "";

function mount(root) {
  root.innerHTML = `
    <div class="toolbar">
      <div class="segment" role="group" aria-label="ランキングの種類">
        <button data-seg="board" data-value="total" data-action="board">累計スコア</button>
        <button data-seg="board" data-value="monthly" data-action="board">月別スコア</button>
        <button data-seg="board" data-value="battle" data-action="board">対戦TOP15</button>
      </div>
      <button class="btn btn-small" data-action="refresh">更新</button>
    </div>
    <p class="notice" id="mine" hidden></p>
    <ol class="ranks" id="list"></ol>`;
  onActions(root, {
    board: el => { board = el.dataset.value; update(root); },
    refresh: () => refresh(root)
  });
  data = null;
  refresh(root);
}

async function refresh(root) {
  const btn = $("[data-action=refresh]", root);
  btn.disabled = true;
  btn.textContent = "更新中…";
  error = "";
  try {
    data = await loadRanking();
  } catch (err) {
    error = err.message;
  }
  if (!root.isConnected) return;
  btn.disabled = false;
  btn.textContent = "更新";
  update(root);
}

function row(rank, uid, body, value, sub) {
  const mine = uid === state.user?.uid;
  return `
    <li class="${mine ? "me" : ""}">
      <span class="rank rank-${rank}">${rank}</span>
      <div class="grow">${body}${mine ? ` <span class="muted">あなた</span>` : ""}</div>
      <div class="score"><strong>${fmt(value)} pt</strong><span class="muted">${esc(sub)}</span></div>
    </li>`;
}

function update(root) {
  if (!state.profile) return;
  setSegment(root, "board", board);
  const list = $("#list", root);
  const mine = $("#mine", root);
  mine.hidden = true;
  if (error) return void (list.innerHTML = `<li class="empty">読み込めませんでした：${esc(error)}</li>`);
  if (!data) return void (list.innerHTML = `<li class="empty">読み込み中…</li>`);

  const users = new Map(data.users.map(u => [u.id, u]));
  if (board === "monthly") {
    const month = periodKeys().month;
    const monthly = data.users.filter(u => u.monthlyKey === month)
      .sort((a, b) => num(b.monthlyScore) - num(a.monthlyScore));
    const index = monthly.findIndex(u => u.id === state.user.uid);
    if (index >= 0) {
      const gap = index > 0 ? num(monthly[index - 1].monthlyScore) - num(monthly[index].monthlyScore) : 0;
      mine.hidden = false;
      mine.textContent = index === 0 ? "今月の月別ランキングで現在1位です。" : `今月の月別ランキングであなたは${index + 1}位。ひとつ上まで ${fmt(gap)} pt です。`;
    }
    list.innerHTML = monthly.map((u, i) => row(i + 1, u.id,
      `${nameBand(u.nickname || "プレイヤー", u.equippedTheme)}<div>${titleBand(u.equippedTitle)}</div>`,
      u.monthlyScore, `累計${fmt(u.score)}pt`)).join("") || `<li class="empty">今月の月別スコアはまだありません</li>`;
  } else if (board === "total") {
    const index = data.users.findIndex(u => u.id === state.user.uid);
    if (index >= 0) {
      const gap = index > 0 ? num(data.users[index - 1].score) - num(data.users[index].score) : 0;
      mine.hidden = false;
      mine.textContent = index === 0 ? "あなたは現在1位です。" : `あなたは${index + 1}位。ひとつ上まで ${fmt(gap)} pt です。`;
    }
    list.innerHTML = data.users.map((u, i) => row(i + 1, u.id,
      `${nameBand(u.nickname || "プレイヤー", u.equippedTheme)}<div>${titleBand(u.equippedTitle)}</div>`,
      u.score, `クリア${num(u.clears)}回`)).join("") || `<li class="empty">まだプレイヤーがいません</li>`;
  } else {
    list.innerHTML = data.battles.map((b, i) => {
      const u = users.get(b.uid);
      return row(i + 1, b.uid,
        nameBand(u?.nickname || b.nickname || "プレイヤー", u?.equippedTheme),
        b.score, `${num(b.correct)}/${num(b.total ?? 5)}問、${b.seconds == null ? "-" : num(b.seconds)}秒`);
    }).join("") || `<li class="empty">まだ対戦記録がありません。ホームの「対戦する」で最初の記録を残せます。</li>`;
  }
}

export default { mount, update };
