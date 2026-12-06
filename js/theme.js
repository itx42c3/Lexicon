// 着せ替えテーマの適用と、名前・称号の背景帯
import { state, prefs } from "./state.js";
import { DEFAULT_TITLE, titleRarityOf } from "./logic.js";
import { esc, safeColor } from "./ui.js";

const VAR_KEYS = [
  ["bg", "--bg"], ["surface", "--surface"], ["surfaceAlt", "--surface-alt"],
  ["text", "--text"], ["muted", "--muted"], ["accent", "--accent"],
  ["accentText", "--accent-text"], ["border", "--border"]
];
// 組み込みテーマの代表色（名前の帯とテーマ見本に使う）
const BUILTIN = {
  default: { bg: "#e6ebf8", text: "#17213a", accent: "#2b50d8" },
  washi: { bg: "#efe7d6", text: "#2c241b", accent: "#b45309" },
  chalkboard: { bg: "#284936", text: "#f8fafc", accent: "#facc15" },
  cyber: { bg: "#1e293b", text: "#e2e8f0", accent: "#06b6d4" },
  aurora: { bg: "#123524", text: "#f0fdf4", accent: "#34d399" },
  galaxy: { bg: "#1e1b4b", text: "#ede9fe", accent: "#a78bfa" },
  "royale-gold": { bg: "#fde68a", text: "#451a03", accent: "#b45309" }
};

const themeItem = name => state.items.find(i => i.type === "theme" && i.theme === name);

export function bandColors(name) {
  if (BUILTIN[name]) return BUILTIN[name];
  const c = themeItem(name)?.colors;
  if (!c) return BUILTIN.default;
  return { bg: safeColor(c.accent, "#e6ebf8"), text: safeColor(c.accentText, "#ffffff"), accent: safeColor(c.accent, "#999999") };
}

// 期間限定テーマは、専用のネームプレートと動く背景を持つ
const LIMITED = {
  aurora: { fx: { ribbon: 4, star: 24 } },
  galaxy: { fx: { nebula: 1, star: 70, meteor: 3 } },
  "royale-gold": { fx: { ray: 1, spark: 34 } }
};

export function nameBand(name, theme) {
  if (Object.hasOwn(LIMITED, theme)) return `<span class="name-band plate plate-${theme}"><span>${esc(name)}</span></span>`;
  const b = bandColors(theme || "default");
  return `<span class="name-band" style="background:${b.bg};color:${b.text};border-color:${b.accent}">${esc(name)}</span>`;
}

export function titleBand(title) {
  const text = title || DEFAULT_TITLE;
  const item = state.items.find(i => i.type === "title" && i.title === text);
  return `<span class="title-band rarity-${titleRarityOf(item)}">${esc(text)}</span>`;
}

const isDark = hex => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 128;
};

// 背景アニメーション。テーマが変わったときだけ作り直す
function setBackdrop(theme) {
  let layer = document.getElementById("theme-fx");
  const fx = Object.hasOwn(LIMITED, theme) ? LIMITED[theme].fx : null;
  if (layer?.dataset.fx === theme) return;
  layer?.remove();
  if (!fx) return;
  layer = document.createElement("div");
  layer.id = "theme-fx";
  layer.dataset.fx = theme;
  layer.setAttribute("aria-hidden", "true");
  const rand = () => Math.random().toFixed(3);
  layer.innerHTML = Object.entries(fx).map(([kind, n]) => Array.from({ length: n }, (_, i) =>
    `<i class="fx-${kind}" style="--i:${i};--x:${rand()};--y:${rand()};--r:${rand()}"></i>`).join("")).join("");
  document.body.prepend(layer);
}

function setTheme(theme, colors) {
  const body = document.body;
  setBackdrop(theme);
  body.dataset.theme = theme;
  for (const [, v] of VAR_KEYS) body.style.removeProperty(v);
  body.style.removeProperty("color-scheme");
  if (colors) {
    for (const [key, v] of VAR_KEYS) if (colors[key]) body.style.setProperty(v, colors[key]);
    if (isDark(colors.bg)) body.style.setProperty("color-scheme", "dark");
  }
  // ブラウザのアドレスバー／ステータスバーの色を、装備中のテーマに合わせる
  const meta = document.querySelector('meta[name="theme-color"]');
  const surface = getComputedStyle(body).getPropertyValue("--surface").trim();
  if (meta && surface) meta.content = surface;
}

export function applyTheme() {
  const theme = state.profile?.equippedTheme || "default";
  const item = themeItem(theme);
  // カスタムテーマの色がまだ分からないうちは、前回のキャッシュ表示を保つ
  if (!item && !BUILTIN[theme]) return;
  setTheme(theme, item?.colors);
  prefs.set("theme-cache", { theme, colors: item?.colors || null });
}

export function resetTheme() {
  setTheme("default");
  prefs.set("theme-cache", null);
}
