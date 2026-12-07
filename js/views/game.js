// プレイ画面（学習・対戦・システム英単語）と結果
import { state, emit, folderWords } from "../state.js";
import { pickQuestions, normalizeAnswer, clearReward, battleScore } from "../logic.js";
import { attachSpellGuard, createSpellKeyboard, isTouchDevice } from "../spell-input.js";
import { saveClear, addBattleRecord, addBattleTotals, recordPlay, grantMilestones } from "../data.js";
import { MAP_SIZE, isClear, rewardText } from "../rewards.js";
import { $, $$, esc, fmt, icon, toast, confirmDialog, onActions } from "../ui.js";

let game = null;
let timer = null;
let rootEl = null;
export const session = () => game;

export function endSession() {
  clearInterval(timer);
  timer = null;
  game = null;
}

export function startGame({ mode, folderId, count }) {
  if (state.master !== "ready") return toast("読み込み中です。少し待ってからお試しください。", "error");
  let pool = state.words, size = 5, folderName = "";
  if (mode === "system") {
    const folder = state.folders.find(f => f.id === folderId);
    pool = folder ? folderWords(folderId) : [];
    if (!pool.length) return toast("単語が入っているフォルダを選んでください。", "error");
    folderName = folder.name || "無題フォルダ";
    const wanted = Number(count);
    size = wanted === 0 ? pool.length : Math.min(Math.max(1, wanted || 5), pool.length);
  } else if (!state.words.some(w => w.en && w.ja)) {
    return toast("単語がまだ登録されていません。マイページの「申請」から追加できます。", "error");
  }
  endSession();
  game = {
    mode, folderId, folderName, count,
    questions: pickQuestions(size, pool, state.words, { spellAll: mode === "system" }),
    index: 0, correct: 0, marks: [], missed: [], answerMs: 0,
    locked: false, finished: false, startTime: performance.now()
  };
  if (location.hash !== "#/play") location.hash = "#/play";
  else draw();
}

export async function requestLeave() {
  if (game && !game.finished) {
    const ok = await confirmDialog({
      title: "プレイをやめますか？", body: "この回の記録は保存されません。",
      ok: "やめる", cancel: "続ける", danger: true
    });
    if (!ok) return false;
  }
  endSession();
  return true;
}

const modeLabel = () => ({ study: "単語学習", battle: "スコア対戦", system: game.folderName }[game.mode]);

// 解答済みの目盛り。対戦では正誤を出さない
function pips() {
  const total = game.questions.length;
  if (total > 30) return `<progress max="${total}" value="${game.marks.length}"></progress>`;
  return `<ol class="pips" aria-hidden="true">${game.questions.map((_, i) => {
    const mark = game.marks[i];
    const cls = mark === undefined ? (i === game.index ? "now" : "") : game.mode === "battle" ? "done" : mark ? "ok" : "ng";
    return `<li class="${cls}"></li>`;
  }).join("")}</ol>`;
}

function draw() {
  if (!rootEl || !game) return;
  if (game.index >= game.questions.length) return finish();
  const q = game.questions[game.index];
  game.locked = false;
  game.shownAt = performance.now();
  const first = (q.en || "").charAt(0);
  if (game.mode === "battle" && !timer) {
    timer = setInterval(() => {
      const el = rootEl && $("#timer", rootEl);
      if (el && game && !game.finished) el.textContent = elapsed().toFixed(1) + "秒";
    }, 100);
  }

  rootEl.innerHTML = `
    <header class="game-bar">
      <button class="icon-btn" data-action="quit" aria-label="やめる">${icon("close")}</button>
      <div class="game-info"><strong>${esc(modeLabel())}</strong><span>${game.index + 1} / ${game.questions.length}</span></div>
      <span class="timer" id="timer">${game.mode === "battle" ? elapsed().toFixed(1) + "秒" : ""}</span>
    </header>
    ${pips()}
    <div class="card ringed question">
      <p class="muted">${q.isSpell ? "意味に合う英単語を入力" : "正しい意味を選択"}</p>
      <div class="${q.isSpell ? "prompt-ja" : "headword"}">${esc(q.isSpell ? q.ja : q.en)}</div>
    </div>
    ${q.isSpell ? `
      <form class="spell">
        <p class="muted">答えは <b class="first">${esc(first)}</b> で始まります。全体を入力してください。</p>
        <input id="answer" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" lang="en" placeholder="${esc(first)}…" aria-label="英単語">
        <button class="btn btn-primary btn-big">解答する</button>
      </form>` : `
      <div class="choices">
        ${q.options.map((o, i) => `<button class="choice" data-action="choose" data-index="${i}"><kbd>${i + 1}</kbd><span>${esc(o)}</span></button>`).join("")}
      </div>`}
    <div class="feedback" aria-live="polite"></div>`;

  const form = $(".spell", rootEl);
  if (form) {
    const input = $("#answer", form);
    // 全角文字など英単語に使わない文字は入れさせない（デスクトップ・スマホ共通）
    attachSpellGuard(input);
    if (isTouchDevice()) {
      // スマホ：ネイティブキーボード（予測変換・IME）を出さず、画面内の QWERTY を使う
      input.readOnly = true;
      input.inputMode = "none";
      const submitBtn = $("button.btn-primary", form);
      form.insertBefore(createSpellKeyboard(input), submitBtn);
    }
    form.addEventListener("submit", e => { e.preventDefault(); submitSpell(); });
    input.addEventListener("keydown", e => { if (e.key === "Enter" && (e.isComposing || e.repeat)) e.preventDefault(); });
    input.focus();
  }
}

