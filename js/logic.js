// 画面にもFirebaseにも依存しないゲームのルール（出題・採点・ガチャ抽選）

export const DEFAULT_TITLE = "見習い単語ハンター";
export const TITLE_RARITIES = ["N", "R", "SR", "SSR", "UR"];
// ガチャ排出の重み（称号のみレア度で調整。テーマは一律）
const TITLE_DRAW_WEIGHTS = { N: 20, R: 14, SR: 8, SSR: 3, UR: 1 };

export const titleRarityOf = item => (TITLE_RARITIES.includes(item?.rarity) ? item.rarity : "N");
// 所持アイテムの表示順：レア度が高い順（UR→N）、同じレア度では名前の五十音順
export const byRarityThenName = (a, b) =>
  TITLE_RARITIES.indexOf(titleRarityOf(b)) - TITLE_RARITIES.indexOf(titleRarityOf(a)) ||
  String(a.name || "").localeCompare(String(b.name || ""), "ja");
export const drawWeightOf = item => (item.type !== "title" ? 20 : TITLE_DRAW_WEIGHTS[titleRarityOf(item)] ?? 20);
export const normalPool = items => items.filter(i => !i.limitedOnly && !i.rewardOnly && !i.adminOnly);

export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// pool から count 問。選択肢の訳が足りなければ fallbackWords から補う
// 出題形式は単語ごとの mode では決めず、1問ごとにランダム（選択式／スペルが概ね半々）。
// spellAll: true のときは全問スペル（システム英単語用）。words.json の mode は互換のため残すが参照しない
export function pickQuestions(count, pool, fallbackWords, { spellAll = false } = {}) {
  const usable = pool.filter(w => w.en && w.ja);
  return shuffle(usable).slice(0, count).map(w => {
    const isSpell = spellAll || Math.random() < 0.5;
    let others = [...new Set(usable.map(x => x.ja))].filter(ja => ja !== w.ja);
    if (others.length < 3) {
      const extra = [...new Set(fallbackWords.map(x => x.ja))].filter(ja => ja && ja !== w.ja && !others.includes(ja));
      others = [...others, ...shuffle(extra).slice(0, 3 - others.length)];
    }
    return { ...w, isSpell, options: shuffle([...shuffle(others).slice(0, 3), w.ja]) };
  });
}

// 全角英字・余分な空白・アポストロフィの違いは不正解にしない
export const normalizeAnswer = text =>
  String(text ?? "").normalize("NFKC").replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

// 学習・システム英単語の報酬
export function clearReward(mode, correct, total) {
  const need = mode === "study" ? 3 : Math.ceil(total * 0.6);
  return { score: correct * 50, ticket: correct >= need ? 1 : 0, need };
}

export function battleScore(correct, total, seconds) {
  const speed = Math.max(0.4, 2.0 - seconds / 25);
  return Math.round(correct * 200 * (correct / total) * speed);
}

// 開催中の期間限定ガチャ（enabled: false は旧形式データとの互換で無効扱い）
// 限定ガチャは複数同時開催できるので、開催中はすべて返す（開始日時の早い順）
export function activeGachaEvents(events, now = new Date()) {
  return events
    .filter(ev =>
      ev.enabled !== false && ev.startAt && ev.endAt &&
      new Date(ev.startAt) <= now && now <= new Date(ev.endAt))
    .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
}

// 互換用：開催中の先頭1件（なければ null）
export function activeGachaEvent(events, now = new Date()) {
  return activeGachaEvents(events, now)[0] || null;
}

export function specialThemeForEvent(ev, items) {
  if (!ev?.specialThemeId) return null;
  return items.find(i => i.id === ev.specialThemeId && i.limitedOnly) || null;
}

// ガチャ排出対象：行動報酬（rewardOnly）と管理者専用（adminOnly）以外すべて。
// 限定テーマ（limitedOnly）も含める。これにより存在する全てのURが候補に入る
export const gachaPool = items => items.filter(i => !i.rewardOnly && !i.adminOnly);
export const urPool = items => gachaPool(items).filter(i => titleRarityOf(i) === "UR");
export const UR_TOTAL_RATE = 0.01;   // UR全体で合計1%
export const PICKUP_RATE = 0.005;    // ピックアップ指定URは0.5%

// 各アイテムの排出確率（0〜1）を返す Map。UR合計=1%、ピックアップ=0.5%（指定時）、
// 残りはUR以外の既存の重み配分を 99% に比例調整する
export function gachaOdds(items, event = null) {
  const odds = new Map();
  const pool = gachaPool(items);
  const urs = pool.filter(i => titleRarityOf(i) === "UR");
  const others = pool.filter(i => titleRarityOf(i) !== "UR");
  const pickup = event ? specialThemeForEvent(event, items) : null;
  const pickupIsUr = pickup && urs.some(i => i.id === pickup.id);
  if (urs.length) {
    if (pickupIsUr) {
      odds.set(pickup.id, PICKUP_RATE);
      const rest = urs.filter(i => i.id !== pickup.id);
      for (const u of rest) odds.set(u.id, (UR_TOTAL_RATE - PICKUP_RATE) / rest.length);
      if (!rest.length) odds.set(pickup.id, UR_TOTAL_RATE);
    } else {
      for (const u of urs) odds.set(u.id, UR_TOTAL_RATE / urs.length);
      if (pickup && !odds.has(pickup.id)) odds.set(pickup.id, 0); // URでない指定は特別枠なし
    }
  }
  const nonUrRate = urs.length ? 1 - UR_TOTAL_RATE : 1;
  const totalWeight = others.reduce((s, i) => s + drawWeightOf(i), 0);
  for (const i of others) odds.set(i.id, totalWeight ? nonUrRate * drawWeightOf(i) / totalWeight : 0);
  return odds;
}

// UR全体1%（ピックアップ指定があればそのURが0.5%、残り0.5%を他の全URで均等）、
// それ以外は既存の重み配分を比例調整して抽選する
export function drawGachaItem(items, event, random = Math.random) {
  const pool = gachaPool(items);
  if (!pool.length) return { item: null, special: false };
  const odds = gachaOdds(items, event);
  let roll = random();
  for (const item of pool) {
    roll -= odds.get(item.id) || 0;
    if (roll < 0) return { item, special: !!item.limitedOnly };
  }
  const last = pool[pool.length - 1];
  return { item: last, special: !!last.limitedOnly };
}

/* ---------- チケット投資 ---------- */

export const INVEST_KINDS = {
  normal: "通常",
  double: "倍率2倍",
  inverse: "逆変動"
};
// baseline: 投資時点の直近72時間に全プレイヤーが獲得したスコアの合計
// current: 精算時点の同合計。ratio = current / baseline（baseline=0 のとき 1）
export function investmentRatio(baseline, current) {
  const b = Number(baseline) || 0;
  return b > 0 ? (Number(current) || 0) / b : 1;
}
export function investmentPayout(amount, kind, baseline, current) {
  const ratio = investmentRatio(baseline, current);
  const a = Math.max(0, Math.floor(Number(amount) || 0));
  const factor = kind === "double" ? 1 + (ratio - 1) * 2
    : kind === "inverse" ? 2 - ratio
    : ratio;
  return { ratio, payout: Math.max(0, Math.floor(a * factor)) };
}
