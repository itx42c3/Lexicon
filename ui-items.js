// ============================================================
// UIアイテム（テーマ／称号）の定義 — 追加・変更はこのファイルだけ
// ============================================================
// 形式（1アイテム = 1オブジェクト）:
//   共通:  id（一意な文字列）, name（表示名）, rarity（テーマは "N" | "R" | "SR"、
//           称号は "N" | "R" | "SR" | "SSR" | "UR" の5段階）
//   テーマ: type: "theme", theme: テーマ名
//           → css/themes.css に body[data-theme="テーマ名"] の色定義が必要
//   称号:  type: "title", title: 称号の文字列
//
// テーマの増やし方:
//   1. css/themes.css に body[data-theme="新しいテーマ名"] { --bg: ...; } を追加
//   2. ここに { id, type: "theme", theme: "新しいテーマ名", name, rarity } を1行追加
// 称号の増やし方:
//   1. ここに { id, type: "title", title: "新しい称号", name, rarity } を1行追加するだけ
//
// ※ Firestore の uiItems コレクションに同じ id がある場合はそちらが優先され、
//   ここにしかないアイテムも自動で使われます（マージされます）。
// ※ "default"（標準テーマ）と "title_default"（初期称号）は全員が最初から所持します。

export const UI_ITEMS = [
  // テーマ
  { id: "default", type: "theme", theme: "default", name: "スタンダード・ライト", rarity: "N" },
  { id: "washi", type: "theme", theme: "washi", name: "京和紙テーマ", rarity: "R" },
  { id: "chalkboard", type: "theme", theme: "chalkboard", name: "教室の黒板テーマ", rarity: "R" },
  { id: "cyber", type: "theme", theme: "cyber", name: "サイバーネオンテーマ", rarity: "SR" },

  // 称号（レア度は5段階：N／R／SR／SSR／UR）
  { id: "title_default", type: "title", title: "見習い単語ハンター", name: "称号：見習い単語ハンター", rarity: "N" },
  { id: "title_master", type: "title", title: "単語の達人", name: "称号：単語の達人", rarity: "SSR" },
  // 管理者専用称号（adminOnly: ガチャでは排出されず、管理者アカウントに自動付与される）
  // 「元開発者」は itx42c3@gmail.com 専用（state.js の ownedIds で付与）
  { id: "title_developer", type: "title", title: "開発者", name: "称号：開発者", rarity: "UR", adminOnly: true },
  { id: "title_former_developer", type: "title", title: "元開発者", name: "称号：元開発者", rarity: "N", adminOnly: true },

  // 行動報酬の称号（rewardOnly: ガチャでは排出されず、マイルストーン達成で自動付与）
  // reward: { kind: "clears" | "score" | "battles", threshold: 達成条件 }
  // レア度は達成難易度に応じて配分（難しいものほど上位）
  { id: "reward_clears10", type: "title", title: "駆け出しハンター", name: "称号：駆け出しハンター（クリア10回報酬）", rarity: "N", rewardOnly: true, reward: { kind: "clears", threshold: 10 } },
  { id: "reward_clears30", type: "title", title: "熟練ハンター", name: "称号：熟練ハンター（クリア30回報酬）", rarity: "SR", rewardOnly: true, reward: { kind: "clears", threshold: 30 } },
  { id: "reward_clears50", type: "title", title: "レジェンドハンター", name: "称号：レジェンドハンター（クリア50回報酬）", rarity: "SSR", rewardOnly: true, reward: { kind: "clears", threshold: 50 } },
  { id: "reward_clears100", type: "title", title: "不滅のレジェンド", name: "称号：不滅のレジェンド（クリア100回報酬）", rarity: "UR", rewardOnly: true, reward: { kind: "clears", threshold: 100 } },
  { id: "reward_score5000", type: "title", title: "スコア職人", name: "称号：スコア職人（累計5000pt報酬）", rarity: "R", rewardOnly: true, reward: { kind: "score", threshold: 5000 } },
  { id: "reward_score20000", type: "title", title: "スコア王", name: "称号：スコア王（累計20000pt報酬）", rarity: "SR", rewardOnly: true, reward: { kind: "score", threshold: 20000 } },
  { id: "reward_battles10", type: "title", title: "対戦ファイター", name: "称号：対戦ファイター（対戦10回報酬）", rarity: "R", rewardOnly: true, reward: { kind: "battles", threshold: 10 } },
  { id: "reward_battles30", type: "title", title: "対戦マスター", name: "称号：対戦マスター（対戦30回報酬）", rarity: "SSR", rewardOnly: true, reward: { kind: "battles", threshold: 30 } },

  // 期間限定ガチャ専用の特別テーマ（limitedOnly: 通常ガチャでは排出されない。
  // 色だけでなくフォント・背景・角丸も変わる。CSSは css/themes.css の body[data-theme="..."] で定義）
  { id: "theme_aurora", type: "theme", theme: "aurora", name: "オーロラテーマ（限定）", rarity: "UR", limitedOnly: true, special: true },
  { id: "theme_galaxy", type: "theme", theme: "galaxy", name: "銀河テーマ（限定）", rarity: "UR", limitedOnly: true, special: true },
  { id: "theme_royale_gold", type: "theme", theme: "royale-gold", name: "黄金テーマ（限定）", rarity: "UR", limitedOnly: true, special: true }
];

// 全員が最初から所持しているアイテムの id
export const STARTER_ITEM_IDS = ["default", "title_default"];
