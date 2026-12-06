// デイリー／ウィークリーミッションとマンスリーマップのルール（画面にもFirebaseにも依存しない）
import { normalPool } from "./logic.js";

// 区切りは日本時間。デイリーは毎日0時、ウィークリーは月曜0時、マップは毎月1日0時に切り替わる
const JST = 9 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
export function periodKeys(now = new Date()) {
  const t = new Date(now.getTime() + JST);
  const day = t.toISOString().slice(0, 10);
  const monday = new Date(t.getTime() - ((t.getUTCDay() + 6) % 7) * DAY);
  return { day, week: monday.toISOString().slice(0, 10), month: day.slice(0, 7) };
}

/* ---------- 月別スコア ---------- */

// スコア delta を受けたときの monthlyScore / monthlyKey のパッチ。
// monthlyKey が当月でなければ当月のスコアとして数え直す（精算はログイン時に別途行う）
export function monthlyPatch(profile, delta, now = new Date()) {
  const month = periodKeys(now).month;
  const base = profile?.monthlyKey === month ? count(profile.monthlyScore) : 0;
  return { monthlyScore: base + (Number(delta) || 0), monthlyKey: month };
}
export const monthlyFields = (profile, now = new Date()) => monthlyPatch(profile, 0, now);

// 前月以前の monthlyKey を持つ場合の精算計画（二重防止は monthlySettledFor で判定）。
// snapshotTop: monthlyRankings/<前月> の上位10位 [{uid, score}]（無ければ null）
export function monthlySettlement(profile, snapshotTop, now = new Date()) {
  const current = periodKeys(now).month;
  const prevKey = profile?.monthlyKey || null;
  if (!prevKey || prevKey >= current) return null; // 当月（または未来）なら精算なし
  const prevScore = count(profile?.monthlyScore);
  const already = profile?.monthlySettledFor === prevKey;
  let rank = null, rankTickets = 0;
  if (!already && Array.isArray(snapshotTop)) {
    const idx = snapshotTop.findIndex(e => e.uid === profile?.uid || e.uid === profile?.id);
    if (idx >= 0) {
      rank = idx + 1;
      rankTickets = rank === 1 ? 50 : rank === 2 ? 30 : rank === 3 ? 10 : 1; // 4〜10位は各1枚
    }
  }
  const convTickets = already ? 0 : Math.floor(prevScore / 10000); // 10000点 = 1枚（切り捨て）
  return {
    prevKey, prevScore, rank, rankTickets, convTickets,
    totalTickets: convTickets + rankTickets,
    patch: {
      monthlyScore: 0, monthlyKey: current, monthlySettledFor: prevKey,
      tickets: count(profile?.tickets) + convTickets + rankTickets
    }
  };
}

