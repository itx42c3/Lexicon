import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendPasswordResetEmail,
  sendEmailVerification,
  updatePassword,
  updateEmail,
  verifyBeforeUpdateEmail,
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  increment,
  arrayUnion,
  runTransaction,
  writeBatch,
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
let gachaEventsCache = []; // 期間限定ガチャ設定（Firestore gachaEvents）
let systemFoldersCache = []; // システム英単語のフォルダ（Firestore systemFolders）
let systemWordsCache = []; // システム英単語（Firestore systemWords、folderIdでフォルダに属する）
let bulkBusy = false; // 全承認／全却下の二重実行防止
let masterState = "loading"; // 単語・アイテムの読み込み状況："loading" | "ready" | "error"
let gachaBusy = false; // ガチャの二重実行防止
let lastGachaResults = []; // 装備後に結果カードを描き直すために保持する
let lastGachaBonus = 0;
const requestsInFlight = new Set(); // 承認・却下の二重押し防止

// 単語申請の承認・却下ができる管理者（Firebase Authのメールアドレスで判定）
const ADMIN_EMAIL = "mei.kome.yh.1230@gmail.com";
function isAdminUser() {
  return !!currentUser && (currentUser.email || "").toLowerCase() === ADMIN_EMAIL;
}

/* ====================== 画面遷移 ====================== */

const SCREENS = ["title", "login", "menu", "gacha", "game", "account"];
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

/* ---------- 名前の背景帯（テーマ連動）／称号の背景帯（レア度連動） ---------- */
// ランキングの他ユーザーは users ドキュメントの equippedTheme から帯色を決める。
// 組み込みテーマは下表、カスタムテーマ（申請→承認）は uiItems の colors を使う。
const THEME_BAND_COLORS = {
  default: { bg: "#eef1fb", text: "#1e293b", accent: "#4f46e5" },
  washi: { bg: "#efe7d6", text: "#2c241b", accent: "#b45309" },
  chalkboard: { bg: "#284936", text: "#f8fafc", accent: "#facc15" },
  cyber: { bg: "#1e293b", text: "#e2e8f0", accent: "#06b6d4" },
  aurora: { bg: "#123524", text: "#f0fdf4", accent: "#34d399" },
  galaxy: { bg: "#1e1b4b", text: "#ede9fe", accent: "#a78bfa" },
  "royale-gold": { bg: "#fde68a", text: "#451a03", accent: "#b45309" }
};
function themeBandColors(themeName) {
  if (THEME_BAND_COLORS[themeName]) return THEME_BAND_COLORS[themeName];
  const item = uiItemsCache.find(i => i.type === "theme" && i.theme === themeName);
  if (item?.colors) {
    return { bg: item.colors.accent || "#eef1fb", text: item.colors.accentText || "#ffffff", accent: item.colors.accent || "#999999" };
  }
  return THEME_BAND_COLORS.default;
}
function nameBandHtml(name, themeName) {
  const b = themeBandColors(themeName || "default");
  return `<span class="name-band" style="background:${escapeHtml(b.bg)};color:${escapeHtml(b.text)};border-color:${escapeHtml(b.accent)}">${escapeHtml(name)}</span>`;
}
/* ---------- 称号レア度（5段階：N／R／SR／SSR／UR） ---------- */
// テーマのレア度は従来どおり N／R／SR の3段階。称号だけ SSR／UR を使う。
// Firestore 由来のカスタム称号など、未知のレア度が来ても表示が壊れないよう N にフォールバックする。
const TITLE_RARITIES = ["N", "R", "SR", "SSR", "UR"];
function titleRarityOf(item) {
  return TITLE_RARITIES.includes(item?.rarity) ? item.rarity : "N";
}
// ガチャ排出の重み（称号のみレア度で調整し、上位ほど出にくくする。テーマは一律）
const TITLE_DRAW_WEIGHTS = { N: 20, R: 14, SR: 8, SSR: 3, UR: 1 };
function drawWeightOf(item) {
  if (item.type !== "title") return 20;
  return TITLE_DRAW_WEIGHTS[titleRarityOf(item)] ?? 20;
}

function titleBandHtml(titleText) {
  const item = uiItemsCache.find(i => i.type === "title" && i.title === titleText);
  const rarity = titleRarityOf(item);
  return `<span class="badge title-band rarity-${escapeHtml(rarity)}">${escapeHtml(titleText)}</span>`;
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
  if (themeItem || ["default", "washi", "chalkboard", "cyber", "aurora", "galaxy", "royale-gold"].includes(equippedTheme)) {
    cacheTheme(equippedTheme, themeItem?.colors);
  }
  const badgeEl = document.getElementById("badge-title");
  badgeEl.textContent = equippedTitle;
  const equippedTitleItem = uiItemsCache.find(i => i.type === "title" && i.title === equippedTitle);
  badgeEl.className = "badge title-band rarity-" + titleRarityOf(equippedTitleItem);
}

