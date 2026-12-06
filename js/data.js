// Firestore の読み書きはすべてここ。コレクション名とドキュメントの形は従来のまま。
import {
  db, doc, getDoc, setDoc, updateDoc, collection, increment, arrayUnion, runTransaction,
  writeBatch, getDocs, addDoc, deleteDoc, query, orderBy, limit, serverTimestamp, where
} from "./firebase.js";
import { UI_ITEMS, STARTER_ITEM_IDS } from "../ui-items.js";
import { state, emit, ownedIds, folderWords } from "./state.js";
import { DEFAULT_TITLE } from "./logic.js";
import { applyPlay, applyClaim, applyDailyCompensation, applyGrant, periodKeys, monthlyPatch, monthlySettlement, monthlyTop10 } from "./rewards.js";
import { investmentPayout } from "./logic.js";

const userRef = () => doc(db, "users", state.user.uid);
const readAll = async name => (await getDocs(collection(db, name))).docs.map(d => ({ id: d.id, ...d.data() }));

/* ---------- 読み込み ---------- */

export async function ensureProfile(user, nickname = "") {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  let profile;
  if (!snap.exists()) {
    profile = {
      nickname: nickname || user.email.split("@")[0],
      tickets: 2, score: 0, monthlyScore: 0, monthlyKey: periodKeys().month, monthlySettledFor: null, clears: 0, battles: 0,
      equippedTheme: "default", equippedTitle: DEFAULT_TITLE,
      ownedItems: [...STARTER_ITEM_IDS]
    };
    await setDoc(ref, profile);
  } else {
    profile = snap.data();
    const owned = profile.ownedItems || [];
    const missing = STARTER_ITEM_IDS.filter(id => !owned.includes(id));
    if (missing.length) {
      profile.ownedItems = [...owned, ...missing];
      await updateDoc(ref, { ownedItems: profile.ownedItems });
    }
    if (!profile.monthlyKey) {
      profile.monthlyScore = 0;
      profile.monthlyKey = periodKeys().month;
      await updateDoc(ref, { monthlyScore: 0, monthlyKey: profile.monthlyKey });
    }
    if (nickname && !profile.nickname) {
      profile.nickname = nickname;
      await updateDoc(ref, { nickname });
    }
  }
  if (state.user?.uid !== user.uid) return; // 読み込み中にログアウトした
  state.profile = profile;
  emit();
}

// 単語データはリポジトリ直置き（data/words.json）が正。
// 取得できない／空のときだけ Firestore の words を読む（移行期のフォールバック）。
async function loadStaticWords() {
  try {
    const res = await fetch(new URL("../data/words.json", import.meta.url), { cache: "no-cache" });
    if (!res.ok) return null;
    const list = await res.json();
    if (!Array.isArray(list)) return null;
    const valid = list.filter(w => w && w.en && w.ja);
    return valid.length ? valid : null;
  } catch {
    return null;
  }
}
// UIアイテム（テーマ／称号）の追加分・上書き分はリポジトリ直置き（data/ui-items.json）が正。
// 取得できない／空のときだけ Firestore の uiItems を読む（移行期のフォールバック）。
async function loadStaticUiItems() {
  try {
    const res = await fetch(new URL("../data/ui-items.json", import.meta.url), { cache: "no-cache" });
    if (!res.ok) return null;
    const list = await res.json();
    if (!Array.isArray(list)) return null;
    const valid = list.filter(i => i && i.id);
    return valid.length ? valid : null;
  } catch {
    return null;
  }
}
export async function loadMaster() {
  const uid = state.user?.uid;
  const [staticWords, staticItems] =
    await Promise.all([loadStaticWords(), loadStaticUiItems()]);
  // 直置きが使えない場合のみ従来どおり Firestore から読む
  const words = staticWords ?? await readAll("words");
  const remoteItems = staticItems ?? await readAll("uiItems");
  // コレクション未作成／ルール未反映でも本体は止めない
  const events = await readAll("gachaEvents").catch(() => []);
  const grants = (await readAll("compensations").catch(() => []))
    .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || noticeTime(a.createdAt) - noticeTime(b.createdAt));
  const notices = (await readAll("notices").catch(() => []))
    .sort((a, b) => noticeTime(b) - noticeTime(a)); // 新しい順
  if (state.user?.uid !== uid) return;

  // ui-items.js の定義が土台。data/ui-items.json（取れない場合は Firestore）の同じ id は上書き、追加分はマージ
  const byId = new Map(UI_ITEMS.map(i => [i.id, { ...i }]));
  for (const item of remoteItems) byId.set(item.id, { ...(byId.get(item.id) || {}), ...item });

  // 申請受付は終了したため wordRequests / uiItemRequests は読まない（state の初期値 [] のまま）。
  // システム英単語（systemFolders / systemWords）もここでは読まず、loadSystemWords() で遅延読み込みする。
  Object.assign(state, { words, events, notices, grants, items: [...byId.values()], master: "ready" });
  emit();
}

