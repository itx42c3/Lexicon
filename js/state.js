// アプリ全体で共有する状態と、変更通知
import { ADMIN_EMAILS } from "./firebase.js";
import { STARTER_ITEM_IDS } from "../ui-items.js";

export const state = {
  user: null,          // Firebase Auth のユーザー
  profile: null,       // users/{uid}
  master: "loading",   // "loading" | "ready" | "error"
  words: [],
  wordRequests: [],
  uiRequests: [],
  items: [],           // ui-items.js と Firestore uiItems をマージしたもの
  events: [],
  folders: [],
  systemWords: [],
  systemLoaded: false, // システム英単語を読み込み済みか（遅延読み込み用）
  notices: [],         // お知らせ（新しい順）
  grants: []           // 管理者からの補充配布（compensations）
};

const listeners = new Set();
export const subscribe = fn => listeners.add(fn);
export const emit = () => listeners.forEach(fn => fn());

export const isAdmin = () => ADMIN_EMAILS.includes((state.user?.email || "").toLowerCase());
// 管理者には UR 称号「開発者」（ui-items.js の title_developer）を自動付与する
// itx42c3@gmail.com には N 称号「元開発者」（ui-items.js の title_former_developer）も自動付与する

export const ownedIds = () => {
  const ids = new Set([...(state.profile?.ownedItems || []), ...STARTER_ITEM_IDS]);
  if (isAdmin()) ids.add("title_developer");
  if ((state.user?.email || "").toLowerCase() === "itx42c3@gmail.com") ids.add("title_former_developer");
  return ids;
};
export const folderWords = folderId => state.systemWords.filter(w => w.folderId === folderId && w.en && w.ja);

// 端末ごとの便利設定（使えない環境でも動くようにする）
export const prefs = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem("lexicon-" + key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem("lexicon-" + key, JSON.stringify(value)); } catch { /* 保存できなくてもよい */ }
  }
};
