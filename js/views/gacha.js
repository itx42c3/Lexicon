// ガチャ画面：チケットでアイテムを引く
import { state, ownedIds } from "../state.js";
import { activeGachaEvents, specialThemeForEvent, gachaPool, gachaOdds } from "../logic.js";
import { $, $$, esc, fmt, onActions } from "../ui.js";
import { startDraw, isPulling, resetDraw } from "./draw.js";

const rarity = item => esc(item.rarity || "N");

function mount(root) {
  root.innerHTML = `
    <section class="card ringed wallet">
      <div><span class="muted">持っているチケット</span><div class="big-score"><span id="tickets">0</span><small>枚</small></div></div>
      <p id="hint"></p>
    </section>
    <div id="ticket-body">
      <div id="limited-list"></div>
      <section class="panel">
        <h2>通常ガチャ</h2>
        <div class="pull-buttons">
          <button class="btn btn-primary btn-big" data-action="pull" data-count="1">1回引く<small>チケット1枚</small></button>
          <button class="btn btn-big" data-action="pull" data-count="10">10連<small>チケット10枚</small></button>
        </div>
        <p class="muted">新しいアイテムは+100pt、持っているものは+30ptになります。URは全体で1%です。</p>
        <a class="btn btn-block" href="#/home" id="earn" hidden>単語学習でチケットを集める</a>
      </section>
      <section class="panel">
        <p id="collection"></p>
        <progress id="collection-bar" max="1" value="0"></progress>
        <details>
          <summary>提供割合（通常ガチャ）</summary>
          <ul class="rows" id="odds"></ul>
          <p class="muted">行動報酬の称号と管理者専用称号はガチャでは出ません。URは全種類合計で1%です。</p>
        </details>
      </section>
    </div>`;

  onActions(root, {
    pull: el => startDraw({ count: Number(el.dataset.count), limited: !!el.dataset.limited, eventId: el.dataset.eventId || null })
  });
}

function update(root) {
  const p = state.profile;
  if (!p) return;
  const ready = state.master === "ready";
  const tickets = p.tickets ?? 0;
  const tEl = $("#tickets", root);
  if (tEl) tEl.textContent = fmt(tickets);
  const hint = $("#hint", root);
  if (hint) hint.textContent = !ready
    ? (state.master === "error" ? "データを読み込めませんでした。再読み込みしてください。" : "読み込み中…")
    : tickets >= 10 ? "10連が引けます。"
    : tickets > 0 ? `10連まであと${10 - tickets}枚です。`
    : "単語学習で3問以上正解すると1枚もらえます。";

  const date = v => new Date(v).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const limitedList = $("#limited-list", root);
  if (limitedList) limitedList.innerHTML = activeGachaEvents(state.events).map(event => {
    const special = specialThemeForEvent(event, state.items);
    return `
    <section class="panel limited">
      <h2><span class="tag tag-hot">限定</span> ${esc(event.name || "期間限定ガチャ")}</h2>
      <p class="muted">${date(event.startAt)} 〜 ${date(event.endAt)}</p>
      <p>${special ? `URは全体で1%、そのうち「${esc(special.name)}」が0.5%です。` : "URは全体で1%です。"}</p>
      <div class="pull-buttons">
        <button class="btn btn-primary btn-big" data-action="pull" data-count="1" data-limited="1" data-event-id="${esc(event.id)}">1回引く<small>チケット1枚</small></button>
        <button class="btn btn-big" data-action="pull" data-count="10" data-limited="1" data-event-id="${esc(event.id)}">10連<small>チケット10枚</small></button>
      </div>
    </section>`;
  }).join("");
  $$("[data-action=pull]", root).forEach(b => { b.disabled = !ready || isPulling() || tickets < Number(b.dataset.count); });
  const earn = $("#earn", root);
  if (earn) earn.hidden = tickets > 0;

  const pool = gachaPool(state.items);
  const owned = ownedIds();
  const have = pool.filter(i => owned.has(i.id)).length;
  const odds = gachaOdds(state.items, null);
  const col = $("#collection", root);
  if (col) col.textContent = ready ? `集めたアイテム ${have} / ${pool.length}` : "";
  const bar = $("#collection-bar", root);
  if (bar) { bar.max = pool.length || 1; bar.value = have; }
  const oddsEl = $("#odds", root);
  if (oddsEl) oddsEl.innerHTML = [...pool].sort((a, b) => (odds.get(b.id) || 0) - (odds.get(a.id) || 0)).map(i => `
    <li>
      <span><span class="tag rarity-${rarity(i)}">${rarity(i)}</span> ${esc(i.name)} ${owned.has(i.id) ? `<span class="muted">所持済み</span>` : ""}</span>
      <span class="num">${((odds.get(i.id) || 0) * 100).toFixed(2)}%</span>
    </li>`).join("");
}

export default {
  mount, update,
  reset: resetDraw
};
