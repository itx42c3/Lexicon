// ============================================================
// UIアイテム（テーマ／称号）の定義 — 追加・変更はこのファイルだけ
// ============================================================
// 形式（1アイテム = 1オブジェクト）:
//   共通:  id（一意な文字列）, name（表示名）, rarity（"N" | "R" | "SR"）
//   テーマ: type: "theme", theme: テーマ名
//           → style.css に body[data-theme="テーマ名"] の色定義が必要
//   称号:  type: "title", title: 称号の文字列
//
// テーマの増やし方:
//   1. style.css に body[data-theme="新しいテーマ名"] { --bg: ...; } を追加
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

  // 称号
  { id: "title_default", type: "title", title: "見習い単語ハンター", name: "称号：見習い単語ハンター", rarity: "N" },
  { id: "title_master", type: "title", title: "単語の達人", name: "称号：単語の達人", rarity: "SR" }
];

// 全員が最初から所持しているアイテムの id
export const STARTER_ITEM_IDS = ["default", "title_default"];
