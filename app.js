import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail,
  sendEmailVerification
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  getDocs,
  addDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCGOpyLOeaSmRhNflIsx4KmZai_Dxw5MWw",
  authDomain: "lexicon-88232.firebaseapp.com",
  projectId: "lexicon-88232",
  storageBucket: "lexicon-88232.firebasestorage.app",
  messagingSenderId: "573933201878",
  appId: "1:573933201878:web:dda18634fa60215f9edc77"
};

import { UI_ITEMS, STARTER_ITEM_IDS } from "./ui-items.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

let currentUser = null;
let userProfile = null;
let wordsCache = [];
let pendingRequests = [];
let uiItemRequests = [];
let uiItemsCache = [];
let pendingNickname = ""; // 新規登録時の表示名（onAuthStateChanged側のプロフィール作成で使う）

// 単語申請の承認・却下ができる管理者（Firebase Authのメールアドレスで判定）
const ADMIN_EMAIL = "mei.kome.yh.1230@gmail.com";
function isAdminUser() {
  return !!currentUser && (currentUser.email || "").toLowerCase() === ADMIN_EMAIL;
}

/* ====================== 画面遷移 ====================== */

const SCREENS = ["title", "login", "menu", "game"];
let currentScreen = "title";

window.showScreen = function (name) {
  currentScreen = name;
  SCREENS.forEach(s => document.getElementById(`screen-${s}`).classList.toggle("hidden", s !== name));
  window.scrollTo(0, 0);
  if (name === "login") {
    const email = document.getElementById("auth-email");
    if (!email.value) email.focus();
  }
};

window.onTitleStart = function () {
  showScreen(currentUser ? "menu" : "login");
};

function updateTitleButton() {
  const btn = document.getElementById("btn-start");
  btn.textContent = currentUser
    ? `続きから（${userProfile?.nickname || currentUser.email.split("@")[0]}）`
    : "ゲームスタート";
}

/* ====================== プロフィール ====================== */

const THEME_VAR_KEYS = [
  ["bg", "--bg"], ["surface", "--surface"], ["surfaceAlt", "--surface-alt"],
  ["text", "--text"], ["muted", "--muted"], ["accent", "--accent"],
  ["accentText", "--accent-text"], ["border", "--border"]
];
function clearThemeVars() {
  for (const [, cssVar] of THEME_VAR_KEYS) document.body.style.removeProperty(cssVar);
}

// 装備中のテーマを端末に覚えておき、次回の読み込み時に最初から反映する（index.html 側で復元）
const THEME_CACHE_KEY = "lexicon-theme-cache";
function cacheTheme(theme, colors) {
  try { localStorage.setItem(THEME_CACHE_KEY, JSON.stringify({ theme, colors: colors || null })); } catch (e) {}
}
function resetThemeToDefault() {
  document.body.setAttribute("data-theme", "default");
  clearThemeVars();
  try { localStorage.removeItem(THEME_CACHE_KEY); } catch (e) {}
}

function applyEquippedUI(profile) {
  const equippedTheme = profile?.equippedTheme || "default";
  const equippedTitle = profile?.equippedTitle || "見習い単語ハンター";
  document.body.setAttribute("data-theme", equippedTheme);
  // 色データを直接持つテーマ（ユーザー申請→承認されたカスタムテーマ）は CSS変数へ直書きする
  const themeItem = uiItemsCache.find(i => i.type === "theme" && i.theme === equippedTheme);
  clearThemeVars();
  if (themeItem?.colors) {
    for (const [key, cssVar] of THEME_VAR_KEYS) {
      if (themeItem.colors[key]) document.body.style.setProperty(cssVar, themeItem.colors[key]);
    }
  }
  // マスターデータ読み込み前（カスタムテーマの色がまだ分からない間）はキャッシュを上書きしない
  if (themeItem || ["default", "washi", "chalkboard", "cyber"].includes(equippedTheme)) {
    cacheTheme(equippedTheme, themeItem?.colors);
  }
  document.getElementById("badge-title").textContent = equippedTitle;
}

function renderProfileUI() {
  if (!userProfile) return;
  applyEquippedUI(userProfile);
  const tickets = userProfile.tickets ?? 0;
  document.getElementById("disp-name").textContent = userProfile.nickname || "プレイヤー";
  document.getElementById("disp-email").textContent = currentUser?.email || "";
  document.getElementById("stat-tickets").textContent = tickets;
  document.getElementById("stat-score").textContent = userProfile.score ?? 0;
  document.getElementById("stat-clears").textContent = userProfile.clears ?? 0;
  document.getElementById("stat-items").textContent = (userProfile.ownedItems || STARTER_ITEM_IDS).length;
  document.getElementById("btn-pull-gacha").disabled = tickets <= 0;
  document.getElementById("gacha-hint").textContent =
    tickets > 0 ? `チケット残り ${tickets} 枚` : "チケットがありません。単語学習で3問以上正解すると1枚もらえます。";
  renderInventory();
  updateTitleButton();
}

