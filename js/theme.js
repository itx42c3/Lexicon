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

// URテーマは、専用のネームプレートと動く背景を持つ
//   fx:   背景アニメーションの種類と個数（css/effects.css の .fx-◯◯）
//   vars: 背景アニメーションの色（--fx1〜3 など。省略した種類は既定色）
//   x:    true なら css/effects.css の .plate-x（変数式プレート）で描く
const LIMITED = {
  aurora: { fx: { ribbon: 4, star: 24 } },
  galaxy: { fx: { nebula: 1, star: 70, meteor: 3 } },
  "royale-gold": { fx: { ray: 1, spark: 34 } },
  sakura: { x: true, fx: { petal: 28, star: 10 }, vars: { "--pt1": "#fff1f7", "--pt2": "#f472b6", "--fx3": "#fbcfe8" } },
  "deep-sea": { x: true, fx: { ribbon: 3, bubble: 30, star: 16 }, vars: { "--fx1": "#0ea5e9", "--fx2": "#22d3ee", "--fx3": "#67e8f9" } },
  momiji: { x: true, fx: { leaf: 24, ray: 1 }, vars: { "--lf1": "#dc2626", "--lf2": "#f59e0b", "--ray": "rgba(249, 115, 22, .22)" } },
  snowfield: { x: true, fx: { snow: 70, star: 12 }, vars: { "--fx3": "#7dd3fc" } },
  stardust: { x: true, fx: { star: 90, meteor: 4, spark: 14 }, vars: { "--fx3": "#fbbf24", "--sp1": "#fff7cc", "--sp2": "#fbbf24", "--sp3": "#a855f7" } },
  theme_obsidian: { x: true, fx: { ray: 1, spark: 16, glint: 14 }, vars: { "--ray": "rgba(201, 162, 39, .2)", "--sp1": "#fff2b3", "--sp2": "#c9a227", "--sp3": "#7a5f0a" } },
  theme_midnight_rose: { x: true, fx: { petal: 18, ribbon: 2, star: 10 }, vars: { "--pt1": "#fda4af", "--pt2": "#be123c", "--fx1": "#e11d48", "--fx2": "#9f1239", "--fx3": "#fb7185" } },
  theme_royal_sapphire: { x: true, fx: { nebula: 1, star: 60, meteor: 2, glint: 10 }, vars: { "--n1": "#1d4ed8", "--n2": "#d4af37", "--n3": "#1e3a8a", "--fx3": "#93c5fd" } },
  theme_emerald_palace: { x: true, fx: { ray: 1, spark: 26, glint: 10 }, vars: { "--ray": "rgba(52, 211, 153, .22)", "--sp1": "#d1fae5", "--sp2": "#c9a227", "--sp3": "#065f46" } },
  theme_amethyst_night: { x: true, fx: { nebula: 1, gem: 22, star: 40 }, vars: { "--n1": "#7e22ce", "--n2": "#c026d3", "--n3": "#4c1d95", "--gm1": "#f3e8ff", "--gm2": "#a855f7", "--fx3": "#d8b4fe" } },
  theme_black_pearl: { x: true, fx: { ribbon: 2, bubble: 14, star: 20 }, vars: { "--fx1": "#cbd5e1", "--fx2": "#8e9aaf", "--fx3": "#e2e8f0", "--bb": "rgba(226, 232, 240, .55)" } },
  theme_solar_eclipse: { x: true, fx: { corona: 1, spark: 18, ray: 1 }, vars: { "--ray": "rgba(245, 158, 11, .16)", "--sp1": "#fff7cc", "--sp2": "#f59e0b", "--sp3": "#b45309" } },
  theme_dragon_jade: { x: true, fx: { ribbon: 3, spark: 20, star: 14 }, vars: { "--fx1": "#16a34a", "--fx2": "#34d399", "--fx3": "#e0b64f", "--sp1": "#fff3c4", "--sp2": "#e0b64f", "--sp3": "#166534" } },
  theme_velvet_wine: { x: true, fx: { petal: 16, ribbon: 3, star: 12 }, vars: { "--pt1": "#f9a8d4", "--pt2": "#9d174d", "--fx1": "#be185d", "--fx2": "#831843", "--fx3": "#f9a8d4" } },
  theme_polar_light: { x: true, fx: { ribbon: 5, star: 50 }, vars: { "--fx1": "#34d399", "--fx2": "#22d3ee", "--fx3": "#a78bfa" } },
  theme_el_dorado: { x: true, fx: { ray: 1, spark: 48, glint: 12 }, vars: { "--ray": "rgba(245, 179, 1, .26)", "--sp1": "#fff8d6", "--sp2": "#f5b301", "--sp3": "#92600a" } },
  theme_moonlit_silver: { x: true, fx: { moon: 1, ribbon: 2, star: 50 }, vars: { "--fx1": "#aebfe0", "--fx2": "#c0cbe8", "--fx3": "#e6ecff" } }
};

// 一覧にない新しいURテーマも、テーマの色から自動でプレートと背景を作る
const FALLBACK_FX = { star: 36, spark: 12 };
const urItem = theme => { const i = themeItem(theme); return i?.rarity === "UR" ? i : null; };

function fallbackVars(item) {
  const c = item.colors || {};
  const a = safeColor(c.accent, "#a78bfa");
  return {
    "--pl-fg": safeColor(c.text, "#ffffff"), "--pl-in1": safeColor(c.surface, "#1e1b4b"), "--pl-in2": safeColor(c.surfaceAlt, "#312e81"),
    "--pl-edge": `${a},#ffffff,${a}`, "--pl-glow": a, "--pl-ic": a, "--pl-icon": '"✦"',
    "--fx3": a, "--sp1": "#ffffff", "--sp2": a, "--sp3": safeColor(c.border, a)
  };
}

const styleOf = vars => Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(";");

export function nameBand(name, theme) {
  if (Object.hasOwn(LIMITED, theme)) {
    const cls = LIMITED[theme].x ? "plate plate-x" : "plate";
    return `<span class="name-band ${cls} plate-${theme}"><span>${esc(name)}</span></span>`;
  }
  const ur = urItem(theme);
  if (ur) return `<span class="name-band plate plate-x" style="${styleOf(fallbackVars(ur))}"><span>${esc(name)}</span></span>`;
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
  const conf = Object.hasOwn(LIMITED, theme) ? LIMITED[theme] : null;
  const ur = conf ? null : urItem(theme);
  const fx = conf ? conf.fx : ur ? FALLBACK_FX : null;
  if (layer?.dataset.fx === theme) return;
  layer?.remove();
  if (!fx) return;
  layer = document.createElement("div");
  layer.id = "theme-fx";
  layer.dataset.fx = theme;
  layer.setAttribute("aria-hidden", "true");
  const vars = conf ? conf.vars : fallbackVars(ur);
  if (vars) layer.style.cssText = styleOf(vars);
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