function renderProfileUI() {
  if (!userProfile) return;
  // 「管理」タブは管理者アカウントのときだけ表示する（非管理者には一切見せない）
  const adminTabBtn = document.getElementById("tab-admin");
  if (adminTabBtn) adminTabBtn.classList.toggle("hidden", !isAdminUser());
  applyEquippedUI(userProfile);
  const tickets = userProfile.tickets ?? 0;
  document.getElementById("disp-name").textContent = userProfile.nickname || "プレイヤー";
  document.getElementById("disp-email").textContent = currentUser?.email || "";
  document.getElementById("stat-tickets").textContent = tickets;
  document.getElementById("stat-score").textContent = userProfile.score ?? 0;
  document.getElementById("stat-clears").textContent = userProfile.clears ?? 0;
  document.getElementById("stat-items").textContent = (userProfile.ownedItems || STARTER_ITEM_IDS).length;
  const nameEl = document.getElementById("disp-name");
  const band = themeBandColors(userProfile.equippedTheme || "default");
  nameEl.classList.add("name-band");
  nameEl.style.background = band.bg;
  nameEl.style.color = band.text;
  nameEl.style.borderColor = band.accent;
  renderGachaPanel();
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
      battles: 0,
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

  // 期間限定ガチャ設定（コレクション未作成／ルール未反映でも本体は止めない）
  try {
    const evSnap = await getDocs(collection(db, "gachaEvents"));
    gachaEventsCache = evSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (e) {
    gachaEventsCache = [];
  }

  // システム英単語（コレクション未作成／ルール未反映でも本体は止めない）
  try {
    const sfSnap = await getDocs(collection(db, "systemFolders"));
    systemFoldersCache = sfSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    const swSnap = await getDocs(collection(db, "systemWords"));
    systemWordsCache = swSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (e) {
    systemFoldersCache = [];
    systemWordsCache = [];
  }

  renderWordsList();
  renderSystemFolders();
  renderSystemAdmin();
  renderPendingList();
  renderUiItemRequests();
  renderGachaEventList();
  masterState = "ready";
  // マスターデータが揃ったので、装備テーマ・限定ガチャ・所持一覧をまとめて描き直す
  renderProfileUI();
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

  const previous = {
    equippedTheme: userProfile.equippedTheme || "default",
    equippedTitle: userProfile.equippedTitle || "見習い単語ハンター"
  };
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
  renderGachaResults();
  try {
    await updateDoc(doc(db, "users", currentUser.uid), updates);
  } catch (err) {
    if (userProfile) Object.assign(userProfile, previous);
    renderProfileUI();
    renderGachaResults();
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
    case "auth/requires-recent-login":
      return "再認証が必要です。一度ログアウトして再ログインしてからお試しください";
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
  // 「管理」パネルは管理者のみ。ボタンを隠すだけでなく、遷移自体も弾く
  if (tabName === "admin" && !isAdminUser()) tabName = "play";
  const tabs = ["play", "ranking", "manage", "admin"];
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

/* ====================== ガチャ画面（独立画面） ====================== */

// 現在開催中の期間限定ガチャ（期間内）を返す。なければ null
// ※ enabled は旧形式データとの互換のためだけに残している（enabled: false の旧イベントは
//   引き続き無効扱い）。新規設定では保存せず、実施期間のみで判定する。
function activeGachaEvent(now = new Date()) {
  return gachaEventsCache.find(ev =>
    ev.enabled !== false && ev.startAt && ev.endAt &&
    new Date(ev.startAt) <= now && now <= new Date(ev.endAt)
  ) || null;
}

// イベントに設定された特別テーマ（1ガチャにつき1つ）を返す。
// specialThemeId が無い旧形式データや、対象アイテムが見つからない場合は null
function specialThemeForEvent(ev) {
  if (!ev?.specialThemeId) return null;
  return uiItemsCache.find(i => i.id === ev.specialThemeId && i.limitedOnly) || null;
}

window.openGacha = function () {
  if (!currentUser || !userProfile) return;
  stopGameTimer();
  gameSessionId++;
  game = null;
  lastGachaResults = [];
  document.getElementById("gacha-result").innerHTML = "";
  renderGachaPanel(); // 開くたびに開催期間を判定し直す
  showScreen("gacha");
};

function renderGachaPanel() {
  const box = document.getElementById("limited-gacha-box");
  if (!box || !userProfile) return;
  const ev = activeGachaEvent();
  box.classList.toggle("hidden", !ev);
  document.getElementById("limited-badge").classList.toggle("hidden", !ev);
  if (ev) {
    document.getElementById("limited-gacha-name").textContent = ev.name || "期間限定ガチャ";
    document.getElementById("limited-gacha-period").textContent =
      `${new Date(ev.startAt).toLocaleString()} 〜 ${new Date(ev.endAt).toLocaleString()}`;
    const sp = specialThemeForEvent(ev);
    document.getElementById("limited-gacha-special").textContent = sp ? `特別テーマ（1%で排出）：${sp.name}` : "";
  }

  const tickets = userProfile.tickets ?? 0;
  const ready = masterState === "ready";
  [["btn-pull-gacha", 1], ["btn-pull-gacha10", 10], ["btn-pull-limited", 1], ["btn-pull-limited10", 10]]
    .forEach(([id, cost]) => { document.getElementById(id).disabled = !ready || gachaBusy || tickets < cost; });

  document.getElementById("gacha-tickets").textContent = tickets;
  let hint = tickets >= 10 ? "10連ガチャが引けます。"
    : tickets > 0 ? `10連まであと ${10 - tickets} 枚です。`
    : "チケットがありません。単語学習で3問以上正解すると1枚もらえます。";
  if (!ready) hint = masterState === "error" ? "データを読み込めませんでした。ページを再読み込みしてください。" : "読み込み中…";
  document.getElementById("gacha-hint").textContent = hint;
  document.getElementById("gacha-entry-hint").textContent = `チケットで画面テーマや称号を集めます。所持チケット：${tickets}枚`;
  document.getElementById("btn-earn-ticket").classList.toggle("hidden", tickets > 0);

  const pool = uiItemsCache.filter(i => !i.limitedOnly && !i.rewardOnly);
  const owned = new Set(userProfile.ownedItems || STARTER_ITEM_IDS);
  document.getElementById("gacha-collection").textContent =
    ready ? `通常ガチャの収集状況：${pool.filter(i => owned.has(i.id)).length} / ${pool.length}` : "";

  const total = pool.reduce((sum, i) => sum + drawWeightOf(i), 0);
  document.getElementById("gacha-odds").innerHTML = !ready ? "" : `
    <ul class="item-list">${[...pool].sort((a, b) => drawWeightOf(b) - drawWeightOf(a)).map(i => `
      <li class="item">
        <div class="item-main"><span class="badge rarity-${escapeHtml(i.rarity || "N")}">${escapeHtml(i.rarity || "N")}</span> ${escapeHtml(i.name)}${owned.has(i.id) ? ' <span class="muted">所持済み</span>' : ""}</div>
        <span>${(drawWeightOf(i) / total * 100).toFixed(1)}%</span>
      </li>`).join("")}</ul>`;
}

/* ====================== ゲーム（独立画面） ====================== */

// 偏りのないシャッフル（Fisher–Yates）
function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickQuestions(count = 5, sourcePool = null) {
  const pool = (sourcePool || wordsCache).filter(w => w.en && w.ja);
  return shuffle(pool).slice(0, count).map((w, idx) => {
    const isSpell = w.mode === "spell" || (w.mode !== "choice" && idx >= Math.max(0, count - 2));
    // 同じ訳の選択肢が並ばないように、訳の重複を除いてから選ぶ。
    // フォルダ内の訳が3つ未満しかない場合は全体の単語から選択肢を補う
    let others = [...new Set(pool.map(x => x.ja))].filter(ja => ja !== w.ja);
    if (others.length < 3) {
      const extra = [...new Set(wordsCache.map(x => x.ja))].filter(ja => ja !== w.ja && !others.includes(ja));
      others = [...others, ...shuffle(extra).slice(0, 3 - others.length)];
    }
    const options = shuffle([...shuffle(others).slice(0, 3), w.ja]);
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
  if (masterState !== "ready") {
    alert(masterState === "error" ? "データを読み込めませんでした。ページを再読み込みしてください。" : "読み込み中です。少し待ってからもう一度お試しください。");
    return;
  }
  if (!wordsCache.some(w => w.en && w.ja)) {
    alert("単語がまだ登録されていません。「追加」タブから申請し、承認されると遊べるようになります。");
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

/* ====================== システム英単語 ====================== */

function systemWordsInFolder(folderId) {
  return systemWordsCache.filter(w => w.folderId === folderId && w.en && w.ja);
}

// プレイ画面のフォルダ選択肢を描き直す（単語が1つ以上あるフォルダだけ選べる）
function renderSystemFolders() {
  const sel = document.getElementById("sys-folder-select");
  if (!sel) return;
  const prev = sel.value;
  const playable = systemFoldersCache
    .map(f => ({ ...f, count: systemWordsInFolder(f.id).length }))
    .filter(f => f.count > 0);
  sel.innerHTML = playable.length
    ? playable.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name || "無題フォルダ")}（${f.count}語）</option>`).join("")
    : `<option value="">遊べるフォルダがまだありません</option>`;
  if (playable.some(f => f.id === prev)) sel.value = prev;
  const startBtn = document.getElementById("btn-start-system");
  if (startBtn) startBtn.disabled = playable.length === 0;
}

let lastSystemPlay = null; // { folderId, count } 「もう一度」用

window.startSystemGame = function (folderIdArg, countArg) {
  if (!currentUser || !userProfile) return;
  if (masterState !== "ready") {
    alert(masterState === "error" ? "データを読み込めませんでした。ページを再読み込みしてください。" : "読み込み中です。少し待ってからもう一度お試しください。");
    return;
  }
  const folderId = folderIdArg || document.getElementById("sys-folder-select")?.value;
  const folder = systemFoldersCache.find(f => f.id === folderId);
  const pool = folder ? systemWordsInFolder(folderId) : [];
  if (!folder || pool.length === 0) {
    alert("単語が入っているフォルダを選んでください。フォルダと単語は管理者が追加します。");
    return;
  }
  const rawCount = countArg ?? document.getElementById("sys-count-select")?.value ?? "5";
  const wanted = Number(rawCount);
  const count = wanted === 0 ? pool.length : Math.min(Math.max(1, wanted || 5), pool.length);
  lastSystemPlay = { folderId, count: rawCount };
  stopGameTimer();
  gameSessionId++;
  game = {
    mode: "system",
    folderId,
    folderName: folder.name || "無題フォルダ",
    questions: pickQuestions(count, pool),
    index: 0,
    correct: 0,
    missed: [],
    locked: false,
    startTime: performance.now(),
    session: gameSessionId
  };
  document.getElementById("game-mode-badge").textContent = `システム英単語：${game.folderName}`;
  document.getElementById("game-timer").classList.add("hidden");
  quitArmed = false;
  const quitBtn = document.getElementById("btn-quit");
  if (quitBtn) quitBtn.textContent = "← やめる";
  showScreen("game");
  renderQuestion();
};

window.replaySystemGame = function () {
  if (lastSystemPlay) startSystemGame(lastSystemPlay.folderId, lastSystemPlay.count);
  else backToMenu("play");
};

async function finishSystem() {
  const g = game;
  const total = g.questions.length;
  const gainedScore = g.correct * 50;
  const earnedTicket = g.correct >= Math.ceil(total * 0.6) ? 1 : 0;
  userProfile.tickets = (userProfile.tickets ?? 0) + earnedTicket;
  userProfile.score = (userProfile.score ?? 0) + gainedScore;
  userProfile.clears = (userProfile.clears ?? 0) + 1;
  renderProfileUI();

  document.getElementById("game-body").innerHTML = `
    <div class="result">
      <h2>システム英単語 完了！</h2>
      <div class="result-detail">フォルダ：<strong>${escapeHtml(g.folderName || "")}</strong></div>
      <div class="result-score">${g.correct}<small>/ ${total} 問正解</small></div>
      <div class="result-detail">獲得スコア：<strong>+${gainedScore} pt</strong></div>
      <div class="result-detail">${earnedTicket > 0 ? '<span class="msg-ok">ガチャチケットを 1枚 獲得しました！</span>' : '<span class="muted">正答率60%以上でガチャチケットがもらえます。</span>'}</div>
      ${missedReviewHtml(g)}
      <div class="result-actions">
        <button class="primary big" onclick="replaySystemGame()">同じフォルダでもう一度</button>
        <button class="big" onclick="backToMenu('play')">メニューに戻る</button>
      </div>
      <div id="game-save-status" role="status" class="muted" style="margin-top: 10px;">保存中…</div>
    </div>
  `;

  try {
    await updateDoc(doc(db, "users", currentUser.uid), {
      tickets: increment(earnedTicket),
      score: increment(gainedScore),
      clears: increment(1)
    });
    const status = document.getElementById("game-save-status");
    if (status && game === g) status.textContent = "保存しました";
    const granted = await grantMilestoneRewards();
    if (granted.length) showRewardToast(granted);
  } catch (err) {
    const status = document.getElementById("game-save-status");
    if (status && game === g) status.innerHTML = `<span class="msg-err">結果の保存に失敗しました：${escapeHtml(err.message)}</span>`;
  }
}

/* ---------- システム英単語の管理（管理者のみ） ---------- */

function renderSystemAdmin() {
  const folderSel = document.getElementById("sys-admin-folder");
  const listEl = document.getElementById("sys-folder-list");
  if (!folderSel || !listEl) return;
  const prev = folderSel.value;
  folderSel.innerHTML = systemFoldersCache.length
    ? systemFoldersCache.map(f => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name || "無題フォルダ")}（${systemWordsInFolder(f.id).length}語）</option>`).join("")
    : `<option value="">フォルダがまだありません</option>`;
  if (systemFoldersCache.some(f => f.id === prev)) folderSel.value = prev;
  listEl.innerHTML = systemFoldersCache.length ? systemFoldersCache.map(f => {
    const words = systemWordsInFolder(f.id);
    return `<li>
      <div><strong>${escapeHtml(f.name || "無題フォルダ")}</strong> <span class="muted">${words.length}語</span></div>
      ${words.length ? `<div class="muted">${words.map(w => `${escapeHtml(w.en)}（${escapeHtml(w.ja)}） <button class="small" onclick="deleteSystemWord('${w.id}')">削除</button>`).join(" / ")}</div>` : `<div class="muted">単語はまだありません</div>`}
      <div style="margin-top:6px;"><button class="small" onclick="deleteSystemFolder('${f.id}')">フォルダを削除（中の単語も削除）</button></div>
    </li>`;
  }).join("") : `<li class="muted">フォルダはまだありません。下のフォームから作ってください。</li>`;
}

window.createSystemFolder = async function () {
  const msg = document.getElementById("sys-admin-msg");
  if (!isAdminUser()) { if (msg) msg.innerHTML = `<span class="msg-err">フォルダの作成は管理者のみが行えます。</span>`; return; }
  const nameEl = document.getElementById("sys-folder-name");
  const name = nameEl.value.trim();
  if (!name) { if (msg) msg.innerHTML = `<span class="msg-err">フォルダ名を入力してください。</span>`; return; }
  if (systemFoldersCache.some(f => f.name === name)) { if (msg) msg.innerHTML = `<span class="msg-err">同じ名前のフォルダがすでにあります。</span>`; return; }
  try {
    await addDoc(collection(db, "systemFolders"), { name, createdBy: currentUser.uid, createdAt: serverTimestamp() });
    nameEl.value = "";
    if (msg) msg.innerHTML = `<span class="msg-ok">フォルダ「${escapeHtml(name)}」を作りました。</span>`;
    await loadMasterData();
  } catch (err) {
    if (msg) msg.innerHTML = `<span class="msg-err">作成に失敗しました：${escapeHtml(err.message)}（firestore.rules の反映が必要な場合があります）</span>`;
  }
};

window.addSystemWord = async function () {
  const msg = document.getElementById("sys-admin-msg");
  if (!isAdminUser()) { if (msg) msg.innerHTML = `<span class="msg-err">単語の追加は管理者のみが行えます。</span>`; return; }
  const folderId = document.getElementById("sys-admin-folder")?.value;
  const enEl = document.getElementById("sys-word-en");
  const jaEl = document.getElementById("sys-word-ja");
  const modeEl = document.getElementById("sys-word-mode");
  const en = enEl.value.trim();
  const ja = jaEl.value.trim();
  if (!folderId) { if (msg) msg.innerHTML = `<span class="msg-err">先にフォルダを作ってください。</span>`; return; }
  if (!en || !ja) { if (msg) msg.innerHTML = `<span class="msg-err">英単語と日本語訳の両方を入力してください。</span>`; return; }
  if (systemWordsInFolder(folderId).some(w => (w.en || "").toLowerCase() === en.toLowerCase())) {
    if (msg) msg.innerHTML = `<span class="msg-err">そのフォルダにはすでに同じ単語があります。</span>`;
    return;
  }
  try {
    await addDoc(collection(db, "systemWords"), { folderId, en, ja, mode: modeEl?.value || "choice", createdBy: currentUser.uid, createdAt: serverTimestamp() });
    enEl.value = ""; jaEl.value = "";
    if (msg) msg.innerHTML = `<span class="msg-ok">「${escapeHtml(en)}」を追加しました。</span>`;
    await loadMasterData();
  } catch (err) {
    if (msg) msg.innerHTML = `<span class="msg-err">追加に失敗しました：${escapeHtml(err.message)}（firestore.rules の反映が必要な場合があります）</span>`;
  }
};

window.deleteSystemWord = async function (wordId) {
  if (!isAdminUser()) { alert("削除は管理者のみが行えます。"); return; }
  try { await deleteDoc(doc(db, "systemWords", wordId)); await loadMasterData(); }
  catch (err) { alert("削除に失敗しました：" + err.message); }
};

window.deleteSystemFolder = async function (folderId) {
  if (!isAdminUser()) { alert("削除は管理者のみが行えます。"); return; }
  try {
    const batch = writeBatch(db);
    systemWordsInFolder(folderId).forEach(w => batch.delete(doc(db, "systemWords", w.id)));
    batch.delete(doc(db, "systemFolders", folderId));
    await batch.commit();
    await loadMasterData();
  } catch (err) { alert("削除に失敗しました：" + err.message); }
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
  game.shownAt = performance.now();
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
    const firstLetter = (q.en || "").charAt(0);
    html += `
      <div class="spell-hint">ヒント：答えの1文字目は <span class="spell-first">${escapeHtml(firstLetter)}</span> です（解答は全文を入力してください）</div>
      <div class="inline-form" style="margin-top: 14px;">
        <span class="spell-first" aria-hidden="true">${escapeHtml(firstLetter)}</span>
        <input type="text" id="spell-answer-input" placeholder="英単語を入力" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" onkeydown="if(event.key==='Enter' && !event.isComposing && !event.repeat) { event.preventDefault(); submitSpell(); }" />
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
  // 対戦は即座に次へ進むので、連打が次の問題の解答にならないようにする
  if (game.mode === "battle" && performance.now() - game.shownAt < 200) return;
  const q = game.questions[game.index];
  const isRight = q.options[optIdx] === q.ja;
  if (game.mode !== "battle") {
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
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  const q = game.questions[game.index];
  if (q.isSpell) return;
  const n = Number(e.key);
  if (Number.isInteger(n) && n >= 1 && n <= q.options.length) {
    e.preventDefault();
    submitChoice(n - 1);
  }
});

// 全角英字・余分な空白・アポストロフィの違いは不正解にしない
function normalizeAnswer(text) {
  return String(text ?? "").normalize("NFKC").replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
}

window.submitSpell = function () {
  if (!game || game.locked) return;
  const q = game.questions[game.index];
  const input = document.getElementById("spell-answer-input");
  const val = normalizeAnswer(input?.value);
  if (!val) {
    input?.focus();
    return;
  }
  if (game.mode !== "battle") {
    input.disabled = true;
    document.getElementById("spell-submit-btn").disabled = true;
  }
  handleAnswer(val === normalizeAnswer(q.en), q.en);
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
  document.getElementById("btn-quit").textContent = "← メニュー";
  if (game.mode === "study") finishStudy();
  else if (game.mode === "system") finishSystem();
  else finishBattle();
}

async function finishStudy() {
  const g = game;
  const total = g.questions.length;
  const earnedTicket = g.correct >= 3 ? 1 : 0;
  const gainedScore = g.correct * 50;
  userProfile.tickets = (userProfile.tickets ?? 0) + earnedTicket;
  userProfile.score = (userProfile.score ?? 0) + gainedScore;
  userProfile.clears = (userProfile.clears ?? 0) + 1;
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
        ${userProfile.tickets > 0 ? `<button class="big" onclick="openGacha()">ガチャを引きに行く（${userProfile.tickets}枚）</button>` : ""}
        <button class="big" onclick="backToMenu('play')">メニューに戻る</button>
      </div>
      <div id="game-save-status" role="status" class="muted" style="margin-top: 10px;">保存中…</div>
    </div>
  `;

  try {
    await updateDoc(doc(db, "users", currentUser.uid), {
      tickets: increment(earnedTicket),
      score: increment(gainedScore),
      clears: increment(1)
    });
    const status = document.getElementById("game-save-status");
    if (status && game === g) status.textContent = "保存しました";
    const granted = await grantMilestoneRewards();
    if (granted.length) showRewardToast(granted);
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

    await updateDoc(doc(db, "users", currentUser.uid), { score: increment(battleScore), battles: increment(1) });
    userProfile.score = (userProfile.score ?? 0) + battleScore;
    userProfile.battles = (userProfile.battles ?? 0) + 1;
    renderProfileUI();

    const status = document.getElementById("game-save-status");
    if (status && game === g) status.innerHTML = `<span class="msg-ok">ランキングに保存しました</span>`;
    const granted = await grantMilestoneRewards();
    if (granted.length) showRewardToast(granted);
  } catch (err) {
    const status = document.getElementById("game-save-status");
    if (status && game === g) status.innerHTML = `<span class="msg-err">保存に失敗しました：${escapeHtml(err.message)}</span>`;
  }
}

/* ====================== 行動報酬の称号 ====================== */

// ui-items.js の rewardOnly アイテムを、現在の累計（クリア数／スコア／対戦回数）と照合して
// 未所持で条件を満たしたものを付与する。付与は一度だけ（ownedItems に入れば再付与されない）。
async function grantMilestoneRewards() {
  if (!currentUser || !userProfile) return [];
  const owned = new Set(userProfile.ownedItems || STARTER_ITEM_IDS);
  const stats = {
    clears: userProfile.clears ?? 0,
    score: userProfile.score ?? 0,
    battles: userProfile.battles ?? 0
  };
  const granted = [];
  for (const item of uiItemsCache) {
    if (!item.rewardOnly || !item.reward) continue;
    if (owned.has(item.id)) continue;
    if ((stats[item.reward.kind] ?? 0) >= item.reward.threshold) {
      owned.add(item.id);
      granted.push(item);
    }
  }
  if (granted.length === 0) return [];
  userProfile.ownedItems = Array.from(owned);
  try {
    await updateDoc(doc(db, "users", currentUser.uid), { ownedItems: arrayUnion(...granted.map(i => i.id)) });
  } catch (e) { /* 保存に失敗しても表示は続行する */ }
  renderProfileUI();
  return granted;
}

let rewardToastTimer = null;
function showRewardToast(granted) {
  const toast = document.getElementById("reward-toast");
  if (!toast) return;
  toast.innerHTML = "🎉 行動報酬の称号を獲得！<br>" +
    granted.map(i => `「${escapeHtml(i.title || i.name)}」`).join("　");
  toast.classList.remove("hidden");
  clearTimeout(rewardToastTimer);
  rewardToastTimer = setTimeout(() => toast.classList.add("hidden"), 5000);
}

/* ====================== ガチャ ====================== */

// 排出プール設計:
//   通常ガチャ … uiItems のうち limitedOnly（限定専用）と rewardOnly（行動報酬）を除いた全アイテムから抽選。
//                 テーマは一律の重み、称号はレア度の重み付け抽選（N=20／R=14／SR=8／SSR=3／UR=1）で
//                 上位レア度の称号ほど出にくくなる。
//   限定ガチャ … 通常プールに加え、1%の確率で特別テーマ枠が当選し、そのガチャに設定された
//                 特別テーマ（specialThemeId、1ガチャにつき1つ）が排出される（残り99%は通常プールから抽選）。
//                 specialThemeId が無い旧形式のイベントでは、従来どおり特別テーマ3種からランダムに排出する。
function drawGachaItem(event) {
  if (event && Math.random() < 0.01) {
    const designated = specialThemeForEvent(event);
    if (designated) return { item: designated, special: true };
    const specials = uiItemsCache.filter(i => i.limitedOnly);
    if (specials.length > 0) {
      return { item: specials[Math.floor(Math.random() * specials.length)], special: true };
    }
  }
  const pool = uiItemsCache.filter(i => !i.limitedOnly && !i.rewardOnly);
  if (pool.length === 0) return { item: null, special: false };
  const totalWeight = pool.reduce((sum, i) => sum + drawWeightOf(i), 0);
  let roll = Math.random() * totalWeight;
  for (const item of pool) {
    roll -= drawWeightOf(item);
    if (roll < 0) return { item, special: false };
  }
  return { item: pool[pool.length - 1], special: false };
}

window.pullGacha = async function (count = 1, limited = false) {
  if (!currentUser || !userProfile || gachaBusy || masterState !== "ready") return;
  const event = limited ? activeGachaEvent() : null;
  if (limited && !event) {
    alert("期間限定ガチャは開催期間中のみ引けます。");
    renderGachaPanel();
    return;
  }
  if ((userProfile.tickets ?? 0) < count) return;

  const draws = Array.from({ length: count }, () => drawGachaItem(event)).filter(d => d.item);
  if (draws.length === 0) return;

  gachaBusy = true;
  renderGachaPanel();
  const resultEl = document.getElementById("gacha-result");
  resultEl.innerHTML = `<p class="muted">抽選中…</p>`;
  const ref = doc(db, "users", currentUser.uid);
  try {
    // 別の端末・タブで使ったチケットを二重に使わないよう、最新の値を読んでから書き込む
    const saved = await runTransaction(db, async tx => {
      const data = (await tx.get(ref)).data() || {};
      const tickets = data.tickets ?? 0;
      if (tickets < count) {
        return { short: true, profile: { tickets } };
      }
      const owned = new Set(data.ownedItems || STARTER_ITEM_IDS);
      let bonusTotal = 0;
      const results = draws.map(({ item, special }) => {
        const isDuplicate = owned.has(item.id);
        owned.add(item.id);
        const bonus = isDuplicate ? 30 : 100; // 所持済み30pt／新規100pt
        bonusTotal += bonus;
        return { item, special, isDuplicate, bonus };
      });
      const profile = { tickets: tickets - count, score: (data.score ?? 0) + bonusTotal, ownedItems: [...owned] };
      tx.update(ref, profile);
      return { results, bonusTotal, profile };
    });
    if (!userProfile) return; // 通信中にログアウトした
    Object.assign(userProfile, saved.profile);
    lastGachaResults = saved.results || [];
    lastGachaBonus = saved.bonusTotal || 0;
    if (saved.short) {
      resultEl.innerHTML = `<span class="msg-err">チケットが足りません。残り枚数を更新しました。</span>`;
    } else {
      renderGachaResults(false); // 引いた直後だけ登場演出を出す
      resultEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  } catch (err) {
    resultEl.innerHTML = `<span class="msg-err">ガチャに失敗しました：${escapeHtml(err.message)}</span>`;
    return;
  } finally {
    gachaBusy = false;
    renderProfileUI();
  }
  const granted = await grantMilestoneRewards(); // ボーナスptでスコア報酬に届くことがある
  if (granted.length) showRewardToast(granted);
};

function renderGachaResults(settled = true) {
  if (!userProfile || lastGachaResults.length === 0) return;
  const results = lastGachaResults;
  const newCount = results.filter(r => !r.isDuplicate).length;
  document.getElementById("gacha-result").innerHTML = `
    ${results.length > 1 ? `<p><strong>新規 ${newCount}個／ボーナス合計 +${lastGachaBonus} pt</strong></p>` : ""}
    <div class="gacha-results ${results.length > 1 ? "multi" : ""} ${settled ? "settled" : ""}">
      ${results.map(r => {
        const isTitle = r.item.type === "title";
        const equipped = isTitle ? userProfile.equippedTitle === r.item.title : userProfile.equippedTheme === r.item.theme;
        return `
        <div class="gacha-card rarity-${escapeHtml(r.item.rarity || "N")} ${r.special ? "special-hit" : ""}">
          <span class="badge rarity-${escapeHtml(r.item.rarity || "N")}">${escapeHtml(r.item.rarity || "N")}</span>
          <span class="badge">${isTitle ? "称号" : "テーマ"}</span>
          ${r.special ? `<div class="special-label">✨ 特別テーマ当選！（1%枠）</div>` : ""}
          <h3>${escapeHtml(r.item.name)}</h3>
          <div>${r.isDuplicate
            ? `所持済み：ボーナス <strong>+${r.bonus} pt</strong>`
            : `<span class="msg-ok">NEW！（+${r.bonus} pt）</span>`}</div>
          <button class="small ${equipped ? "" : "primary"}" style="margin-top: 8px;" onclick="equipItem('${escapeHtml(r.item.id)}')" ${equipped ? "disabled" : ""}>${equipped ? "装備中" : "装備する"}</button>
        </div>`;
      }).join("")}
    </div>`;
}

/* ====================== UIテーマ・称号の申請・承認 ====================== */

window.onUiReqTypeChange = function () {
  const isTitle = document.getElementById("ui-req-type").value === "title";
  document.getElementById("ui-req-title-row").classList.toggle("hidden", !isTitle);
  document.getElementById("ui-req-colors").classList.toggle("hidden", isTitle);
  // レア度 SSR／UR は称号専用。テーマ選択時は選べないようにし、選択中なら SR に戻す
  const raritySel = document.getElementById("ui-req-rarity");
  raritySel.querySelectorAll('option[value="SSR"], option[value="UR"]').forEach(o => { o.disabled = !isTitle; });
  if (!isTitle && (raritySel.value === "SSR" || raritySel.value === "UR")) raritySel.value = "SR";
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
  const card = preview.querySelector(".preview-panel");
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
  const uiBulkEl = document.getElementById("ui-bulk-actions");
  if (uiBulkEl) {
    uiBulkEl.innerHTML = (isAdminUser() && uiItemRequests.length > 0)
      ? `<button class="primary small" onclick="approveAllUiItemRequests()" ${bulkBusy ? "disabled" : ""}>全て承認（${uiItemRequests.length}件）</button>
         <button class="small" onclick="rejectAllUiItemRequests(this)" ${bulkBusy ? "disabled" : ""}>全て却下</button>`
      : "";
  }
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

window.approveUiItemRequest = async function (requestId, reload = true) {
  if (!isAdminUser()) { alert("承認は管理者のみが行えます。"); return; }
  const reqItem = uiItemRequests.find(r => r.id === requestId);
  if (!reqItem) return;
  const itemId = (reqItem.type === "title" ? "title_" : "theme_") + requestId;
  const item = { name: reqItem.name, rarity: reqItem.rarity || "R", type: reqItem.type };
  if (reqItem.type === "title") item.title = reqItem.title;
  else { item.theme = itemId; item.colors = reqItem.colors || null; }
  await runRequestAction(requestId, "承認", reload, () => {
    const batch = writeBatch(db); // 登録と申請の削除はまとめて成功／失敗させる
    batch.set(doc(db, "uiItems", itemId), item);
    batch.delete(doc(db, "uiItemRequests", requestId));
    return batch.commit();
  });
};

window.rejectUiItemRequest = async function (requestId, reload = true) {
  if (!isAdminUser()) { alert("却下は管理者のみが行えます。"); return; }
  await runRequestAction(requestId, "却下", reload, () => deleteDoc(doc(db, "uiItemRequests", requestId)));
};

async function runRequestAction(requestId, label, reload, action) {
  if (requestsInFlight.has(requestId)) return;
  requestsInFlight.add(requestId);
  try {
    await action();
    if (reload) await loadMasterData();
  } catch (err) {
    alert(`${label}に失敗しました：` + err.message);
  } finally {
    requestsInFlight.delete(requestId);
  }
}

// 元に戻せない操作は2回押しで実行する（1回目でボタンの文言が変わり、3秒で戻る）
function confirmTwice(btn, armedText) {
  if (!btn || btn.dataset.armed) return true;
  const original = btn.textContent;
  btn.dataset.armed = "1";
  btn.textContent = armedText;
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = original; }, 3000);
  return false;
}

window.approveAllUiItemRequests = async function () {
  if (!isAdminUser() || bulkBusy || uiItemRequests.length === 0) return;
  bulkBusy = true;
  renderUiItemRequests();
  try {
    for (const r of [...uiItemRequests]) await approveUiItemRequest(r.id, false);
  } finally {
    bulkBusy = false;
    await loadMasterData();
  }
};

window.rejectAllUiItemRequests = async function (btn) {
  if (!isAdminUser() || bulkBusy || uiItemRequests.length === 0) return;
  if (!confirmTwice(btn, "本当に全て却下する？")) return;
  bulkBusy = true;
  renderUiItemRequests();
  try {
    for (const r of [...uiItemRequests]) await rejectUiItemRequest(r.id, false);
  } finally {
    bulkBusy = false;
    await loadMasterData();
  }
};

/* ====================== 期間限定ガチャの設定（管理者） ====================== */

window.saveGachaEvent = async function () {
  const msg = document.getElementById("gacha-event-msg");
  if (!isAdminUser()) {
    msg.innerHTML = `<span class="msg-err">保存は管理者のみが行えます。</span>`;
    return;
  }
  const name = document.getElementById("event-name").value.trim();
  const start = document.getElementById("event-start").value;
  const end = document.getElementById("event-end").value;
  const specialThemeId = document.getElementById("event-special-theme").value;
  if (!name || !start || !end || !specialThemeId) {
    msg.innerHTML = `<span class="msg-err">ガチャ名・開始・終了・特別テーマをすべて入力してください。</span>`;
    return;
  }
  if (new Date(start) >= new Date(end)) {
    msg.innerHTML = `<span class="msg-err">終了日時は開始日時より後にしてください。</span>`;
    return;
  }
  try {
    await addDoc(collection(db, "gachaEvents"), {
      name,
      startAt: new Date(start).toISOString(),
      endAt: new Date(end).toISOString(),
      specialThemeId,
      createdAt: serverTimestamp()
    });
    msg.innerHTML = `<span class="msg-ok">限定ガチャ「${escapeHtml(name)}」を保存しました。</span>`;
    await loadMasterData();
  } catch (err) {
    const reason = err.code === "permission-denied"
      ? "権限がありません。firestore.rules の内容を Firebase コンソール > Firestore Database > ルール に貼り付けて公開してください。"
      : err.message;
    msg.innerHTML = `<span class="msg-err">保存に失敗しました：${escapeHtml(reason)}</span>`;
  }
};

window.deleteGachaEvent = async function (id, btn) {
  if (!isAdminUser()) { alert("削除は管理者のみが行えます。"); return; }
  if (!confirmTwice(btn, "本当に削除？")) return;
  try {
    await deleteDoc(doc(db, "gachaEvents", id));
    await loadMasterData();
  } catch (err) {
    alert("削除に失敗しました：" + err.message);
  }
};

function renderGachaEventList() {
  // 特別テーマの選択肢は limitedOnly の特別テーマ定義から生成する（1ガチャにつき1つだけ選択）
  const select = document.getElementById("event-special-theme");
  if (select) {
    const specials = uiItemsCache.filter(i => i.limitedOnly);
    const current = select.value;
    select.innerHTML = specials
      .map(i => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)}</option>`)
      .join("");
    if (specials.some(i => i.id === current)) select.value = current;
  }
  const el = document.getElementById("gacha-event-list");
  if (!el) return;
  if (!isAdminUser()) {
    el.innerHTML = `<li class="item-empty">設定の表示・変更は管理者のみです。</li>`;
    return;
  }
  if (gachaEventsCache.length === 0) {
    el.innerHTML = `<li class="item-empty">限定ガチャは未設定です。</li>`;
    return;
  }
  el.innerHTML = gachaEventsCache.map(ev => {
    const sp = specialThemeForEvent(ev);
    const spLabel = sp ? escapeHtml(sp.name) : "未設定（特別テーマ3種からランダム排出）";
    return `
    <li class="item">
      <div class="item-main">
        <strong>${escapeHtml(ev.name || "期間限定ガチャ")}</strong>
        <div class="muted">${ev.startAt ? new Date(ev.startAt).toLocaleString() : "?"} 〜 ${ev.endAt ? new Date(ev.endAt).toLocaleString() : "?"}／特別テーマ：${spLabel}${ev.enabled === false ? "／無効（旧形式の設定）" : ""}</div>
      </div>
      <div class="item-actions">
        <button class="small" onclick="deleteGachaEvent('${ev.id}', this)">削除</button>
      </div>
    </li>`;
  }).join("");
}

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
      .sort((a, b) => toNum(b.score) - toNum(a.score));

    const medals = ["🥇", "🥈", "🥉"];
    const themeByUid = new Map(usersList.map(u => [u.id, u.equippedTheme || "default"]));
    const nameByUid = new Map(usersList.map(u => [u.id, u.nickname])); // 変更後のニックネームを反映する
    document.getElementById("ranking-body").innerHTML = usersList.length === 0
      ? `<tr><td colspan="5" class="empty">まだプレイヤーがいません</td></tr>`
      : usersList
          .map((u, i) => `
            <tr class="${u.id === currentUser?.uid ? "me" : ""}">
              <td><strong>${medals[i] || "#" + (i + 1)}</strong></td>
              <td>${nameBandHtml(u.nickname || "プレイヤー", u.equippedTheme || "default")}${u.id === currentUser?.uid ? " （あなた）" : ""}</td>
              <td>${titleBandHtml(u.equippedTitle || "見習い単語ハンター")}</td>
              <td><strong>${toNum(u.score)} pt</strong></td>
              <td>${toNum(u.clears)} 回</td>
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
                <td>${nameBandHtml(nameByUid.get(b.uid) || b.nickname || "プレイヤー", themeByUid.get(b.uid) || "default")}</td>
                <td><strong>${toNum(b.score)} pt</strong></td>
                <td>${toNum(b.correct)} / ${toNum(b.total ?? 5)}</td>
                <td>${b.seconds == null ? "-" : toNum(b.seconds)} 秒</td>
              </tr>
            `;
          })
          .join("");
  } catch (err) {
    document.getElementById("ranking-body").innerHTML =
      `<tr><td colspan="5" class="msg-err">読み込みに失敗しました：${escapeHtml(err.message)}</td></tr>`;
    document.getElementById("battle-history-body").innerHTML =
      `<tr><td colspan="4" class="msg-err">読み込みに失敗しました</td></tr>`;
  } finally {
    if (refreshBtn) { refreshBtn.disabled = false; refreshBtn.textContent = "更新"; }
  }
};

/* ====================== 単語の申請・承認 ====================== */

function renderPendingList() {
  const container = document.getElementById("pending-list");
  if (!container) return;
  document.getElementById("pending-count").textContent = pendingRequests.length;
  const wordBulkEl = document.getElementById("word-bulk-actions");
  if (wordBulkEl) {
    wordBulkEl.innerHTML = (isAdminUser() && pendingRequests.length > 0)
      ? `<button class="primary small" onclick="approveAllWordRequests()" ${bulkBusy ? "disabled" : ""}>全て承認（${pendingRequests.length}件）</button>
         <button class="small" onclick="rejectAllWordRequests(this)" ${bulkBusy ? "disabled" : ""}>全て却下</button>`
      : "";
  }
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

window.approveWordRequest = async function (id, reload = true) {
  if (!isAdminUser()) { alert("承認は管理者のみが行えます。"); return; }
  const req = pendingRequests.find(r => r.id === id);
  if (!req) return;
  await runRequestAction(id, "承認", reload, () => {
    const batch = writeBatch(db);
    batch.set(doc(collection(db, "words")), { en: req.en, ja: req.ja, mode: req.mode });
    batch.delete(doc(db, "wordRequests", id));
    return batch.commit();
  });
};

window.rejectWordRequest = async function (id, reload = true) {
  if (!isAdminUser()) { alert("却下は管理者のみが行えます。"); return; }
  await runRequestAction(id, "却下", reload, () => deleteDoc(doc(db, "wordRequests", id)));
};

window.approveAllWordRequests = async function () {
  if (!isAdminUser() || bulkBusy || pendingRequests.length === 0) return;
  bulkBusy = true;
  renderPendingList();
  try {
    for (const r of [...pendingRequests]) await approveWordRequest(r.id, false);
  } finally {
    bulkBusy = false;
    await loadMasterData();
  }
};

window.rejectAllWordRequests = async function (btn) {
  if (!isAdminUser() || bulkBusy || pendingRequests.length === 0) return;
  if (!confirmTwice(btn, "本当に全て却下する？")) return;
  bulkBusy = true;
  renderPendingList();
  try {
    for (const r of [...pendingRequests]) await rejectWordRequest(r.id, false);
  } finally {
    bulkBusy = false;
    await loadMasterData();
  }
};

function toNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* ====================== アカウント設定 ====================== */

window.openAccount = function () {
  if (!currentUser) return;
  document.getElementById("acct-nickname").value = userProfile?.nickname || "";
  document.getElementById("acct-current-email").textContent = currentUser.email || "";
  document.getElementById("account-msg").innerHTML = "";
  clearAccountInputs();
  deleteAccountArmed = false;
  const delBtn = document.getElementById("btn-delete-account");
  if (delBtn) delBtn.textContent = "アカウントを削除する";
  showScreen("account");
};

function clearAccountInputs() {
  ["acct-current-password", "acct-new-password", "acct-new-email"].forEach(id => { document.getElementById(id).value = ""; });
}

window.backFromAccount = function () {
  clearAccountInputs();
  showScreen("menu");
};

function accountMsg(html) {
  document.getElementById("account-msg").innerHTML = html;
}

// メール／パスワード変更と削除の前に、現在のパスワードで再認証する
async function reauthenticateCurrentUser() {
  const pw = document.getElementById("acct-current-password").value;
  if (!pw) throw new Error("現在のパスワードを入力してください。");
  const credential = EmailAuthProvider.credential(currentUser.email, pw);
  await reauthenticateWithCredential(currentUser, credential);
}

function accountErrorText(prefix, err) {
  if (err?.code === "auth/requires-recent-login") {
    return `${prefix}：再認証が必要です。現在のパスワードを入力してからもう一度お試しください（解消しない場合は一度ログアウトして再ログインしてください）。`;
  }
  return `${prefix}：${authErrorMessage(err)}`;
}

window.changeNickname = async function () {
  if (!currentUser || !userProfile) return;
  const name = document.getElementById("acct-nickname").value.trim();
  if (!name) {
    accountMsg(`<span class="msg-err">ニックネームを入力してください。</span>`);
    return;
  }
  try {
    await updateDoc(doc(db, "users", currentUser.uid), { nickname: name });
    userProfile.nickname = name;
    renderProfileUI();
    accountMsg(`<span class="msg-ok">ニックネームを「${escapeHtml(name)}」に変更しました。</span>`);
  } catch (err) {
    accountMsg(`<span class="msg-err">変更に失敗しました：${escapeHtml(err.message)}</span>`);
  }
};

window.changeEmail = async function () {
  if (!currentUser) return;
  const newEmail = document.getElementById("acct-new-email").value.trim();
  if (!newEmail) {
    accountMsg(`<span class="msg-err">新しいメールアドレスを入力してください。</span>`);
    return;
  }
  try {
    await reauthenticateCurrentUser();
    if (typeof verifyBeforeUpdateEmail === "function") {
      // 確認リンクを開くまで実際のアドレスは変わらない（Firebase推奨フロー）
      await verifyBeforeUpdateEmail(currentUser, newEmail);
      accountMsg(`<span class="msg-ok">確認メールを ${escapeHtml(newEmail)} に送信しました。メール内のリンクを開くと変更が完了します。</span>`);
    } else {
      await updateEmail(currentUser, newEmail);
      document.getElementById("acct-current-email").textContent = newEmail;
      accountMsg(`<span class="msg-ok">メールアドレスを変更しました。</span>`);
    }
  } catch (err) {
    accountMsg(`<span class="msg-err">${escapeHtml(accountErrorText("メールアドレス変更に失敗しました", err))}</span>`);
  }
};

window.changePassword = async function () {
  if (!currentUser) return;
  const newPw = document.getElementById("acct-new-password").value;
  if (!newPw || newPw.length < 6) {
    accountMsg(`<span class="msg-err">新しいパスワードは6文字以上にしてください。</span>`);
    return;
  }
  try {
    await reauthenticateCurrentUser();
    await updatePassword(currentUser, newPw);
    document.getElementById("acct-new-password").value = "";
    document.getElementById("acct-current-password").value = "";
    accountMsg(`<span class="msg-ok">パスワードを変更しました。</span>`);
  } catch (err) {
    accountMsg(`<span class="msg-err">${escapeHtml(accountErrorText("パスワード変更に失敗しました", err))}</span>`);
  }
};

// 削除は2段階方式（1回押しで確認状態、3秒以内にもう1回押しで実行）
let deleteAccountArmed = false;
let deleteAccountArmTimer = null;
window.deleteAccount = async function () {
  if (!currentUser) return;
  const btn = document.getElementById("btn-delete-account");
  if (!deleteAccountArmed) {
    deleteAccountArmed = true;
    if (btn) btn.textContent = "本当に削除しますか？（元に戻せません）";
    clearTimeout(deleteAccountArmTimer);
    deleteAccountArmTimer = setTimeout(() => {
      deleteAccountArmed = false;
      if (btn) btn.textContent = "アカウントを削除する";
    }, 3000);
    return;
  }
  deleteAccountArmed = false;
  clearTimeout(deleteAccountArmTimer);
  if (btn) { btn.disabled = true; btn.textContent = "削除中…"; }
  const restore = () => { if (btn) { btn.disabled = false; btn.textContent = "アカウントを削除する"; } };
  try {
    await reauthenticateCurrentUser();
    await deleteDoc(doc(db, "users", currentUser.uid));
    await deleteUser(currentUser);
    restore(); // 同じ端末で次にログインした人のためにボタンを戻す
    // 成功すると onAuthStateChanged が未ログイン状態になり、タイトル画面へ戻る
  } catch (err) {
    restore();
    accountMsg(`<span class="msg-err">${escapeHtml(accountErrorText("アカウント削除に失敗しました", err))}</span>`);
  }
};

/* ====================== 認証状態の監視 ====================== */

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  if (user) {
    masterState = "loading";
    try {
      await ensureUserProfile(user, pendingNickname);
      pendingNickname = "";
      // ログイン画面からならすぐメニューへ（残りは裏で読み込む）。タイトル画面なら「続きから」に変わるだけ
      if (currentScreen === "login") {
        switchTab("play");
        showScreen("menu");
      }
      await loadMasterData();
      const grantedOnLogin = await grantMilestoneRewards();
      if (grantedOnLogin.length) showRewardToast(grantedOnLogin);
    } catch (err) {
      masterState = "error";
      renderGachaPanel();
      const message = `データの読み込みに失敗しました：${err.message}`;
      document.getElementById("auth-message").innerHTML = `<span class="msg-err">${escapeHtml(message)}</span>`;
      if (currentScreen !== "login") alert(message);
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
    lastGachaResults = [];
    masterState = "loading";
    clearAccountInputs();
    updateTitleButton();
    if (currentScreen !== "login") showScreen("title");
  }
});
