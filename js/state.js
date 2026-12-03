// アプリ全体で共有する状態と、変更通知
import { ADMIN_EMAIL } from "./firebase.js";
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
  systemWords: []
};

const listeners = new Set();
export const subscribe = fn => listeners.add(fn);
export const emit = () => listeners.forEach(fn => fn());

export const isAdmin = () => (state.user?.email || "").toLowerCase() === ADMIN_EMAIL;
export const ownedIds = () => new Set([...(state.profile?.ownedItems || []), ...STARTER_ITEM_IDS]);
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