async function ensureUserProfile(user, nicknameInput = "") {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    const defaultProfile = {
      nickname: nicknameInput || user.email.split("@")[0],
      tickets: 2,
      score: 0,
      clears: 0,
      equippedTheme: "default",
      equippedTitle: "見習い単語ハンター",
      ownedItems: [...STARTER_ITEM_IDS]
    };
    await setDoc(ref, defaultProfile);
    userProfile = defaultProfile;
  } else {
    userProfile = snap.data();
    // 初期アイテム（標準テーマ・初期称号）を持っていない既存ユーザーへ配布する
    const ownedNow = userProfile.ownedItems || [];
    const missingStarters = STARTER_ITEM_IDS.filter(id => !ownedNow.includes(id));
    if (missingStarters.length > 0) {
      userProfile.ownedItems = [...ownedNow, ...missingStarters];
      await updateDoc(ref, { ownedItems: userProfile.ownedItems });
    }
    if (nicknameInput && !userProfile.nickname) {
      userProfile.nickname = nicknameInput;
      await updateDoc(ref, { nickname: nicknameInput });
    }
  }
  renderProfileUI();
}

async function loadMasterData() {
  const wordsSnap = await getDocs(collection(db, "words"));
  wordsCache = wordsSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  // UIアイテムは ui-items.js の定義を正とし、Firestore分は同じ id を上書き＋追加分をマージ
  const itemsSnap = await getDocs(collection(db, "uiItems"));
  const firestoreItems = itemsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const byId = new Map(UI_ITEMS.map(i => [i.id, { ...i }]));
  for (const fi of firestoreItems) byId.set(fi.id, { ...(byId.get(fi.id) || {}), ...fi });
  uiItemsCache = [...byId.values()];

  const pendingSnap = await getDocs(collection(db, "wordRequests"));
  pendingRequests = pendingSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  // UIテーマ・称号の承認待ち（これまで読み込まれておらず、管理画面に表示されなかった）
  const uiReqSnap = await getDocs(collection(db, "uiItemRequests"));
  uiItemRequests = uiReqSnap.docs.map(d => ({ id: d.id, ...d.data() }));

  renderWordsList();
  renderPendingList();
  renderUiItemRequests();
  renderInventory();
  // カスタムテーマの色データが揃ったので、装備中テーマを正しく反映し直す
  if (userProfile) applyEquippedUI(userProfile);
}

