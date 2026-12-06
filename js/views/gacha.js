// チケット画面（旧ガチャ画面）：最初に「ガチャ」「投資」を選び、それぞれのメニューを表示する
import { state, ownedIds } from "../state.js";
import { activeGachaEvents, specialThemeForEvent, gachaPool, gachaOdds, investmentPayout, INVEST_KINDS } from "../logic.js";
import { createInvestment, listMyInvestments, settleInvestment, gachaPlaysLast12h, scoreTotalLast72h } from "../data.js";
import { $, $$, esc, fmt, toast, busy, onActions } from "../ui.js";
import { startDraw, isPulling, resetDraw } from "./draw.js";

let clock = null;
let section = "select"; // "select" | "gacha" | "invest"
let investData = { current: null, list: [] };

const rarity = item => esc(item.rarity || "N");
const kindLabel = k => INVEST_KINDS[k] || k;

function mount(root) {
  root.innerHTML = `
    <section class="card ringed wallet">
      <div><span class="muted">持っているチケット</span><div class="big-score"><span id="tickets">0</span><small>枚</small></div></div>
      <p id="hint"></p>
    </section>
    <div id="ticket-body"></div>`;

  onActions(root, {
    pull: el => startDraw({ count: Number(el.dataset.count), limited: !!el.dataset.limited, eventId: el.dataset.eventId || null }),
    section: el => { section = el.dataset.value; renderSection(root); if (section === "invest") refreshInvest(root); },
    invest: el => busy(el, async () => {
      const amount = Number($("#inv-amount", root)?.value);
      const kind = root.querySelector('input[name="inv-kind"]:checked')?.value || "normal";
      const created = await createInvestment({ amount, kind });
      toast(`チケット${fmt(created.amount)}枚を投資しました（基準スコア合計 ${fmt(created.baseline)}pt）`);
      await refreshInvest(root);
      update(root);
    }, "投資できませんでした"),
    settle: el => busy(el, async () => {
      const inv = investData.list.find(i => i.id === el.dataset.id);
      if (!inv) return;
      const r = await settleInvestment(inv);
      toast(`精算しました：倍率 ${r.ratio.toFixed(2)}倍でチケット${fmt(r.payout)}枚を受け取りました`);
      await refreshInvest(root);
      update(root);
    }, "精算できませんでした"),
    refreshInvest: el => busy(el, () => refreshInvest(root), "更新できませんでした")
  });
  renderSection(root);
  clock = setInterval(() => update(root), 30000);
}

function renderSection(root) {
  const body = $("#ticket-body", root);
  if (!body) return;
  if (section === "select") {
    body.innerHTML = `
      <section class="panel">
        <h2>チケットの使い道を選んでください</h2>
        <div class="pull-buttons">
          <button class="btn btn-primary btn-big" data-action="section" data-value="gacha">ガチャ<small>チケットでアイテムを引く</small></button>
          <button class="btn btn-big" data-action="section" data-value="invest">投資<small>全プレイヤーの獲得スコアで倍率が変わる</small></button>
        </div>
      </section>`;
    return;
  }
  if (section === "invest") {
    body.innerHTML = `
      <p class="back-links"><button class="link" data-action="section" data-value="select">← チケットの使い道に戻る</button></p>
      <section class="panel">
        <h2>チケット投資</h2>
        <p class="muted">チケットを投資すると、その時点の「直近72時間に全プレイヤーが獲得したスコアの合計」が基準（1倍）になります。精算時点の同合計との比率で払い戻しが変わります。いつでも精算できます。</p>
        <p>現在の直近72時間の全プレイヤー獲得スコア合計：<strong id="inv-current">…</strong></p>
        <label class="field">投資する枚数
          <input id="inv-amount" type="number" inputmode="numeric" min="1" step="1" value="1">
        </label>
        <div class="options" role="radiogroup" aria-label="投資の種類">
          <label class="option"><input type="radio" name="inv-kind" value="normal" checked><span>通常<small>倍率そのまま</small></span></label>
          <label class="option"><input type="radio" name="inv-kind" value="double"><span>倍率2倍<small>変動が2倍になる</small></span></label>
          <label class="option"><input type="radio" name="inv-kind" value="inverse"><span>逆変動<small>獲得スコアが下がると増える</small></span></label>
        </div>
        <button class="btn btn-primary btn-big btn-block" data-action="invest">投資する</button>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>投資中</h2><button class="btn btn-small" data-action="refreshInvest">更新</button></div>
        <ul class="rows" id="inv-list"><li class="empty">読み込み中…</li></ul>
      </section>`;
    return;
  }
  // gacha
  body.innerHTML = `
    <p class="back-links"><button class="link" data-action="section" data-value="select">← チケットの使い道に戻る</button>
    <button class="link" data-action="section" data-value="invest">投資へ →</button></p>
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
    </section>`;
  update(root);
}

async function refreshInvest(root) {
  try {
    const [current, playsCurrent, list] = await Promise.all([scoreTotalLast72h(), gachaPlaysLast12h(), listMyInvestments()]);
    investData = { current, playsCurrent, list };
  } catch { investData = { current: null, playsCurrent: null, list: [] }; }
  if (!root.isConnected || section !== "invest") return;
  const cur = $("#inv-current", root);
  if (cur) cur.textContent = investData.current == null ? "取得できませんでした" : `${fmt(investData.current)}pt`;
  const listEl = $("#inv-list", root);
  if (!listEl) return;
  listEl.innerHTML = investData.list.map(inv => {
    // 新規投資（metric:"score"）は獲得スコア合計ベース、metric 無しの旧投資はガチャプレイ回数ベース
    const isScore = inv.metric === "score";
    const current = isScore ? investData.current : investData.playsCurrent;
    const unit = isScore ? "pt" : "回";
    const { ratio, payout } = investmentPayout(inv.amount, inv.kind, inv.baseline, current ?? inv.baseline);
    const at = inv.createdAt?.toDate ? inv.createdAt.toDate() : inv.createdAt ? new Date(inv.createdAt) : null;
    const elapsed = at && !Number.isNaN(at.getTime()) ? `投資日時 ${at.toLocaleString("ja-JP")}` : "";
    return `<li>
      <div class="grow">
        <strong>${fmt(inv.amount)}枚・${esc(kindLabel(inv.kind))}${isScore ? "" : "（旧基準：ガチャ回数）"}</strong>
        <div class="muted">基準 ${fmt(inv.baseline)}${unit} → 現在 ${current == null ? "…" : `${fmt(current)}${unit}`}／現在倍率 ${ratio.toFixed(2)}倍／精算見込み ${fmt(payout)}枚</div>
        <div class="muted">${esc(elapsed)}</div>
      </div>
      <button class="btn btn-small btn-primary" data-action="settle" data-id="${esc(inv.id)}">精算する</button>
    </li>`;
  }).join("") || `<li class="empty">投資中のチケットはありません</li>`;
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

  if (section === "invest") { refreshInvest(root); return; }
  if (section !== "gacha") return;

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
  unmount() { clearInterval(clock); },
  reset: resetDraw
};