const elapsed = () => (performance.now() - game.startTime) / 1000;

function submitSpell() {
  if (!game || game.locked) return;
  const input = $("#answer", rootEl);
  const value = normalizeAnswer(input.value); // 空欄でも解答できる（空欄は不正解として処理する）
  const q = game.questions[game.index];
  if (game.mode !== "battle") $$(".spell input, .spell button", rootEl).forEach(el => { el.disabled = true; });
  answer(value === normalizeAnswer(q.en), q.en);
}

function choose(i) {
  if (!game || game.locked || game.finished) return;
  // 対戦は即座に次へ進むので、連打が次の問題の解答にならないようにする
  if (game.mode === "battle" && performance.now() - game.shownAt < 200) return;
  const q = game.questions[game.index];
  if (q.isSpell || q.options[i] === undefined) return;
  if (game.mode !== "battle") {
    $$(".choice", rootEl).forEach((btn, n) => {
      btn.disabled = true;
      if (q.options[n] === q.ja) btn.classList.add("correct");
      else if (n === i) btn.classList.add("wrong");
    });
  }
  answer(q.options[i] === q.ja, q.ja);
}

function answer(right, correctText) {
  const g = game;
  g.locked = true;
  g.answerMs += performance.now() - g.shownAt; // マップ用：正解表示の待ち時間は含めない
  const q = g.questions[g.index];
  g.marks[g.index] = right;
  if (right) g.correct++;
  else g.missed.push({ en: q.en, ja: q.ja });

  const next = () => { if (game === g) { g.index++; draw(); } };
  if (g.mode === "battle") return next();

  const fb = $(".feedback", rootEl);
  if (right) {
    fb.innerHTML = `<div class="verdict ok">正解</div>`;
    setTimeout(next, 700);
  } else {
    // 正解を読む時間が必要なので、自動では進めない
    const last = g.index >= g.questions.length - 1;
    fb.innerHTML = `
      <div class="verdict ng">不正解。正解は「<strong>${esc(correctText)}</strong>」</div>
      <button class="btn btn-primary btn-big btn-block" id="next">${last ? "結果を見る" : "次の問題へ"}</button>`;
    const btn = $("#next", fb);
    btn.addEventListener("click", next);
    btn.focus();
  }
}

function review(g) {
  if (!g.missed.length) return `<p class="verdict ok">全問正解です</p>`;
  return `
    <section class="panel">
      <h2>復習する単語（${g.missed.length}語）</h2>
      <ul class="rows">${g.missed.map(m => `<li><strong class="en">${esc(m.en)}</strong><span>${esc(m.ja)}</span></li>`).join("")}</ul>
    </section>`;
}

function finish() {
  const g = game;
  if (g.finished) return showResult(g);
  g.finished = true;
  clearInterval(timer);
  timer = null;
  const total = g.questions.length;
  const p = state.profile;
  if (g.mode === "battle") {
    const raw = Math.max(1, elapsed());
    g.seconds = Number(raw.toFixed(1));
    g.score = battleScore(g.correct, total, raw);
  } else {
    Object.assign(g, clearReward(g.mode, g.correct, total));
    p.tickets = (p.tickets ?? 0) + g.ticket;
    p.score = (p.score ?? 0) + g.score;
    p.monthlyScore = (p.monthlyScore ?? 0) + g.score;
    p.clears = (p.clears ?? 0) + 1;
  }
  showResult(g);
  emit();
  save(g);
}

