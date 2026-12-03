// ガチャ画面
import { state, ownedIds } from "../state.js";
import { activeGachaEvent, specialThemeForEvent, normalPool, drawWeightOf, drawGachaItem } from "../logic.js";
import { spendTicketsOnDraws, equip, grantMilestones } from "../data.js";
import { $, $$, esc, fmt, toast, busy, onActions } from "../ui.js";

let results = [];
let bonus = 0;
let pulling = false;
let clock = null;
let fresh = false; // 引いた直後だけ登場演出を出す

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

    <div id="results" aria-live="polite"></div>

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
    pull: el => pull(root, Number(el.dataset.count), !!el.dataset.limited),
    equip: el => {
      const item = state.items.find(i => i.id === el.dataset.id);
      if (item) busy(el, () => equip(item), "装備を保存できませんでした");
    }
  });
  fresh = false;
  clock = setInterval(() => update(root), 30000); // 開催期間の開始・終了を反映する
}

async function pull(root, count, limited) {
  if (pulling || state.master !== "ready") return;
  const event = limited ? activeGachaEvent(state.events) : null;
  if (limited && !event) {
    toast("期間限定ガチャは開催期間中のみ引けます。", "error");
    return update(root);
  }
  if ((state.profile.tickets ?? 0) < count) return;
  const draws = Array.from({ length: count }, () => drawGachaItem(state.items, event)).filter(d => d.item);
  if (!draws.length) return;

  pulling = true;
  results = [];
  update(root);
  $("#results").innerHTML = `<p class="drawing">抽選中…</p>`;
  try {
    const saved = await spendTicketsOnDraws(draws);
    results = saved.results || [];
    bonus = saved.bonusTotal || 0;
    fresh = true;
    if (saved.short) toast("チケットが足りません。残り枚数を更新しました。", "error");
  } catch (err) {
    toast(`ガチャを引けませんでした：${err.message}`, "error");
  } finally {
    pulling = false;
  }
  if (root.isConnected && state.profile) {
    update(root);
    $("#results", root).scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  const granted = await grantMilestones();
  if (granted.length) toast(`称号を獲得しました：${granted.map(i => i.title).join("、")}`);
}

function resultHtml() {
  if (!results.length) return "";
  const p = state.profile;
  const news = results.filter(r => !r.isDuplicate).length;
  return `
    <h2>結果 <span class="muted">新規${news}個、ボーナス+${fmt(bonus)} pt</span></h2>
    <div class="draws ${results.length === 1 ? "single" : ""} ${fresh ? "fresh" : ""}">
      ${results.map((r, i) => {
        const isTitle = r.item.type === "title";
        const on = isTitle ? p.equippedTitle === r.item.title : p.equippedTheme === r.item.theme;
        return `
          <article class="draw rarity-${rarity(r.item)} ${r.special ? "special-hit" : ""}" style="--i:${i}">
            <div><span class="tag rarity-${rarity(r.item)}">${rarity(r.item)}</span> <span class="muted">${isTitle ? "称号" : "テーマ"}</span></div>
            ${r.special ? `<strong class="special-label">特別テーマ当選（1%）</strong>` : ""}
            <h3>${esc(r.item.name)}</h3>
            <p class="${r.isDuplicate ? "muted" : "good"}">${r.isDuplicate ? "所持済み" : "NEW"} +${r.bonus} pt</p>
            <button class="btn btn-small" data-action="equip" data-id="${esc(r.item.id)}" ${on ? "disabled" : ""}>${on ? "装備中" : "装備する"}</button>
          </article>`;
      }).join("")}
    </div>`;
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
  $$("[data-action=pull]", root).forEach(b => { b.disabled = !ready || pulling || tickets < Number(b.dataset.count); });
  $("#earn", root).hidden = tickets > 0;

  if (!pulling) {
    $("#results", root).innerHTML = resultHtml();
    fresh = false;
  }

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
  unmount() { clearInterval(clock); results = []; },
  reset() { results = []; pulling = false; }
};
