// 画面にもFirebaseにも依存しないゲームのルール（出題・採点・ガチャ抽選）

export const DEFAULT_TITLE = "見習い単語ハンター";
export const TITLE_RARITIES = ["N", "R", "SR", "SSR", "UR"];
// ガチャ排出の重み（称号のみレア度で調整。テーマは一律）
const TITLE_DRAW_WEIGHTS = { N: 20, R: 14, SR: 8, SSR: 3, UR: 1 };

export const titleRarityOf = item => (TITLE_RARITIES.includes(item?.rarity) ? item.rarity : "N");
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
export function pickQuestions(count, pool, fallbackWords) {
  const usable = pool.filter(w => w.en && w.ja);
  return shuffle(usable).slice(0, count).map((w, idx) => {
    const isSpell = w.mode === "spell" || (w.mode !== "choice" && idx >= Math.max(0, count - 2));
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
export function activeGachaEvent(events, now = new Date()) {
  return events.find(ev =>
    ev.enabled !== false && ev.startAt && ev.endAt &&
    new Date(ev.startAt) <= now && now <= new Date(ev.endAt)) || null;
}

export function specialThemeForEvent(ev, items) {
  if (!ev?.specialThemeId) return null;
  return items.find(i => i.id === ev.specialThemeId && i.limitedOnly) || null;
}

// 限定ガチャは1%で特別テーマ。残りは通常プールから重み付き抽選
export function drawGachaItem(items, event) {
  if (event && Math.random() < 0.01) {
    const designated = specialThemeForEvent(event, items);
    if (designated) return { item: designated, special: true };
    const specials = items.filter(i => i.limitedOnly);
    if (specials.length) return { item: specials[Math.floor(Math.random() * specials.length)], special: true };
  }
  const pool = normalPool(items);
  if (!pool.length) return { item: null, special: false };
  let roll = Math.random() * pool.reduce((s, i) => s + drawWeightOf(i), 0);
  for (const item of pool) {
    roll -= drawWeightOf(item);
    if (roll < 0) return { item, special: false };
  }
  return { item: pool[pool.length - 1], special: false };
}