// ランキング用スナップショット：対象月の monthlyKey を持つユーザーから上位10位
export function monthlyTop10(users, monthKey) {
  return users
    .filter(u => u.monthlyKey === monthKey)
    .map(u => ({ uid: u.id || u.uid, nickname: u.nickname || "プレイヤー", score: count(u.monthlyScore) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);
}

/* ---------- ミッション ---------- */

// stat: clears（クリア回数）／correct（正解数）／battles（対戦回数）／perfect（全問正解の回数）
export const MISSIONS = {
  daily: [
    { id: "d_clear3", stat: "clears", goal: 3, label: "3回クリアする", reward: { tickets: 1 } },
    { id: "d_correct15", stat: "correct", goal: 15, label: "15問正解する", reward: { score: 150 } },
    { id: "d_battle1", stat: "battles", goal: 1, label: "スコア対戦を1回する", reward: { score: 100 } },
    { id: "d_perfect1", stat: "perfect", goal: 1, label: "全問正解を1回する", reward: { tickets: 1 } }
  ],
  weekly: [
    { id: "w_clear15", stat: "clears", goal: 15, label: "15回クリアする", reward: { tickets: 3 } },
    { id: "w_correct100", stat: "correct", goal: 100, label: "100問正解する", reward: { score: 800 } },
    { id: "w_battle5", stat: "battles", goal: 5, label: "スコア対戦を5回する", reward: { tickets: 2 } },
    { id: "w_perfect5", stat: "perfect", goal: 5, label: "全問正解を5回する", reward: { score: 500 } }
  ]
};

// クリア＝正答率60%以上。短すぎる出題（5問未満）はクリア・全問正解の回数に数えない
export const CLEAR_RATIO = 0.6;
export const MIN_QUESTIONS = 5;
export const isClear = (correct, total) => total > 0 && correct / total >= CLEAR_RATIO;

/* ---------- マンスリーマップ ---------- */

export const MAP_SIZE = 1000;
export const REWARD_INTERVAL = 5;
export const GOAL_TICKETS = 10;
export const GOAL_FALLBACK_SCORE = 5000; // 未所持のアイテムがないときの代わり

// 進むマス数。正答率で基本値、1問あたりの解答時間でボーナス。5問を基準に問題数で増減（最大4倍）
export function mapSteps(correct, total, seconds) {
  if (!isClear(correct, total)) return { steps: 0, base: 0, speed: 0 };
  const ratio = correct / total;
  const per = seconds / total;
  const base = ratio >= 1 ? 5 : ratio >= 0.8 ? 4 : 3;
  const speed = per <= 5 ? 3 : per <= 8 ? 2 : per <= 12 ? 1 : 0;
  const scale = Math.min(total / MIN_QUESTIONS, 4);
  return { steps: Math.floor((base + speed) * scale), base, speed };
}

// そのマスで受け取れる報酬（最終マスは別扱い）
export function squareReward(n) {
  if (n <= 0 || n >= MAP_SIZE || n % REWARD_INTERVAL) return null;
  if (n % 50 === 0) return { tickets: 3 };
  if (n % 25 === 0) return { tickets: 2 };
  if (n % 10 === 0) return { tickets: 1 };
  return { score: 100 };
}

export const rewardText = r => [r.tickets ? `チケット${r.tickets}枚` : "", r.score ? `${r.score}pt` : ""].filter(Boolean).join("と");

/* ---------- 進行状況 ---------- */

const count = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const counters = v => ({ clears: count(v?.clears), correct: count(v?.correct), battles: count(v?.battles), perfect: count(v?.perfect) });

// 保存されている値を、今の期間のものにそろえる（期間が変わっていたら0から）
export function currentProgress(profile, now = new Date()) {
  const keys = periodKeys(now);
  const m = profile?.missions || {};
  const sameDay = m.day === keys.day;
  const sameWeek = m.week === keys.week;
  const map = profile?.map?.month === keys.month ? profile.map : {};
  return {
    missions: {
      day: keys.day,
      daily: counters(sameDay ? m.daily : null),
      dailyClaimed: sameDay ? [...(m.dailyClaimed || [])] : [],
      week: keys.week,
      weekly: counters(sameWeek ? m.weekly : null),
      weeklyClaimed: sameWeek ? [...(m.weeklyClaimed || [])] : []
    },
    map: { month: keys.month, pos: Math.min(MAP_SIZE, count(map.pos)), goal: map.goal || null }
  };
}

export function missionList(profile, scope, now = new Date()) {
  const { missions } = currentProgress(profile, now);
  return MISSIONS[scope].map(m => {
    const value = Math.min(m.goal, missions[scope][m.stat]);
    const claimed = missions[`${scope}Claimed`].includes(m.id);
    return { ...m, value, claimed, claimable: !claimed && value >= m.goal };
  });
}

export const claimableCount = (profile, now = new Date()) =>
  ["daily", "weekly"].reduce((n, scope) => n + missionList(profile, scope, now).filter(m => m.claimable).length, 0);

// 受け取れるミッションの報酬を反映した値。受け取れないときは null
export function applyClaim(profile, scope, id, now = new Date()) {
  const mission = missionList(profile, scope, now).find(m => m.id === id);
  if (!mission?.claimable) return null;
  const { missions } = currentProgress(profile, now);
  missions[`${scope}Claimed`].push(id);
  return {
    reward: mission.reward,
    patch: {
      missions,
      tickets: count(profile.tickets) + (mission.reward.tickets || 0),
      score: count(profile.score) + (mission.reward.score || 0),
      ...monthlyPatch(profile, mission.reward.score || 0, now)
    }
  };
}

// メンテナンス補充用：その日のデイリーをすべて完了・受取済みにし、全ミッション分の報酬を返す。
// すでに受取済みのミッションも報酬はもう一度付与する（＝合計は常に全ミッション分）。
// counters は各 stat の目標値まで引き上げる（すでに超えている分はそのまま）。
export function applyDailyCompensation(profile, now = new Date()) {
  const { missions } = currentProgress(profile, now);
  let tickets = 0, score = 0;
  for (const m of MISSIONS.daily) {
    missions.daily[m.stat] = Math.max(missions.daily[m.stat], m.goal);
    if (!missions.dailyClaimed.includes(m.id)) missions.dailyClaimed.push(m.id);
    tickets += m.reward.tickets || 0;
    score += m.reward.score || 0;
  }
  return {
    reward: { tickets, score },
    patch: {
      missions,
      tickets: count(profile.tickets) + tickets,
      score: count(profile.score) + score,
      ...monthlyPatch(profile, score, now)
    }
  };
}

/* ---------- 管理者からの補充配布（全員向け） ---------- */

// 配布1件をプロフィールへ適用する。grant = { date: "YYYY-MM-DD", kind: "daily"|"weekly"|"monthly"|"tickets", amount }
// 対象期間は date で固定：daily=その日、weekly=その日を含む週、monthly=その月。
// - tickets: 日付に関係なく amount 枚をそのまま配る
// - 対象期間が今の期間のとき: 未受取のミッションはカウンタを amount 進め、目標に届いたら受取済みにして報酬を配る。
//   すでに受取済みのミッションは、amount に関係なく報酬をもう一度分そのまま配る。
//   monthly（マップ）は amount マス進め、通過したマスの報酬を配る。ゴール済みの人はゴール報酬をもう一度分。
// - 対象期間が過ぎているとき: 進める先がないので報酬だけを直接配る
//   （daily/weekly は全ミッション分、monthly は先頭から amount マス分のマス報酬）。
// - 対象期間がまだ先のとき: null を返し、期間が来るまで配らない。
export function applyGrant(profile, grant, items = [], now = new Date(), random = Math.random) {
  const amount = Math.max(0, Math.floor(count(grant?.amount)));
  if (!grant || !["daily", "weekly", "monthly", "tickets"].includes(grant.kind)) return null;

  if (grant.kind === "tickets") {
    if (!amount) return null;
    return { reward: { tickets: amount, score: 0 }, patch: { tickets: count(profile.tickets) + amount } };
  }

  // date（JST の日付文字列）から対象期間のキーを出す。正午で読んで日付のずれを防ぐ
  const targetDate = grant.date ? new Date(`${grant.date}T12:00:00+09:00`) : now;
  if (Number.isNaN(targetDate.getTime())) return null;
  const target = periodKeys(targetDate);
  const current = periodKeys(now);
  const periodOf = kind => (kind === "daily" ? "day" : kind === "weekly" ? "week" : "month");
  const cmp = String(target[periodOf(grant.kind)]).localeCompare(String(current[periodOf(grant.kind)]));
  if (cmp > 0) return null; // まだ先の期間

  if (cmp < 0) {
    // 過ぎた期間：報酬だけ直接配る
    let tickets = 0, score = 0, itemId = null;
    const owned = [...(profile.ownedItems || [])];
    if (grant.kind === "monthly") {
      const to = Math.min(MAP_SIZE, amount);
      for (let n = 1; n <= to; n++) {
        const r = squareReward(n);
        if (r) { tickets += r.tickets || 0; score += r.score || 0; }
      }
      if (to === MAP_SIZE) {
        const pool = normalPool(items).filter(i => !owned.includes(i.id));
        const item = pool.length ? pool[Math.floor(random() * pool.length)] : null;
        if (item) { owned.push(item.id); itemId = item.id; }
        tickets += GOAL_TICKETS;
        score += item ? 0 : GOAL_FALLBACK_SCORE;
      }
      return {
        reward: { tickets, score },
         patch: { ownedItems: owned, tickets: count(profile.tickets) + tickets, score: count(profile.score) + score, ...monthlyPatch(profile, score, now) },
        itemId
      };
    }
    for (const m of MISSIONS[grant.kind]) {
      tickets += m.reward.tickets || 0;
      score += m.reward.score || 0;
    }
    return {
      reward: { tickets, score },
      patch: { tickets: count(profile.tickets) + tickets, score: count(profile.score) + score, ...monthlyPatch(profile, score, now) }
    };
  }

  const { missions, map } = currentProgress(profile, now);
  let tickets = 0, score = 0, itemId = null;

  if (grant.kind === "monthly") {
    const owned = [...(profile.ownedItems || [])];
    const giveGoal = () => {
      const pool = normalPool(items).filter(i => !owned.includes(i.id));
      const item = pool.length ? pool[Math.floor(random() * pool.length)] : null;
      if (item) { owned.push(item.id); itemId = item.id; }
      tickets += GOAL_TICKETS;
      score += item ? 0 : GOAL_FALLBACK_SCORE;
      return { itemId: item?.id || null, tickets: GOAL_TICKETS, score: item ? 0 : GOAL_FALLBACK_SCORE };
    };
    if (map.goal) {
      // ゴール済み：進める量に関係なくゴール報酬をもう一度分
      giveGoal();
    } else {
      const from = map.pos;
      const to = Math.min(MAP_SIZE, from + amount);
      map.pos = to;
      for (let n = from + 1; n <= to; n++) {
        const r = squareReward(n);
        if (r) { tickets += r.tickets || 0; score += r.score || 0; }
      }
      if (to === MAP_SIZE) map.goal = giveGoal();
    }
    return {
      reward: { tickets, score },
      patch: { missions, map, ownedItems: owned, tickets: count(profile.tickets) + tickets, score: count(profile.score) + score, ...monthlyPatch(profile, score, now) },
      itemId
    };
  }

  // daily / weekly
  const scope = grant.kind;
  const claimed = missions[`${scope}Claimed`];
  for (const m of MISSIONS[scope]) {
    if (claimed.includes(m.id)) {
      // 受取済み：進める量に関係なく報酬をもう一度分
      tickets += m.reward.tickets || 0;
      score += m.reward.score || 0;
      continue;
    }
    missions[scope][m.stat] += amount;
    if (missions[scope][m.stat] >= m.goal) {
      claimed.push(m.id);
      tickets += m.reward.tickets || 0;
      score += m.reward.score || 0;
    }
  }
  return {
    reward: { tickets, score },
    patch: { missions, tickets: count(profile.tickets) + tickets, score: count(profile.score) + score, ...monthlyPatch(profile, score, now) }
  };
}

// 1回のプレイ結果をミッションとマップに反映する
export function applyPlay(profile, { mode, correct, total, seconds }, items, now = new Date(), random = Math.random) {
  const { missions, map } = currentProgress(profile, now);
  const long = total >= MIN_QUESTIONS;
  for (const scope of ["daily", "weekly"]) {
    const c = missions[scope];
    c.correct += correct;
    if (long && isClear(correct, total)) c.clears++;
    if (long && correct === total) c.perfect++;
    if (mode === "battle") c.battles++;
  }

  const detail = mapSteps(correct, total, seconds);
  const from = map.pos;
  const to = Math.min(MAP_SIZE, from + detail.steps);
  map.pos = to;

  let tickets = 0, score = 0;
  const squares = [];
  for (let n = from + 1; n <= to; n++) {
    const reward = squareReward(n);
    if (!reward) continue;
    tickets += reward.tickets || 0;
    score += reward.score || 0;
    squares.push({ n, ...reward });
  }

  const owned = [...(profile.ownedItems || [])];
  let goal = null;
  if (to === MAP_SIZE && !map.goal) {
    // 限定・行動報酬・管理者専用は対象外（通常ガチャと同じ範囲）
    const pool = normalPool(items).filter(i => !owned.includes(i.id));
    const item = pool.length ? pool[Math.floor(random() * pool.length)] : null;
    if (item) owned.push(item.id);
    goal = { itemId: item?.id || null, tickets: GOAL_TICKETS, score: item ? 0 : GOAL_FALLBACK_SCORE };
    map.goal = goal;
    tickets += goal.tickets;
    score += goal.score;
  }

  return {
    patch: {
      missions, map,
      tickets: count(profile.tickets) + tickets,
      score: count(profile.score) + score,
      ...monthlyPatch(profile, score, now),
      ownedItems: owned
    },
    result: { ...detail, steps: to - from, from, to, squares, goal, tickets, score }
  };
}