/* ---------- システム英単語（遅延読み込み） ---------- */

// ログイン時やホーム表示では読まず、システム英単語の問題を開始するとき（と管理画面を開いたとき）に初めて読む。
// 一度読んだら再読込しない（管理操作の後は force で読み直す）。
export async function loadSystemWords(force = false) {
  if (state.systemLoaded && !force) return;
  state.systemLoaded = true; // 先に立てて二重読みを防ぐ
  const [folders, systemWords] = await Promise.all([readAll("systemFolders"), readAll("systemWords")]).catch(() => [[], []]);
  if (!state.user) return; // 読み込み中にログアウトした
  Object.assign(state, { folders, systemWords });
  emit();
}

// お知らせの投稿日時（Timestamp でも文字列でもミリ秒にそろえる）
function noticeTime(notice) {
  const t = notice?.createdAt;
  if (!t) return 0;
  if (typeof t.toMillis === "function") return t.toMillis();
  const ms = new Date(t).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

export async function loadRanking() {
  const users = (await readAll("users")).sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
  const snap = await getDocs(query(collection(db, "battleScores"), orderBy("score", "desc"), limit(100)));
  // 同じ人は最高スコアの1件だけ
  const seen = new Set();
  const battles = [];
  for (const d of snap.docs) {
    const b = d.data();
    const key = b.uid || b.nickname || d.id;
    if (seen.has(key)) continue;
    seen.add(key);
    battles.push(b);
    if (battles.length >= 15) break;
  }
  return { users, battles };
}

/* ---------- プレイ結果・報酬 ---------- */

// スコア獲得イベントを記録する（投資の倍率計算用）。失敗しても本体の処理には影響させない
const recordScoreEvent = score => {
  if (!(Number(score) > 0)) return;
  addDoc(collection(db, "scoreEvents"), { uid: state.user.uid, score: Math.floor(Number(score)), at: serverTimestamp() }).catch(() => {});
};

export async function saveClear({ ticket, score }) {
  await updateDoc(userRef(), { tickets: increment(ticket), score: increment(score), monthlyScore: increment(score), clears: increment(1) });
  recordScoreEvent(score);
}

export const addBattleRecord = ({ score, correct, total, seconds }) =>
  addDoc(collection(db, "battleScores"), {
    uid: state.user.uid,
    nickname: state.profile.nickname || "プレイヤー",
    score, correct, total, seconds,
    createdAt: serverTimestamp()
  });

export async function addBattleTotals(score) {
  await updateDoc(userRef(), { score: increment(score), monthlyScore: increment(score), battles: increment(1) });
  recordScoreEvent(score);
}

// 条件を満たした未所持の行動報酬称号を付与する（一度だけ）
export async function grantMilestones() {
  const p = state.profile;
  if (!p) return [];
  const owned = ownedIds();
  const stats = { clears: p.clears ?? 0, score: p.score ?? 0, battles: p.battles ?? 0 };
  const granted = state.items.filter(i =>
    i.rewardOnly && i.reward && !owned.has(i.id) && (stats[i.reward.kind] ?? 0) >= i.reward.threshold);
  if (!granted.length) return [];
  p.ownedItems = [...owned, ...granted.map(i => i.id)];
  try {
    await updateDoc(userRef(), { ownedItems: arrayUnion(...granted.map(i => i.id)) });
  } catch { /* 保存に失敗しても表示は続ける */ }
  emit();
  return granted;
}

/* ---------- ミッション・マンスリーマップ ---------- */

// 別端末の進行を上書きしないよう、読んでから書く
async function updateProgress(compute) {
  const uid = state.user.uid;
  const ref = userRef();
  const outcome = await runTransaction(db, async tx => {
    const data = (await tx.get(ref)).data() || {};
    const next = compute(data);
    if (!next) return null;
    tx.update(ref, next.patch);
    // パッチで score が増えた分（ミッション受取・マップ報酬・補充配布など）を投資用の獲得スコアとして記録する
    const before = Number(data.score) || 0;
    const after = typeof next.patch?.score === "number" ? next.patch.score : before;
    return { ...next, scoreDelta: Math.max(0, after - before) };
  });
  if (outcome?.scoreDelta > 0) recordScoreEvent(outcome.scoreDelta);
  if (outcome && state.profile && state.user?.uid === uid) {
    Object.assign(state.profile, outcome.patch);
    emit();
  }
  return outcome;
}

export const recordPlay = async play => (await updateProgress(data => applyPlay(data, play, state.items))).result;

// 受け取れなかった（受け取り済み・期間が変わった）ときは null
export const claimMission = async (scope, id) => (await updateProgress(data => applyClaim(data, scope, id)))?.reward ?? null;

/* ---------- メンテナンス補充（2026-12-04、1回限り） ---------- */

// 補充IDはユーザーの compensations 配列に記録し、二重付与を防ぐ
export const COMPENSATION_ID = "comp-2026-12-04";
const COMPENSATION_TICKETS = 5; // ガチャチケット配布分（ミッション報酬とは別）

// まだ補充を受けていなければ、チケット+5 と今日のデイリー全完了＋全報酬を一括で付与する。
// 適用したら outcome、適用済みなら null を返す。
export const applyCompensation = () => updateProgress(data => {
  if ((data.compensations || []).includes(COMPENSATION_ID)) return null;
  const daily = applyDailyCompensation(data);
  daily.patch.tickets += COMPENSATION_TICKETS;
  return {
    reward: { tickets: daily.reward.tickets + COMPENSATION_TICKETS, score: daily.reward.score },
    patch: { ...daily.patch, compensations: [...(data.compensations || []), COMPENSATION_ID] }
  };
});

/* ---------- 管理者からの補充配布（全員向け、複数同時可） ---------- */

// 未受取の配布をすべて適用し、合計報酬 { tickets, score, itemIds } を返す（なければ null）
export async function applyGrants() {
  const pending = (state.grants || []).filter(g => !(state.profile?.compensations || []).includes(g.id));
  if (!pending.length) return null;
  const total = { tickets: 0, score: 0, itemIds: [] };
  for (const grant of pending) {
    const outcome = await updateProgress(data => {
      if ((data.compensations || []).includes(grant.id)) return null;
      const r = applyGrant(data, grant, state.items);
      if (!r) return null;
      return {
        reward: r.reward,
        itemId: r.itemId || null,
        patch: { ...r.patch, compensations: [...(data.compensations || []), grant.id] }
      };
    });
    if (outcome) {
      total.tickets += outcome.reward?.tickets || 0;
      total.score += outcome.reward?.score || 0;
      if (outcome.itemId) total.itemIds.push(outcome.itemId);
    }
  }
  return (total.tickets || total.score || total.itemIds.length) ? total : { ...total, empty: true };
}

export async function createGrant({ date, kind, amount }) {
  await addDoc(collection(db, "compensations"), { date, kind, amount, createdAt: serverTimestamp() });
  await loadMaster();
}
export async function deleteGrant(id) {
  await deleteDoc(doc(db, "compensations", id));
  await loadMaster();
}

/* ---------- 装備・ガチャ ---------- */

export async function equip(item) {
  const p = state.profile;
  const field = item.type === "theme" ? "equippedTheme" : "equippedTitle";
  const value = item.type === "theme" ? item.theme : item.title;
  if (!p || !value) return;
  const previous = p[field];
  p[field] = value; // 先に見た目へ反映する
  emit();
  try {
    await updateDoc(userRef(), { [field]: value });
  } catch (err) {
    p[field] = previous;
    emit();
    throw err;
  }
}

// 最新のチケット数を読んでから書くので、別端末で使ったチケットは二重に使えない
export async function spendTicketsOnDraws(draws) {
  const ref = userRef();
  const count = draws.length;
  const saved = await runTransaction(db, async tx => {
    const data = (await tx.get(ref)).data() || {};
    const tickets = data.tickets ?? 0;
    if (tickets < count) return { short: true, profile: { tickets } };
    const owned = new Set(data.ownedItems || STARTER_ITEM_IDS);
    let bonusTotal = 0;
    const results = draws.map(({ item, special }) => {
      const isDuplicate = owned.has(item.id);
      owned.add(item.id);
      const bonus = isDuplicate ? 30 : 100;
      bonusTotal += bonus;
      return { item, special, isDuplicate, bonus };
    });
    const profile = { tickets: tickets - count, score: (data.score ?? 0) + bonusTotal, ...monthlyPatch(data, bonusTotal), ownedItems: [...owned] };
    tx.update(ref, profile);
    return { results, bonusTotal, profile };
  });
  if (state.profile) {
    Object.assign(state.profile, saved.profile);
    emit();
  }
  // 投資の倍率計算用にガチャプレイを記録（旧基準の投資の精算用に残す。失敗してもガチャ結果には影響させない）
  if (!saved.short) {
    addDoc(collection(db, "gachaPlays"), { uid: state.user.uid, count, at: serverTimestamp() }).catch(() => {});
    recordScoreEvent(saved.bonusTotal);
  }
  return saved;
}

/* ---------- 月別スコアの精算 ---------- */

// ログイン時：monthlyKey が前月以前なら精算する。最初に精算するユーザーが
// monthlyRankings/<前月> に上位10位のスナップショットを作り、後続はそれを使う
export async function settleMonthlyIfNeeded() {
  const p = state.profile;
  if (!p?.monthlyKey) return null;
  const current = periodKeys().month;
  if (p.monthlyKey >= current) return null;
  const prevKey = p.monthlyKey;
  const snapRef = doc(db, "monthlyRankings", prevKey);
  let snap = await getDoc(snapRef).catch(() => null);
  if (!snap?.exists()) {
    const top = monthlyTop10(await readAll("users"), prevKey);
    await setDoc(snapRef, { month: prevKey, top, createdAt: serverTimestamp() }).catch(() => {});
    snap = await getDoc(snapRef).catch(() => null);
  }
  const top = snap?.exists() ? (snap.data().top || []) : monthlyTop10(await readAll("users"), prevKey);
  const uid = state.user.uid;
  const outcome = await updateProgress(data => monthlySettlement({ ...data, uid }, top));
  if (!outcome) return null;
  return outcome;
}

/* ---------- チケット投資 ---------- */

const playsTime = v => {
  if (!v) return 0;
  if (typeof v.toMillis === "function") return v.toMillis();
  const ms = new Date(v).getTime();
  return Number.isFinite(ms) ? ms : 0;
};

// 全ユーザーのガチャプレイ総数（gachaPlays の count 合計。旧基準の投資の精算用）。
// 旧投資の baseline は変更前の12時間窓で作られているため、精算の current も12時間窓で揃える
// （72時間窓にすると比率が最大約6倍に膨らんでしまう）。新規投資には使わない。
export async function gachaPlaysLast12h(now = Date.now()) {
  const docs = await readAll("gachaPlays").catch(() => []);
  const since = now - 12 * 60 * 60 * 1000;
  return docs.filter(d => playsTime(d.at) >= since).reduce((s, d) => s + (Number(d.count) || 1), 0);
}

// 直近72時間に全プレイヤーが獲得したスコアの合計（scoreEvents の score 合計）。
// 境界は at >= now-72h のみ。負の加算は記録しないので合計は 0 以上になる
export function scoreSumLast72h(docs, now = Date.now()) {
  const since = now - 72 * 60 * 60 * 1000;
  return (docs || [])
    .filter(d => playsTime(d.at) >= since)
    .reduce((s, d) => s + Math.max(0, Number(d.score) || 0), 0);
}
export async function scoreTotalLast72h(now = Date.now()) {
  const docs = await readAll("scoreEvents").catch(() => []);
  return scoreSumLast72h(docs, now);
}

export async function createInvestment({ amount, kind }) {
  amount = Math.floor(Number(amount) || 0);
  if (amount < 1) throw new Error("1枚以上投資してください");
  if (!["normal", "double", "inverse"].includes(kind)) throw new Error("投資の種類が不正です");
  const baseline = await scoreTotalLast72h();
  const ref = userRef();
  const ok = await runTransaction(db, async tx => {
    const data = (await tx.get(ref)).data() || {};
    if ((data.tickets ?? 0) < amount) return false;
    tx.update(ref, { tickets: (data.tickets ?? 0) - amount });
    return true;
  });
  if (!ok) throw new Error("チケットが足りません");
  if (state.profile) { state.profile.tickets -= amount; emit(); }
  try {
    const invRef = await addDoc(collection(db, "investments"), {
      uid: state.user.uid, amount, kind, baseline, metric: "score", settled: false, createdAt: serverTimestamp()
    });
    return { id: invRef.id, amount, kind, baseline, metric: "score" };
  } catch (err) {
    await updateDoc(ref, { tickets: increment(amount) }).catch(() => {});
    if (state.profile) { state.profile.tickets += amount; emit(); }
    throw err;
  }
}

export async function listMyInvestments() {
  const snap = await getDocs(query(collection(db, "investments"), where("uid", "==", state.user.uid)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .filter(i => !i.settled)
    .sort((a, b) => playsTime(b.createdAt) - playsTime(a.createdAt));
}

export async function settleInvestment(inv) {
  // metric:"score" が新規（直近72時間の全プレイヤー獲得スコア合計）。
  // metric 無しの旧投資は、baseline がガチャプレイ回数ベースのため従来通り gachaPlays ベースで精算する
  const metric = inv.metric || "plays";
  const current = metric === "score" ? await scoreTotalLast72h() : await gachaPlaysLast12h();
  const { ratio, payout } = investmentPayout(inv.amount, inv.kind, inv.baseline, current);
  const invRef = doc(db, "investments", inv.id);
  const done = await runTransaction(db, async tx => {
    const snap = await tx.get(invRef);
    if (!snap.exists() || snap.data().settled) return false;
    const uRef = userRef();
    const u = (await tx.get(uRef)).data() || {};
    tx.update(uRef, { tickets: (u.tickets ?? 0) + payout });
    tx.update(invRef, { settled: true, payout, ratio, currentAtSettle: current, settledAt: serverTimestamp() });
    return true;
  });
  if (!done) throw new Error("すでに精算済みです");
  if (state.profile) { state.profile.tickets = (state.profile.tickets ?? 0) + payout; emit(); }
  return { ratio, payout, current, metric };
}

/* ---------- アカウント ---------- */

export async function saveNickname(nickname) {
  await updateDoc(userRef(), { nickname });
  state.profile.nickname = nickname;
  emit();
}
export const deleteProfileDoc = () => deleteDoc(userRef());

/* ---------- 申請と承認 ---------- */

const requester = () => state.profile?.nickname || "";

export async function requestWord({ en, ja, mode }) {
  await addDoc(collection(db, "wordRequests"), {
    en, ja, mode, status: "pending",
    requestedBy: state.user.uid, requestedByName: requester(), createdAt: serverTimestamp()
  });
  await loadMaster();
}

export async function requestUiItem(fields) {
  await addDoc(collection(db, "uiItemRequests"), {
    ...fields, status: "pending",
    requestedBy: state.user.uid, requestedByName: requester() || "プレイヤー", createdAt: serverTimestamp()
  });
  await loadMaster();
}

// 登録と申請の削除は、まとめて成功／失敗させる
export function approveWord(req) {
  const batch = writeBatch(db);
  batch.set(doc(collection(db, "words")), { en: req.en, ja: req.ja, mode: req.mode });
  batch.delete(doc(db, "wordRequests", req.id));
  return batch.commit();
}
export const rejectWord = req => deleteDoc(doc(db, "wordRequests", req.id));

export function approveUiItem(req) {
  const itemId = (req.type === "title" ? "title_" : "theme_") + req.id;
  const item = { name: req.name, rarity: req.rarity || "R", type: req.type };
  if (req.type === "title") item.title = req.title;
  else { item.theme = itemId; item.colors = req.colors || null; }
  const batch = writeBatch(db);
  batch.set(doc(db, "uiItems", itemId), item);
  batch.delete(doc(db, "uiItemRequests", req.id));
  return batch.commit();
}
export const rejectUiItem = req => deleteDoc(doc(db, "uiItemRequests", req.id));

/* ---------- 管理：システム英単語・限定ガチャ ---------- */

export async function createFolder(name) {
  await addDoc(collection(db, "systemFolders"), { name, createdBy: state.user.uid, createdAt: serverTimestamp() });
  await loadSystemWords(true);
}
export async function addSystemWord({ folderId, en, ja, mode }) {
  await addDoc(collection(db, "systemWords"), { folderId, en, ja, mode, createdBy: state.user.uid, createdAt: serverTimestamp() });
  await loadSystemWords(true);
}
export async function deleteSystemWord(id) {
  await deleteDoc(doc(db, "systemWords", id));
  await loadSystemWords(true);
}
export async function deleteFolder(folderId) {
  const batch = writeBatch(db);
  folderWords(folderId).forEach(w => batch.delete(doc(db, "systemWords", w.id)));
  batch.delete(doc(db, "systemFolders", folderId));
  await batch.commit();
  await loadSystemWords(true);
}
export async function saveEvent({ name, start, end, specialThemeId }) {
  await addDoc(collection(db, "gachaEvents"), {
    name,
    startAt: new Date(start).toISOString(),
    endAt: new Date(end).toISOString(),
    specialThemeId,
    createdAt: serverTimestamp()
  });
  await loadMaster();
}
export async function updateEvent(id, { name, start, end, specialThemeId }) {
  await updateDoc(doc(db, "gachaEvents", id), {
    name,
    startAt: new Date(start).toISOString(),
    endAt: new Date(end).toISOString(),
    specialThemeId
  });
  await loadMaster();
}
export async function deleteEvent(id) {
  await deleteDoc(doc(db, "gachaEvents", id));
  await loadMaster();
}

/* ---------- お知らせ ---------- */

export async function postNotice({ title, body }) {
  await addDoc(collection(db, "notices"), { title, body, createdAt: serverTimestamp() });
  await loadMaster();
}

// まだ見ていないお知らせ（state.notices は新しい順）
export const unseenNotices = () => {
  const seen = new Set(state.profile?.seenNoticeIds || []);
  return state.notices.filter(n => !seen.has(n.id));
};

// ダイアログを閉じたら既読にする
export async function markNoticesSeen(ids) {
  if (!ids.length) return;
  const seen = [...new Set([...(state.profile?.seenNoticeIds || []), ...ids])];
  state.profile.seenNoticeIds = seen;
  await updateDoc(userRef(), { seenNoticeIds: arrayUnion(...ids) });
}
