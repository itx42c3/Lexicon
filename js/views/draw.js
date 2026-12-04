// ガチャの抽選画面（全画面）：チャージ → 1つずつ開封 → 結果一覧
import { state, emit } from "../state.js";
import { activeGachaEvent, activeGachaEvents, drawGachaItem } from "../logic.js";
import { spendTicketsOnDraws, equip, grantMilestones } from "../data.js";
import { nameBand, titleBand } from "../theme.js";
import { $, $$, esc, fmt, toast, busy, onActions } from "../ui.js";

const RANK = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };
const CHARGE_MS = 1800;

let draw = null;      // { count, limited, phase, results, bonus, index }
let pulling = false;
let rootEl = null;
let shownAt = 0;

export const drawSession = () => draw;
export const isPulling = () => pulling;
export function endDraw() {
  draw = null;
}
export function resetDraw() {
  endDraw();
  pulling = false;
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const rarity = item => (Object.hasOwn(RANK, item.rarity) ? item.rarity : "N");
// 演出の段階：0〜4はレア度、5は特別テーマ
const tier = r => (r.special ? 5 : RANK[rarity(r.item)]);

// チケットを使って抽選し、抽選画面へ移る。結果は演出の前に保存される
export function startDraw({ count, limited, eventId = null }) {
  if (pulling || state.master !== "ready") return;
  // 複数同時開催に対応：eventId で指定された開催中イベントを使う（未指定なら先頭の開催中イベント）
  const event = !limited ? null
    : activeGachaEvents(state.events).find(ev => ev.id === eventId) || activeGachaEvent(state.events);
  if (limited && !event) return toast("期間限定ガチャは開催期間中のみ引けます。", "error");
  if ((state.profile.tickets ?? 0) < count) return toast("チケットが足りません。", "error");
  const draws = Array.from({ length: count }, () => drawGachaItem(state.items, event)).filter(d => d.item);
  if (!draws.length) return;

  endDraw();
  const current = draw = { count, limited, eventId: event?.id || null, phase: "charge", results: null, bonus: 0, index: 0, ready: false };
  pulling = true;
  if (location.hash !== "#/draw") location.hash = "#/draw";
  else render();
  run(current, draws);
}

async function run(current, draws) {
  const wait = new Promise(resolve => setTimeout(resolve, reducedMotion() ? 0 : CHARGE_MS));
  let saved = null, error = null;
  try {
    saved = await spendTicketsOnDraws(draws);
  } catch (err) {
    error = err;
  }
  pulling = false;
  emit();
  await wait;

  if (error || saved.short) {
    toast(error ? `ガチャを引けませんでした：${error.message}` : "チケットが足りません。残り枚数を更新しました。", "error");
    if (draw === current) location.hash = "#/gacha";
    return;
  }
  const granted = await grantMilestones();
  if (granted.length) toast(`称号を獲得しました：${granted.map(i => i.title).join("、")}`);
  if (draw !== current) return;
  Object.assign(current, { results: saved.results, bonus: saved.bonusTotal, ready: true });
  render();
}

const particles = n => Array.from({ length: n }, (_, i) => {
  const angle = (360 / n) * i + Math.random() * 20;
  const dist = 90 + Math.random() * 150;
  return `<i style="--a:${angle}deg;--d:${dist}px;--t:${Math.random() * .25}s;--h:${Math.round(Math.random() * 360)}"></i>`;
}).join("");

function preview(item) {
  if (item.type === "title") return titleBand(item.title);
  return nameBand(state.profile?.nickname || "プレイヤー", item.theme);
}

function equipButton(item) {
  const p = state.profile;
  const on = item.type === "title" ? p.equippedTitle === item.title : p.equippedTheme === item.theme;
  return `<button class="btn btn-small" data-action="equip" data-id="${esc(item.id)}" ${on ? "disabled" : ""}>${on ? "装備中" : "装備する"}</button>`;
}

function chargeHtml() {
  // 保存が終わったら、いちばん良い景品の色に変わって開けられるようになる
  const best = draw.ready ? Math.max(...draw.results.map(tier)) : 0;
  return `
    <div class="stage charge tier-${best} ${draw.ready ? "ready" : ""}">
      <div class="rays" aria-hidden="true"></div>
      <button class="orb" data-action="open" aria-label="開ける" ${draw.ready ? "" : "disabled"}><span></span></button>
      <p class="stage-msg" role="status">${!draw.ready ? "抽選中…" : best >= 3 ? "ただならぬ気配… タップで開ける" : "タップで開ける"}</p>
    </div>`;
}

function revealHtml() {
  const r = draw.results[draw.index];
  const t = tier(r);
  const last = draw.index >= draw.results.length - 1;
  return `
    <div class="stage reveal tier-${t}">
      <div class="flash" aria-hidden="true"></div>
      <div class="rays" aria-hidden="true"></div>
      <div class="burst" aria-hidden="true">${particles([10, 14, 24, 36, 52, 70][t])}</div>
      <article class="prize rarity-${rarity(r.item)}" aria-live="polite">
        ${r.special ? `<strong class="special-label">特別テーマ当選（1%）</strong>` : ""}
        <div class="prize-rarity">${rarity(r.item)}</div>
        <span class="muted">${r.item.type === "title" ? "称号" : "テーマ"}</span>
        <h2>${esc(r.item.name)}</h2>
        <div class="who">${preview(r.item)}</div>
        <p class="${r.isDuplicate ? "muted" : "good"}">${r.isDuplicate ? "所持済み" : "NEW"} +${r.bonus} pt</p>
      </article>
      <div class="stage-actions">
        <button class="btn btn-primary btn-big" data-action="next">${last ? "結果を見る" : `次へ（${draw.index + 1} / ${draw.results.length}）`}</button>
        ${last ? "" : `<button class="link" data-action="skip">まとめて表示</button>`}
      </div>
    </div>`;
}

function summaryHtml() {
  const news = draw.results.filter(r => !r.isDuplicate).length;
  const tickets = state.profile.tickets ?? 0;
  const event = draw.limited
    ? activeGachaEvents(state.events).find(ev => ev.id === draw.eventId) || activeGachaEvent(state.events)
    : null;
  const canAgain = !pulling && tickets >= draw.count && (!draw.limited || event);
  return `
    <div class="summary">
      <h1>結果</h1>
      <p class="muted">新規${news}個、ボーナス+${fmt(draw.bonus)} pt</p>
      <div class="draws ${draw.results.length === 1 ? "single" : ""}">
        ${draw.results.map((r, i) => `
          <article class="draw rarity-${rarity(r.item)} ${r.special ? "special-hit" : ""}" style="--i:${i}">
            <div><span class="tag rarity-${rarity(r.item)}">${rarity(r.item)}</span> <span class="muted">${r.item.type === "title" ? "称号" : "テーマ"}</span></div>
            ${r.special ? `<strong class="special-label">特別テーマ当選（1%）</strong>` : ""}
            <h3>${esc(r.item.name)}</h3>
            <p class="${r.isDuplicate ? "muted" : "good"}">${r.isDuplicate ? "所持済み" : "NEW"} +${r.bonus} pt</p>
            ${equipButton(r.item)}
          </article>`).join("")}
      </div>
      <div class="actions">
        <button class="btn btn-primary btn-big" data-action="again" ${canAgain ? "" : "disabled"}>もう一度${draw.count > 1 ? `${draw.count}連` : "引く"}（残り${fmt(tickets)}枚）</button>
        <a class="btn btn-big" href="#/gacha">ガチャに戻る</a>
      </div>
    </div>`;
}

function render() {
  if (!rootEl || !draw) return;
  shownAt = performance.now();
  rootEl.innerHTML = draw.phase === "charge" ? chargeHtml() : draw.phase === "reveal" ? revealHtml() : summaryHtml();
  const focus = $(draw.phase === "charge" ? ".orb:not(:disabled)" : "[data-action=next]", rootEl);
  focus?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function mount(root) {
  rootEl = root;
  onActions(root, {
    open: () => { if (draw.ready) { draw.phase = "reveal"; render(); } },
    next: () => {
      // 連打で演出を飛ばしてしまわないようにする
      if (performance.now() - shownAt < 350) return;
      if (draw.index < draw.results.length - 1) draw.index++;
      else draw.phase = "summary";
      render();
    },
    skip: () => { draw.phase = "summary"; render(); },
    again: () => startDraw({ count: draw.count, limited: draw.limited, eventId: draw.eventId }),
    equip: el => {
      const item = state.items.find(i => i.id === el.dataset.id);
      if (item) busy(el, () => equip(item), "装備を保存できませんでした");
    }
  });
  render();
}

// 装備やチケット数の変化は結果一覧だけに反映する（演出中は描き直さない）
function update() {
  if (draw?.phase !== "summary" || !rootEl) return;
  const y = window.scrollY;
  rootEl.innerHTML = summaryHtml();
  window.scrollTo(0, y);
}

function unmount() {
  rootEl = null;
}

export default { mount, update, unmount };
