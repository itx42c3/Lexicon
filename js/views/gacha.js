// ガチャ画面
import { state, ownedIds } from "../state.js";
import { activeGachaEvent, specialThemeForEvent, normalPool, drawWeightOf, drawGachaItem } from "../logic.js";
import { $, $$, esc, fmt, onActions } from "../ui.js";
import { startDraw, isPulling, resetDraw } from "./draw.js";

let clock = null;

const rarity = item => esc(item.rarity || "N");

function mount(root) {
  root.innerHTML = `
    <section class="card ringed wallet">
      <div><span class="muted">持っているチケット</span><div class="big-score"><span id="tickets">0</span><small>枚</small></div></div>
      <p id="hint"></p>
    </section>

    <section class="panel limited" id="limited" hidden>
      <h2><span class="tag tag-hot">限定</span> <span id="ev-name"></span></h2>
      <p class="muted" id="ev-period"></p>
      <p id="ev-special"></p>
      <div class="pull-buttons">
        <button class="btn btn-primary btn-big" data-action="pull" data-count="1" data-limited="1">1回引く<small>チケット1枚</small></button>
        <button class="btn btn-big" data-action="pull" data-count="10" data-limited="1">10連<small>チケット10枚</small></button>
      </div>
    </section>

    <section class="panel">
      <h2>通常ガチャ</h2>
      <div class="pull-buttons">
        <button class="btn btn-primary btn-big" data-action="pull" data-count="1">1回引く<small>チケット1枚</small></button>
        <button class="btn btn-big" data-action="pull" data-count="10">10連<small>チケット10枚</small></button>
      </div>
      <p class="muted">新しいアイテムは+100pt、持っているものは+30ptになります。</p>
      <a class="btn btn-block" href="#/home" id="earn" hidden>単語学習でチケットを集める</a>
    </section>

    <section class="panel">
      <p id="collection"></p>
      <progress id="collection-bar" max="1" value="0"></progress>
      <details>
        <summary>提供割合（通常ガチャ）</summary>
        <ul class="rows" id="odds"></ul>
        <p class="muted">行動報酬の称号はガチャでは出ません。</p>
      </details>
    </section>`;

  onActions(root, {
    pull: el => startDraw({ count: Number(el.dataset.count), limited: !!el.dataset.limited })
  });
  clock = setInterval(() => update(root), 30000); // 開催期間の開始・終了を反映する
}

function update(root) {
  const p = state.profile;
  if (!p) return;
  const ready = state.master === "ready";
  const tickets = p.tickets ?? 0;
  $("#tickets", root).textContent = fmt(tickets);
  $("#hint", root).textContent = !ready
    ? (state.master === "error" ? "データを読み込めませんでした。再読み込みしてください。" : "読み込み中…")
    : tickets >= 10 ? "10連が引けます。"
    : tickets > 0 ? `10連まであと${10 - tickets}枚です。`
    : "単語学習で3問以上正解すると1枚もらえます。";

  const event = activeGachaEvent(state.events);
  $("#limited", root).hidden = !event;
  if (event) {
    const date = v => new Date(v).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
    const special = specialThemeForEvent(event, state.items);
    $("#ev-name", root).textContent = event.name || "期間限定ガチャ";
    $("#ev-period", root).textContent = `${date(event.startAt)} 〜 ${date(event.endAt)}`;
    $("#ev-special", root).textContent = special
      ? `1%で「${special.name}」が出ます。`
      : "1%で色以外も変わる特別テーマが出ます。";
  }
  $$("[data-action=pull]", root).forEach(b => { b.disabled = !ready || isPulling() || tickets < Number(b.dataset.count); });
  $("#earn", root).hidden = tickets > 0;

  const pool = normalPool(state.items);
  const owned = ownedIds();
  const have = pool.filter(i => owned.has(i.id)).length;
  const total = pool.reduce((s, i) => s + drawWeightOf(i), 0);
  $("#collection", root).textContent = ready ? `集めたアイテム ${have} / ${pool.length}` : "";
  const bar = $("#collection-bar", root);
  bar.max = pool.length || 1;
  bar.value = have;
  $("#odds", root).innerHTML = [...pool].sort((a, b) => drawWeightOf(b) - drawWeightOf(a)).map(i => `
    <li>
      <span><span class="tag rarity-${rarity(i)}">${rarity(i)}</span> ${esc(i.name)} ${owned.has(i.id) ? `<span class="muted">所持済み</span>` : ""}</span>
      <span class="num">${(drawWeightOf(i) / total * 100).toFixed(1)}%</span>
    </li>`).join("");
}

export default {
  mount, update,
  unmount() { clearInterval(clock); },
  reset: resetDraw
};