window.renderWordsList = function () {
  const tbody = document.getElementById("words-list-body");
  document.getElementById("word-count").textContent = wordsCache.length;
  if (wordsCache.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" class="muted">まだ単語がありません。上のフォームから申請し、承認されるとここに表示されます。</td></tr>`;
    return;
  }
  const keyword = (document.getElementById("word-search")?.value || "").trim().toLowerCase();
  const list = keyword
    ? wordsCache.filter(w => (w.en || "").toLowerCase().includes(keyword) || (w.ja || "").toLowerCase().includes(keyword))
    : wordsCache;
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="3" class="muted">「${escapeHtml(keyword)}」に一致する単語はありません。</td></tr>`;
    return;
  }
  tbody.innerHTML = list
    .map(w => `<tr><td><strong>${escapeHtml(w.en)}</strong></td><td>${escapeHtml(w.ja)}</td><td>${w.mode === "spell" ? "スペル" : "選択"}</td></tr>`)
    .join("");
};

function renderInventory() {
  // カスタマイズはメニュー上部のカードに置き、テーマと称号を分けて並べる
  const themesEl = document.getElementById("custom-themes");
  const titlesEl = document.getElementById("custom-titles");
  if (!themesEl || !titlesEl || !userProfile) return;
  const owned = [...new Set([...(userProfile.ownedItems || []), ...STARTER_ITEM_IDS])];
  const ownedItems = uiItemsCache.filter(item => owned.includes(item.id));

  const renderOne = item => {
    const isEquipped =
      (item.type === "theme" && userProfile.equippedTheme === item.theme) ||
      (item.type === "title" && userProfile.equippedTitle === item.title);
    return `
      <li class="item ${isEquipped ? "equipped" : ""}">
        <div class="item-main">
          <span class="badge rarity-${escapeHtml(item.rarity || "N")}">${escapeHtml(item.rarity || "N")}</span>
          <strong>${escapeHtml(item.name)}</strong>
        </div>
        <button class="small ${isEquipped ? "" : "primary"}" onclick="equipItem('${escapeHtml(item.id)}')" ${isEquipped ? "disabled" : ""}>
          ${isEquipped ? "装備中" : "装備する"}
        </button>
      </li>`;
  };
  const themes = ownedItems.filter(i => i.type === "theme");
  const titles = ownedItems.filter(i => i.type === "title");
  themesEl.innerHTML = themes.length ? themes.map(renderOne).join("") : `<li class="item-empty">所持テーマがありません。</li>`;
  titlesEl.innerHTML = titles.length ? titles.map(renderOne).join("") : `<li class="item-empty">所持称号がありません。</li>`;
}

window.equipItem = async function (itemId) {
  if (!currentUser || !userProfile) return;
  const item = uiItemsCache.find(i => i.id === itemId);
  if (!item) return;

  const updates = {};
  if (item.type === "theme" && item.theme) {
    updates.equippedTheme = item.theme;
    userProfile.equippedTheme = item.theme;
  }
  if (item.type === "title" && item.title) {
    updates.equippedTitle = item.title;
    userProfile.equippedTitle = item.title;
  }

  // 先に見た目を反映してから保存する（待たされた感じをなくす）
  renderProfileUI();
  try {
    await updateDoc(doc(db, "users", currentUser.uid), updates);
  } catch (err) {
    alert("装備の保存に失敗しました：" + err.message);
  }
};

/* ====================== 認証 ====================== */

function authErrorMessage(err) {
  const code = err?.code || "";
  switch (code) {
    case "auth/invalid-email":
      return "メールアドレスの形式が正しくありません";
    case "auth/user-not-found":
    case "auth/invalid-credential":
    case "auth/wrong-password":
      return "メールアドレスまたはパスワードが違います";
    case "auth/email-already-in-use":
      return "このメールアドレスは既に登録されています";
    case "auth/weak-password":
      return "パスワードは6文字以上にしてください";
    case "auth/too-many-requests":
      return "試行回数が多すぎます。しばらく待ってから再度お試しください";
    case "auth/network-request-failed":
      return "ネットワークエラーが発生しました";
    default:
      return err.message;
  }
}

function setAuthBusy(busy) {
  const login = document.getElementById("btn-login");
  login.disabled = busy;
  login.textContent = busy ? "処理中…" : "ログイン";
  document.getElementById("btn-register").disabled = busy;
}

function readAuthForm() {
  return {
    email: document.getElementById("auth-email").value.trim(),
    password: document.getElementById("auth-password").value,
    nickname: document.getElementById("auth-nickname").value.trim()
  };
}

// ログイン/登録に成功すると onAuthStateChanged がプロフィール作成とメニュー遷移を行う
window.loginUser = async function () {
  const { email, password, nickname } = readAuthForm();
  const msg = document.getElementById("auth-message");
  msg.textContent = "";

  if (!email || !password) {
    msg.innerHTML = `<span class="msg-err">メールアドレスとパスワードを入力してください。</span>`;
    return;
  }

  setAuthBusy(true);
  pendingNickname = nickname;
  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    msg.innerHTML = `<span class="msg-err">ログイン失敗：${escapeHtml(authErrorMessage(err))}</span>`;
  } finally {
    setAuthBusy(false);
  }
};

window.registerUser = async function () {
  const { email, password, nickname } = readAuthForm();
  const msg = document.getElementById("auth-message");
  msg.textContent = "";

  if (!email || !password) {
    msg.innerHTML = `<span class="msg-err">メールアドレスとパスワードを入力してください。</span>`;
    return;
  }

  setAuthBusy(true);
  pendingNickname = nickname;
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    try { await sendEmailVerification(cred.user); } catch (e) {}
  } catch (err) {
    msg.innerHTML = `<span class="msg-err">登録失敗：${escapeHtml(authErrorMessage(err))}</span>`;
  } finally {
    setAuthBusy(false);
  }
};

window.resetPassword = async function () {
  const email = document.getElementById("auth-email").value.trim();
  const msg = document.getElementById("auth-message");
  msg.textContent = "";
  if (!email) {
    msg.innerHTML = `<span class="msg-err">パスワード再設定にはメールアドレスを入力してください。</span>`;
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
    msg.innerHTML = `<span class="msg-ok">パスワード再設定メールを送信しました。</span>`;
  } catch (err) {
    msg.innerHTML = `<span class="msg-err">${escapeHtml(authErrorMessage(err))}</span>`;
  }
};

window.logoutUser = async function () {
  await signOut(auth);
};

window.togglePasswordVisibility = function (show) {
  document.getElementById("auth-password").type = show ? "text" : "password";
};

/* ====================== メニューのタブ ====================== */

window.switchTab = function (tabName) {
  const tabs = ["play", "gacha", "ranking", "manage"];
  tabs.forEach(t => {
    const btn = document.getElementById(`tab-${t}`);
    btn.classList.toggle("active-tab", t === tabName);
    btn.setAttribute("aria-selected", t === tabName ? "true" : "false");
    document.getElementById(`panel-${t}`).classList.toggle("hidden", t !== tabName);
  });
  if (tabName === "ranking") {
    loadRankingAndBattle();
  }
};

/* ====================== ゲーム（独立画面） ====================== */

function pickQuestions(count = 5) {
  const pool = wordsCache;
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, Math.min(count, shuffled.length)).map((w, idx) => {
    const isSpell = idx >= 3 || w.mode === "spell";
    const distractors = pool
      .filter(x => x.en !== w.en)
      .sort(() => Math.random() - 0.5)
      .slice(0, 3)
      .map(x => x.ja);
    const options = [...distractors, w.ja].sort(() => Math.random() - 0.5);
    return { ...w, isSpell, options };
  });
}

// game = { mode: "study" | "battle", questions, index, correct, locked, startTime, session }
let game = null;
let gameSessionId = 0;
let gameTimer = null;

function stopGameTimer() {
  if (gameTimer) {
    clearInterval(gameTimer);
    gameTimer = null;
  }
}

function setProgress(done, total) {
  document.getElementById("game-progress-bar").style.width = Math.round((done / total) * 100) + "%";
}

window.startGame = function (mode) {
  if (!currentUser || !userProfile) return;
  if (wordsCache.length === 0) {
    alert("単語がまだ登録されていません。「単語」タブから申請し、承認されると遊べるようになります。");
    return;
  }
  stopGameTimer();
  gameSessionId++;
  game = {
    mode,
    questions: pickQuestions(5),
    index: 0,
    correct: 0,
    missed: [], // 間違えた単語（結果画面で復習できるように記録する）
    locked: false,
    startTime: performance.now(),
    session: gameSessionId
  };

  document.getElementById("game-mode-badge").textContent = mode === "study" ? "単語学習" : "スコア対戦";
  const timerEl = document.getElementById("game-timer");
  timerEl.classList.toggle("hidden", mode !== "battle");
  timerEl.textContent = "0.0 秒";
  if (mode === "battle") {
    gameTimer = setInterval(() => {
      timerEl.textContent = ((performance.now() - game.startTime) / 1000).toFixed(1) + " 秒";
    }, 100);
  }

  quitArmed = false;
  const quitBtn = document.getElementById("btn-quit");
  if (quitBtn) quitBtn.textContent = "← やめる";
  showScreen("game");
  renderQuestion();
};

function leaveGame(tab) {
  stopGameTimer();
  gameSessionId++; // 予約済みの「次の問題へ」や保存後の処理を無効にする
  game = null;
  showScreen("menu");
  switchTab(tab || "play");
}

// 「やめる」は2段階方式（ネイティブの confirm() は環境によって表示されず効かないことがあるため）
// 1回押し：ボタンが「本当にやめる？」に変わる（3秒で元に戻る）／2回押し：実際にやめる
let quitArmed = false;
let quitArmTimer = null;
window.quitGame = function () {
  const inProgress = game && game.index < game.questions.length;
  if (inProgress && !quitArmed) {
    quitArmed = true;
    const btn = document.getElementById("btn-quit");
    if (btn) btn.textContent = "本当にやめる？（記録は保存されません）";
    clearTimeout(quitArmTimer);
    quitArmTimer = setTimeout(() => {
      quitArmed = false;
      const b = document.getElementById("btn-quit");
      if (b) b.textContent = "← やめる";
    }, 3000);
    return;
  }
  quitArmed = false;
  clearTimeout(quitArmTimer);
  leaveGame("play");
};

window.backToMenu = function (tab) {
  leaveGame(tab);
};

function renderQuestion() {
  if (!game) return;
  game.locked = false;
  const total = game.questions.length;
  if (game.index >= total) {
    finishGame();
    return;
  }
  const q = game.questions[game.index];
  document.getElementById("game-count").textContent = `${game.index + 1} / ${total}`;
  setProgress(game.index, total);

  let html = `
    <div class="muted">${q.isSpell ? "スペル入力" : "4択"}：${q.isSpell ? "意味に合う英単語を入力してください" : "正しい日本語訳を選んでください"}</div>
    <div class="question">${q.isSpell ? escapeHtml(q.ja) : escapeHtml(q.en)}</div>
  `;

  if (q.isSpell) {
    html += `
      <div class="inline-form" style="margin-top: 14px;">
        <input type="text" id="spell-answer-input" placeholder="英単語を入力" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" onkeydown="if(event.key==='Enter') submitSpell()" />
        <button class="primary" id="spell-submit-btn" onclick="submitSpell()">解答する</button>
      </div>
    `;
  } else {
    html += `<div class="choices">`;
    q.options.forEach((opt, optIdx) => {
      html += `<button onclick="submitChoice(${optIdx})"><span class="key" aria-hidden="true">${optIdx + 1}</span><span>${escapeHtml(opt)}</span></button>`;
    });
    html += `</div>`;
    html += `<div class="muted" style="margin-top: 8px;">キーボードの 1〜4 でも答えられます</div>`;
  }
  html += `<div id="game-feedback" class="feedback" role="status" aria-live="polite"></div>`;

  document.getElementById("game-body").innerHTML = html;
  if (q.isSpell) {
    document.getElementById("spell-answer-input")?.focus();
  }
}

// 解答処理。学習モードはフィードバックを見せ、対戦モードは即次の問題へ進む
function handleAnswer(isRight, correctText) {
  if (!game || game.locked) return;
  game.locked = true;
  if (isRight) {
    game.correct++;
  } else {
    const q = game.questions[game.index];
    game.missed.push({ en: q.en, ja: q.ja });
  }

  if (game.mode === "battle") {
    game.index++;
    renderQuestion();
    return;
  }

  const session = game.session;
  const fb = document.getElementById("game-feedback");
  const goNext = () => {
    if (!game || session !== game.session) return;
    game.index++;
    renderQuestion();
  };

  if (isRight) {
    fb.innerHTML = `<span class="msg-ok">⭕ 正解！</span>`;
    setTimeout(goNext, 700);
  } else {
    // 不正解のときは正解を読む時間が必要なので、自動では進めない
    const isLast = game.index >= game.questions.length - 1;
    fb.innerHTML = `
      <div class="msg-err">❌ 不正解… 正解は「${escapeHtml(correctText)}」</div>
      <button class="primary big" id="game-next-btn" style="margin-top: 10px; width: 100%;">${isLast ? "結果を見る" : "次の問題へ"}</button>
    `;
    const next = document.getElementById("game-next-btn");
    next.addEventListener("click", goNext);
    next.focus();
  }
}

window.submitChoice = function (optIdx) {
  if (!game || game.locked) return;
  const q = game.questions[game.index];
  const isRight = q.options[optIdx] === q.ja;
  if (game.mode === "study") {
    document.querySelectorAll("#game-body .choices button").forEach((btn, i) => {
      btn.disabled = true;
      if (q.options[i] === q.ja) btn.classList.add("correct");
      else if (i === optIdx) btn.classList.add("wrong");
    });
  }
  handleAnswer(isRight, q.ja);
};

// 4択は数字キー（1〜4）でも答えられる。スペル入力中の数字入力は邪魔しない
document.addEventListener("keydown", (e) => {
  if (currentScreen !== "game" || !game || game.locked || game.index >= game.questions.length) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const q = game.questions[game.index];
  if (q.isSpell) return;
  const n = Number(e.key);
  if (Number.isInteger(n) && n >= 1 && n <= q.options.length) {
    e.preventDefault();
    submitChoice(n - 1);
  }
});

window.submitSpell = function () {
  if (!game || game.locked) return;
  const q = game.questions[game.index];
  const input = document.getElementById("spell-answer-input");
  const val = (input?.value || "").trim().toLowerCase();
  if (!val) {
    input?.focus();
    return;
  }
  if (game.mode === "study") {
    input.disabled = true;
    document.getElementById("spell-submit-btn").disabled = true;
  }
  handleAnswer(val === q.en.toLowerCase(), q.en);
};

// 間違えた単語の復習リスト（学習・対戦の結果画面で共通）
function missedReviewHtml(g) {
  if (!g.missed || g.missed.length === 0) {
    return `<p class="msg-ok" style="margin-top: 14px;">全問正解！パーフェクトです 🎉</p>`;
  }
  return `
    <h3 class="sub">間違えた単語を復習（${g.missed.length}語）</h3>
    <ul class="review">
      ${g.missed.map(m => `<li><strong>${escapeHtml(m.en)}</strong><span class="muted">${escapeHtml(m.ja)}</span></li>`).join("")}
    </ul>`;
}

function finishGame() {
  stopGameTimer();
  setProgress(1, 1);
  document.getElementById("game-count").textContent = "完了";
  if (game.mode === "study") finishStudy();
  else finishBattle();
}

async function finishStudy() {
  const g = game;
  const total = g.questions.length;
  const earnedTicket = g.correct >= 3 ? 1 : 0;
  const gainedScore = g.correct * 50;
  const nextTickets = (userProfile.tickets ?? 0) + earnedTicket;
  const nextScore = (userProfile.score ?? 0) + gainedScore;
  const nextClears = (userProfile.clears ?? 0) + 1;

  userProfile.tickets = nextTickets;
  userProfile.score = nextScore;
  userProfile.clears = nextClears;
  renderProfileUI();

  document.getElementById("game-body").innerHTML = `
    <div class="result">
      <h2>学習完了！</h2>
      <div class="result-score">${g.correct}<small>/ ${total} 問正解</small></div>
      <div class="result-detail">獲得スコア：<strong>+${gainedScore} pt</strong></div>
      <div class="result-detail">${earnedTicket > 0 ? '<span class="msg-ok">ガチャチケットを 1枚 獲得しました！</span>' : '<span class="muted">3問以上正解でガチャチケットがもらえます。</span>'}</div>
      ${missedReviewHtml(g)}
      <div class="result-actions">
        <button class="primary big" onclick="startGame('study')">もう一度挑戦する</button>
        ${earnedTicket > 0 ? `<button class="big" onclick="backToMenu('gacha')">ガチャを引きに行く</button>` : ""}
        <button class="big" onclick="backToMenu('play')">メニューに戻る</button>
      </div>
      <div id="game-save-status" role="status" class="muted" style="margin-top: 10px;">保存中…</div>
    </div>
  `;

  try {
    await updateDoc(doc(db, "users", currentUser.uid), {
      tickets: nextTickets,
      score: nextScore,
      clears: nextClears
    });
    const status = document.getElementById("game-save-status");
    if (status && game === g) status.textContent = "保存しました";
  } catch (err) {
    const status = document.getElementById("game-save-status");
    if (status && game === g) status.innerHTML = `<span class="msg-err">結果の保存に失敗しました：${escapeHtml(err.message)}</span>`;
  }
}

async function finishBattle() {
  const g = game;
  const total = g.questions.length;
  const elapsedSec = Math.max(1, (performance.now() - g.startTime) / 1000);
  const accuracy = g.correct / total;
  const speedFactor = Math.max(0.4, 2.0 - elapsedSec / 25);
  const battleScore = Math.round(g.correct * 200 * accuracy * speedFactor);

  document.getElementById("game-body").innerHTML = `
    <div class="result">
      <h2>対戦スコア確定</h2>
      <div class="result-score">${battleScore}<small>pt</small></div>
      <div class="result-detail">正答数：${g.correct} / ${total}（正答率 ${Math.round(accuracy * 100)}%）／ タイム：${elapsedSec.toFixed(1)}秒</div>
      <div id="game-save-status" role="status" class="muted">保存中…</div>
      ${missedReviewHtml(g)}
      <div class="result-actions">
        <button class="primary big" onclick="startGame('battle')">もう一度対戦する</button>
        <button class="big" onclick="backToMenu('ranking')">ランキングを見る</button>
        <button class="big" onclick="backToMenu('play')">メニューに戻る</button>
      </div>
    </div>
  `;

  try {
    await addDoc(collection(db, "battleScores"), {
      uid: currentUser.uid,
      nickname: userProfile.nickname || "プレイヤー",
      score: battleScore,
      correct: g.correct,
      total,
      seconds: Number(elapsedSec.toFixed(1)),
      createdAt: serverTimestamp()
    });

    const nextTotalScore = (userProfile.score ?? 0) + battleScore;
    await updateDoc(doc(db, "users", currentUser.uid), { score: nextTotalScore });
    userProfile.score = nextTotalScore;
    renderProfileUI();

    const status = document.getElementById("game-save-status");
    if (status && game === g) status.innerHTML = `<span class="msg-ok">ランキングに保存しました</span>`;
  } catch (err) {
    const status = document.getElementById("game-save-status");
    if (status && game === g) status.innerHTML = `<span class="msg-err">保存に失敗しました：${escapeHtml(err.message)}</span>`;
  }
}

/* ====================== ガチャ ====================== */

window.pullGacha = async function () {
  if (!currentUser || !userProfile || (userProfile.tickets ?? 0) <= 0) return;
  const btn = document.getElementById("btn-pull-gacha");
  btn.disabled = true; // 連打による二重消費を防ぐ

  const pool = uiItemsCache;
  const picked = pool[Math.floor(Math.random() * pool.length)];

  const owned = new Set(userProfile.ownedItems || STARTER_ITEM_IDS);
  const isDuplicate = owned.has(picked.id);
  owned.add(picked.id);

  const nextTickets = (userProfile.tickets ?? 0) - 1;
  const bonusScore = isDuplicate ? 30 : 100;
  const nextScore = (userProfile.score ?? 0) + bonusScore;

  try {
    await updateDoc(doc(db, "users", currentUser.uid), {
      tickets: nextTickets,
      score: nextScore,
      ownedItems: Array.from(owned)
    });
  } catch (err) {
    document.getElementById("gacha-result").innerHTML =
      `<span class="msg-err">ガチャに失敗しました：${escapeHtml(err.message)}</span>`;
    renderProfileUI();
    return;
  }

  userProfile.tickets = nextTickets;
  userProfile.score = nextScore;
  userProfile.ownedItems = Array.from(owned);
  renderProfileUI();

  document.getElementById("gacha-result").innerHTML = `
    <div class="gacha-got">
      <span class="badge rarity-${escapeHtml(picked.rarity || "N")}">${escapeHtml(picked.rarity || "N")}</span>
      <h3>${escapeHtml(picked.name)}</h3>
      <div>${isDuplicate ? `すでに所持済みのため、ボーナス <strong>+${bonusScore} pt</strong> に変換されました！` : `<span class="msg-ok">新しいUIアイテムを獲得！（+${bonusScore} pt）</span>`}</div>
      ${isDuplicate ? "" : `<button class="primary" style="margin-top: 10px;" onclick="equipItem('${escapeHtml(picked.id)}')">今すぐ装備する</button>`}
    </div>
  `;
};

/* ====================== UIテーマ・称号の申請・承認 ====================== */

window.onUiReqTypeChange = function () {
  const isTitle = document.getElementById("ui-req-type").value === "title";
  document.getElementById("ui-req-title-row").classList.toggle("hidden", !isTitle);
  document.getElementById("ui-req-colors").classList.toggle("hidden", isTitle);
};

function readUiReqColors() {
  return {
    bg: document.getElementById("ui-color-bg").value,
    surface: document.getElementById("ui-color-surface").value,
    surfaceAlt: document.getElementById("ui-color-surface").value,
    text: document.getElementById("ui-color-text").value,
    muted: document.getElementById("ui-color-muted").value,
    accent: document.getElementById("ui-color-accent").value,
    accentText: "#ffffff",
    border: document.getElementById("ui-color-border").value
  };
}

function updateUiReqPreview() {
  const preview = document.getElementById("ui-req-preview");
  if (!preview) return;
  const c = readUiReqColors();
  preview.style.background = c.bg;
  preview.style.color = c.text;
  preview.style.borderColor = c.border;
  const card = preview.querySelector(".preview-card");
  if (card) { card.style.background = c.surface; card.style.borderColor = c.border; }
  const btn = preview.querySelector(".preview-btn");
  if (btn) { btn.style.background = c.accent; btn.style.color = c.accentText; }
  const sub = preview.querySelector(".preview-muted");
  if (sub) sub.style.color = c.muted;
}

window.submitUiItemRequest = async function () {
  const msg = document.getElementById("ui-req-msg");
  if (!currentUser) { msg.innerHTML = `<span class="msg-err">ログインが必要です。</span>`; return; }
  const type = document.getElementById("ui-req-type").value;
  const name = document.getElementById("ui-req-name").value.trim();
  const rarity = document.getElementById("ui-req-rarity").value;
  if (!name) { msg.innerHTML = `<span class="msg-err">名前を入力してください。</span>`; return; }

  const payload = { type, name, rarity, status: "pending",
    requestedBy: currentUser.uid, requestedByName: userProfile?.nickname || "プレイヤー",
    createdAt: serverTimestamp() };

  if (type === "title") {
    const title = document.getElementById("ui-req-title").value.trim();
    if (!title) { msg.innerHTML = `<span class="msg-err">称号の文字列を入力してください。</span>`; return; }
    if (uiItemsCache.some(i => i.type === "title" && i.title === title) ||
        uiItemRequests.some(r => r.type === "title" && r.title === title)) {
      msg.innerHTML = `<span class="msg-err">その称号はすでに存在するか、申請中です。</span>`; return;
    }
    payload.title = title;
  } else {
    if (uiItemsCache.some(i => i.type === "theme" && i.name === name) ||
        uiItemRequests.some(r => r.type === "theme" && r.name === name)) {
      msg.innerHTML = `<span class="msg-err">そのテーマ名はすでに存在するか、申請中です。</span>`; return;
    }
    payload.colors = readUiReqColors();
  }

  try {
    await addDoc(collection(db, "uiItemRequests"), payload);
    msg.innerHTML = `<span class="msg-ok">申請しました。管理者の承認後にガチャへ追加されます。</span>`;
    document.getElementById("ui-req-name").value = "";
    const t = document.getElementById("ui-req-title"); if (t) t.value = "";
    await loadMasterData();
  } catch (err) {
    msg.innerHTML = `<span class="msg-err">申請に失敗しました：${escapeHtml(err.message)}</span>`;
  }
};

function renderUiItemRequests() {
  const container = document.getElementById("ui-pending-list");
  if (!container) return;
  document.getElementById("ui-pending-count").textContent = uiItemRequests.length;
  if (!isAdminUser()) {
    container.innerHTML = `<li class="item-empty">承認・却下は管理者のみが行えます。</li>`;
    return;
  }
  if (uiItemRequests.length === 0) {
    container.innerHTML = `<li class="item-empty">承認待ちのUI申請はありません。</li>`;
    return;
  }
  container.innerHTML = uiItemRequests.map(r => {
    const swatches = r.type === "theme" && r.colors
      ? `<div class="swatches">${["bg","surface","text","accent","border"].map(k =>
          `<span title="${k}" style="background:${escapeHtml(r.colors[k] || "#fff")}"></span>`).join("")}</div>`
      : "";
    const detail = r.type === "title" ? `称号「${escapeHtml(r.title || "")}」` : "テーマ";
    return `
      <li class="item">
        <div class="item-main">
          <div><span class="badge rarity-${escapeHtml(r.rarity || "R")}">${escapeHtml(r.rarity || "R")}</span> <strong>${escapeHtml(r.name || "")}</strong> <span class="badge">${r.type === "title" ? "称号" : "テーマ"}</span></div>
          <div class="muted">${detail}／申請者：${escapeHtml(r.requestedByName || "不明")}</div>
          ${swatches}
        </div>
        <div class="item-actions">
          <button class="primary small" onclick="approveUiItemRequest('${r.id}')">承認</button>
          <button class="small" onclick="rejectUiItemRequest('${r.id}')">却下</button>
        </div>
      </li>`;
  }).join("");
}

window.approveUiItemRequest = async function (requestId) {
  if (!isAdminUser()) { alert("承認は管理者のみが行えます。"); return; }
  const reqItem = uiItemRequests.find(r => r.id === requestId);
  if (!reqItem) return;
  const itemId = (reqItem.type === "title" ? "title_" : "theme_") + requestId;
  const item = { name: reqItem.name, rarity: reqItem.rarity || "R", type: reqItem.type };
  if (reqItem.type === "title") item.title = reqItem.title;
  else { item.theme = itemId; item.colors = reqItem.colors || null; }
  try {
    await setDoc(doc(db, "uiItems", itemId), item);
    await deleteDoc(doc(db, "uiItemRequests", requestId));
    await loadMasterData();
  } catch (err) {
    alert("承認に失敗しました：" + err.message);
  }
};

window.rejectUiItemRequest = async function (requestId) {
  if (!isAdminUser()) { alert("却下は管理者のみが行えます。"); return; }
  try {
    await deleteDoc(doc(db, "uiItemRequests", requestId));
    await loadMasterData();
  } catch (err) {
    alert("却下に失敗しました：" + err.message);
  }
};

// 色ピッカーのプレビュー連動
document.querySelectorAll(".ui-color-input").forEach(el => el.addEventListener("input", updateUiReqPreview));
updateUiReqPreview();

/* ====================== ランキング ====================== */

window.loadRankingAndBattle = async function () {
  const refreshBtn = document.getElementById("btn-refresh-ranking");
  if (refreshBtn) { refreshBtn.disabled = true; refreshBtn.textContent = "更新中…"; }
  try {
    const usersSnap = await getDocs(collection(db, "users"));
    const usersList = usersSnap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

    const medals = ["🥇", "🥈", "🥉"];
    document.getElementById("ranking-body").innerHTML = usersList.length === 0
      ? `<tr><td colspan="5" class="empty">まだプレイヤーがいません</td></tr>`
      : usersList
          .map((u, i) => `
            <tr class="${u.id === currentUser?.uid ? "me" : ""}">
              <td><strong>${medals[i] || "#" + (i + 1)}</strong></td>
              <td>${escapeHtml(u.nickname || "プレイヤー")}${u.id === currentUser?.uid ? " （あなた）" : ""}</td>
              <td><span class="badge">${escapeHtml(u.equippedTitle || "見習い単語ハンター")}</span></td>
              <td><strong>${u.score ?? 0} pt</strong></td>
              <td>${u.clears ?? 0} 回</td>
            </tr>
          `)
          .join("");

    const battleSnap = await getDocs(query(collection(db, "battleScores"), orderBy("score", "desc"), limit(100)));
    // 対戦TOP15は同じ人を最高スコアの1件だけにする（スコア降順なので最初に出たものがその人の最高）
    const seenUids = new Set();
    const topBattles = [];
    for (const docSnap of battleSnap.docs) {
      const b = docSnap.data();
      const key = b.uid || b.nickname || docSnap.id;
      if (seenUids.has(key)) continue;
      seenUids.add(key);
      topBattles.push(b);
      if (topBattles.length >= 15) break;
    }
    document.getElementById("battle-history-body").innerHTML = topBattles.length === 0
      ? `<tr><td colspan="4" class="empty">まだ対戦記録がありません</td></tr>`
      : topBattles
          .map(b => {
            return `
              <tr class="${b.uid === currentUser?.uid ? "me" : ""}">
                <td>${escapeHtml(b.nickname || "プレイヤー")}</td>
                <td><strong>${b.score ?? 0} pt</strong></td>
                <td>${b.correct ?? 0} / ${b.total ?? 5}</td>
                <td>${b.seconds ?? "-"} 秒</td>
              </tr>
            `;
          })
          .join("");
  } catch (err) {
    document.getElementById("ranking-body").innerHTML =
      `<tr><td colspan="5" class="msg-err">読み込みに失敗しました：${escapeHtml(err.message)}</td></tr>`;
  } finally {
    if (refreshBtn) { refreshBtn.disabled = false; refreshBtn.textContent = "更新"; }
  }
};

/* ====================== 単語の申請・承認 ====================== */

function renderPendingList() {
  const container = document.getElementById("pending-list");
  if (!container) return;
  document.getElementById("pending-count").textContent = pendingRequests.length;
  if (!isAdminUser()) {
    container.innerHTML = `<li class="item-empty">承認・却下は管理者のみが行えます。</li>`;
    return;
  }
  if (pendingRequests.length === 0) {
    container.innerHTML = `<li class="item-empty">承認待ちの申請はありません。</li>`;
    return;
  }
  container.innerHTML = pendingRequests
    .map(r => `
      <li class="item">
        <div class="item-main">
          <div><strong>${escapeHtml(r.en)}</strong>：${escapeHtml(r.ja)} <span class="badge">${r.mode === "spell" ? "スペル" : "選択"}</span></div>
          <div class="muted">申請者：${escapeHtml(r.requestedByName || "不明")}</div>
        </div>
        <div class="item-actions">
          <button class="primary small" onclick="approveWordRequest('${r.id}')">承認</button>
          <button class="small" onclick="rejectWordRequest('${r.id}')">却下</button>
        </div>
      </li>
    `)
    .join("");
}

window.addNewWord = async function () {
  const enInput = document.getElementById("new-word-en");
  const jaInput = document.getElementById("new-word-ja");
  const en = enInput.value.trim();
  const ja = jaInput.value.trim();
  const mode = document.getElementById("new-word-mode").value;
  const msg = document.getElementById("add-word-msg");

  if (!en || !ja) {
    msg.innerHTML = `<span class="msg-err">英単語と日本語訳の両方を入力してください。</span>`;
    return;
  }
  const key = en.toLowerCase();
  if (wordsCache.some(w => (w.en || "").toLowerCase() === key)) {
    msg.innerHTML = `<span class="msg-err">「${escapeHtml(en)}」はすでに登録されています。</span>`;
    return;
  }
  if (pendingRequests.some(r => (r.en || "").toLowerCase() === key)) {
    msg.innerHTML = `<span class="msg-err">「${escapeHtml(en)}」はすでに申請中です。</span>`;
    return;
  }

  try {
    await addDoc(collection(db, "wordRequests"), {
      en, ja, mode,
      status: "pending",
      requestedBy: currentUser?.uid || null,
      requestedByName: userProfile?.nickname || "",
      createdAt: serverTimestamp()
    });
    enInput.value = "";
    jaInput.value = "";
    await loadMasterData();
    msg.innerHTML = `<span class="msg-ok">「${escapeHtml(en)}」の追加を申請しました。承認されると出題されるようになります。</span>`;
    enInput.focus();
  } catch (err) {
    msg.innerHTML = `<span class="msg-err">申請失敗：${escapeHtml(err.message)}</span>`;
  }
};

window.approveWordRequest = async function (id) {
  if (!isAdminUser()) { alert("承認は管理者のみが行えます。"); return; }
  const req = pendingRequests.find(r => r.id === id);
  if (!req) return;
  try {
    await addDoc(collection(db, "words"), { en: req.en, ja: req.ja, mode: req.mode });
    await deleteDoc(doc(db, "wordRequests", id));
    await loadMasterData();
  } catch (err) {
    alert("承認に失敗しました：" + err.message);
  }
};

window.rejectWordRequest = async function (id) {
  if (!isAdminUser()) { alert("却下は管理者のみが行えます。"); return; }
  try {
    await deleteDoc(doc(db, "wordRequests", id));
    await loadMasterData();
  } catch (err) {
    alert("却下に失敗しました：" + err.message);
  }
};

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ====================== 認証状態の監視 ====================== */

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  if (user) {
    try {
      await ensureUserProfile(user, pendingNickname);
      pendingNickname = "";
      await loadMasterData();
      await loadRankingAndBattle();
    } catch (err) {
      document.getElementById("auth-message").innerHTML =
        `<span class="msg-err">データの読み込みに失敗しました：${escapeHtml(err.message)}</span>`;
      return;
    }
    // ログイン画面からならメニューへ。タイトル画面なら「続きから」ボタンに変わるだけ
    if (currentScreen === "login") {
      switchTab("play");
      showScreen("menu");
    }
  } else {
    userProfile = null;
    game = null;
    stopGameTimer();
    gameSessionId++;
    resetThemeToDefault(); // 申請テーマの色（インラインのCSS変数）も一緒に戻す
    document.getElementById("auth-password").value = "";
    document.getElementById("auth-show-password").checked = false;
    togglePasswordVisibility(false);
    document.getElementById("gacha-result").innerHTML = "";
    updateTitleButton();
    if (currentScreen !== "login") showScreen("title");
  }
});