// 失敗したら再試行できる。済んだ書き込みは繰り返さない
async function save(g) {
  const uid = state.user?.uid;
  const setStatus = (text, retry = false) => {
    g.status = text;
    g.canRetry = retry;
    if (game !== g) return;
    const el = $("#save-status", rootEl);
    if (el) el.innerHTML = `${esc(text)}${retry ? ` <button class="link" data-action="retry">もう一度保存</button>` : ""}`;
  };
  setStatus("保存中…");
  try {
    if (g.mode === "battle") {
      if (!g.recorded) {
        await addBattleRecord({ score: g.score, correct: g.correct, total: g.questions.length, seconds: g.seconds });
        g.recorded = true;
      }
      if (!g.counted) {
        await addBattleTotals(g.score);
        g.counted = true;
        if (state.user?.uid !== uid) return;
        state.profile.score = (state.profile.score ?? 0) + g.score;
        state.profile.monthlyScore = (state.profile.monthlyScore ?? 0) + g.score;
        state.profile.battles = (state.profile.battles ?? 0) + 1;
        emit();
      }
    } else if (!g.counted) {
      await saveClear({ ticket: g.ticket, score: g.score });
      g.counted = true;
    }
    if (state.user?.uid !== uid) return;
    if (!g.progress) {
      g.progress = await recordPlay({ mode: g.mode, correct: g.correct, total: g.questions.length, seconds: g.answerMs / 1000 });
      if (game === g) showProgress(g);
    }
    setStatus(g.mode === "battle" ? "ランキングに保存しました" : "保存しました");
    if (state.user?.uid !== uid) return;
    const granted = await grantMilestones();
    if (granted.length) toast(`称号を獲得しました：${granted.map(i => i.title).join("、")}`);
  } catch (err) {
    setStatus(`結果を保存できませんでした：${err.message}`, true);
  }
}

// マンスリーマップで進んだ分と、受け取った報酬
function showProgress(g) {
  const el = rootEl && $("#map-progress", rootEl);
  const r = g.progress;
  if (!el || !r) return;
  const goalItem = r.goal?.itemId && state.items.find(i => i.id === r.goal.itemId);
  const head = r.steps ? `マップを <strong>${r.steps}マス</strong> 進みました（${r.to} / ${MAP_SIZE}）`
    : r.from >= MAP_SIZE ? "今月のマップはゴール済みです"
    : isClear(g.correct, g.questions.length) ? "問題数が少ないため、マップは進みません"
    : "正答率60%以上でマップが進みます";
  el.hidden = false;
  el.innerHTML = `
    <p>${head}</p>
    ${r.steps ? `<p class="muted">正答率で${r.base}、スピードで+${r.speed}（5問あたり）</p>` : ""}
    ${r.goal ? `<p class="good">ゴール！ ${goalItem ? `「${esc(goalItem.name)}」と` : ""}${rewardText(r.goal)}を獲得しました</p>` : ""}
    ${r.squares.length ? `<p class="good">マス報酬：${rewardText({
      tickets: r.squares.reduce((s, x) => s + (x.tickets || 0), 0),
      score: r.squares.reduce((s, x) => s + (x.score || 0), 0)
    })}</p>` : ""}
    <a class="link" href="#/reward">報酬を見る</a>`;
}

function showResult(g) {
  const total = g.questions.length;
  const tickets = state.profile.tickets ?? 0;
  const head = g.mode === "battle" ? `
      <h1>対戦スコア</h1>
      <div class="big-score">${fmt(g.score)}<small>pt</small></div>
      <p>正解 ${g.correct} / ${total}（${Math.round(g.correct / total * 100)}%）、タイム ${g.seconds.toFixed(1)}秒</p>` : `
      <h1>${g.mode === "study" ? "学習完了" : esc(g.folderName)}</h1>
      <div class="big-score">${g.correct}<small>/ ${total} 問正解</small></div>
      <p>スコア <strong>+${fmt(g.score)} pt</strong></p>
      <p class="${g.ticket ? "good" : "muted"}">${g.ticket ? "ガチャチケットを1枚獲得しました" : `あと${g.need - g.correct}問正解でチケットがもらえました`}</p>`;
  rootEl.innerHTML = `
    <div class="card ringed result">${head}<p class="muted" id="save-status" role="status">${esc(g.status || "")}</p></div>
    <section class="panel map-progress" id="map-progress" aria-live="polite" hidden></section>
    <div class="actions">
      <button class="btn btn-primary btn-big" data-action="again">もう一度</button>
      ${g.mode === "battle" ? `<a class="btn btn-big" href="#/ranking">ランキングを見る</a>`
        : tickets > 0 ? `<a class="btn btn-big" href="#/gacha">チケットを使う</a>` : ""}
      <a class="btn btn-big" href="#/home">ホームへ</a>
    </div>
    ${review(g)}`;
  showProgress(g);
}

function onKey(e) {
  if (!game || game.finished || e.ctrlKey || e.metaKey || e.altKey || e.repeat || $("dialog[open]")) return;
  const n = Number(e.key);
  if (Number.isInteger(n) && n >= 1 && !game.questions[game.index]?.isSpell) {
    e.preventDefault();
    choose(n - 1);
  }
}

function mount(root) {
  rootEl = root;
  document.addEventListener("keydown", onKey);
  onActions(root, {
    choose: el => choose(Number(el.dataset.index)),
    quit: async () => { if (await requestLeave()) location.hash = "#/home"; },
    again: () => startGame({ mode: game.mode, folderId: game.folderId, count: game.count }),
    retry: () => save(game)
  });
  draw();
}

function unmount() {
  document.removeEventListener("keydown", onKey);
  rootEl = null;
}

export default { mount, unmount };
