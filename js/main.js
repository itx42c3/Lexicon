// 起動、画面の切り替え（#/home などのURL）、ログイン状態の監視
import { auth, onAuthStateChanged } from "./firebase.js";
import { state, subscribe, emit, isAdmin } from "./state.js";
import { ensureProfile, loadMaster, grantMilestones, applyCompensation, applyGrants, unseenNotices, markNoticesSeen, settleMonthlyIfNeeded } from "./data.js";
import { applyTheme, resetTheme } from "./theme.js";
import { $, $$, icon, fmt, toast, confirmDialog, noticeDialog } from "./ui.js";
import authView, { takePendingNickname } from "./views/auth.js";
import homeView from "./views/home.js";
import gameView, { session, requestLeave, endSession } from "./views/game.js";
import gachaView from "./views/gacha.js";
import drawView, { drawSession, endDraw } from "./views/draw.js";
import rewardView from "./views/reward.js";
import { claimableCount } from "./rewards.js";
import rankingView from "./views/ranking.js";
import wordsView from "./views/words.js";
import meView from "./views/me.js";
import adminView from "./views/admin.js";
import trainingView from "./views/training.js";

const ROUTES = {
  home: { view: homeView, label: "ホーム" },
  gacha: { view: gachaView, label: "チケット" },
  reward: { view: rewardView, label: "報酬" },
  ranking: { view: rankingView, label: "ランキング" },
  words: { view: wordsView, label: "単語帳" },
  me: { view: meView, label: "マイページ" },
  admin: { view: adminView, label: "管理", adminOnly: true },
  training: { view: trainingView, label: "定期考査対策", hidden: true, tab: "home" },
  play: { view: gameView, label: "プレイ中", hidden: true },
  draw: { view: drawView, label: "抽選", hidden: true }
};

const main = $("#main");
const nav = $("#nav");
const topbar = $("#topbar");
let current = null; // { name, view, el }

nav.innerHTML = `<div class="brand">Lexicon</div>` + Object.entries(ROUTES)
  .filter(([, r]) => !r.hidden)
  .map(([name, r]) => `<a href="#/${name}" data-route="${name}">${icon(name === "gacha" ? "ticket" : name)}<span>${r.label}</span><b class="nav-badge" hidden></b></a>`)
  .join("");

function routeName() {
  // 対戦の招待リンク（?room=XXXXX）から開いたら定期考査対策へ
  if (new URLSearchParams(location.search).has("room")) return "training";
  const name = location.hash.replace(/^#\//, "");
  const route = ROUTES[name];
  if (!route || (route.adminOnly && !isAdmin())) return "home";
  if (name === "play" && !session()) return "home";
  if (name === "draw" && !drawSession()) return "gacha";
  return name;
}

function show(name, view, label) {
  if (current?.name === name) return;
  current?.view.unmount?.();
  const el = document.createElement("div");
  el.className = `view view-${name}`;
  main.replaceChildren(el);
  current = { name, view, el };
  view.mount(el);
  view.update?.(el);
  $("#page-title").textContent = label;
  document.title = label ? `${label} | Lexicon` : "Lexicon";
  window.scrollTo(0, 0);
}

function render() {
  $("#splash")?.remove();
  const signedIn = !!(state.user && state.profile);
  const name = signedIn ? routeName() : "auth";
  const bare = !signedIn || name === "play" || name === "draw";
  nav.hidden = topbar.hidden = bare;
  document.body.classList.toggle("bare", bare);
  if (!signedIn) return show("auth", authView, "");
  if (location.hash !== `#/${name}`) history.replaceState(null, "", `#/${name}`);
  show(name, ROUTES[name].view, ROUTES[name].label);
  refreshChrome();
}

function refreshChrome() {
  const admin = isAdmin();
  const pending = state.wordRequests.length + state.uiRequests.length;
  $$("a[data-route]", nav).forEach(a => {
    const name = a.dataset.route;
    a.setAttribute("aria-current", name === (ROUTES[current?.name]?.tab || current?.name) ? "page" : "false");
    if (ROUTES[name].adminOnly) a.hidden = !admin;
    const badge = $(".nav-badge", a);
    const count = name === "admin" ? pending : name === "gacha" ? state.profile?.tickets ?? 0
      : name === "reward" ? claimableCount(state.profile) : 0;
    badge.hidden = !count;
    badge.textContent = count > 99 ? "99+" : count;
  });
  $("#top-ticket-link").hidden = current?.name === "gacha"; // チケット画面は本文に枚数がある
  $("#top-tickets").textContent = fmt(state.profile?.tickets);
}

subscribe(() => {
  if (!state.profile) return;
  applyTheme();
  render();
  current.view.update?.(current.el);
});

window.addEventListener("hashchange", async () => {
  // プレイ中に「戻る」を押したときは、確認してから離れる
  if (current?.name === "play" && session() && !session().finished && location.hash !== "#/play") {
    const target = location.hash;
    history.replaceState(null, "", "#/play");
    if (await requestLeave()) location.hash = target;
    return;
  }
  // 定期考査対策の対戦中・プレイ中も同じように確認する
  const warning = current && location.hash !== `#/${current.name}` && current.view.guard?.();
  if (warning) {
    const target = location.hash;
    const leaving = current;
    history.replaceState(null, "", `#/${leaving.name}`);
    if (await confirmDialog({ ...warning, cancel: "続ける", danger: true }) && current === leaving) {
      leaving.view.unmount();
      current = null;
      location.hash = target;
    }
    return;
  }
  if (current?.name === "play" && location.hash !== "#/play") endSession();
  if (current?.name === "draw" && location.hash !== "#/draw") endDraw();
  render();
});

window.addEventListener("beforeunload", e => {
  if ((session() && !session().finished) || current?.view.guard?.()) e.preventDefault();
});

$("#top-ticket-link").insertAdjacentHTML("afterbegin", icon("ticket"));

onAuthStateChanged(auth, async user => {
  state.user = user;
  if (!user) {
    endSession();
    endDraw();
    Object.assign(state, { profile: null, master: "loading", words: [], wordRequests: [], uiRequests: [], items: [], events: [], folders: [], systemWords: [], systemLoaded: false, notices: [], grants: [] });
    resetTheme();
    gachaView.reset();
    adminView.reset();
    history.replaceState(null, "", location.pathname + location.search);
    current?.view.unmount?.();
    current = null;
    render();
    return;
  }
  try {
    await ensureProfile(user, takePendingNickname());
    await loadMaster();
    const granted = await grantMilestones();
    if (granted.length) toast(`称号を獲得しました：${granted.map(i => i.title).join("、")}`);
    // メンテナンス補充（1回限り）。失敗してもログインは続ける
    await applyCompensation().catch(() => null);
    // 管理者からの補充配布（未受取分をまとめて適用）
    const grantTotal = await applyGrants().catch(() => null);
    if (grantTotal && !grantTotal.empty) {
      const parts = [
        grantTotal.tickets ? `チケット${grantTotal.tickets}枚` : "",
        grantTotal.score ? `${grantTotal.score}pt` : "",
        ...grantTotal.itemIds.map(id => state.items.find(i => i.id === id)?.name || "").filter(Boolean)
      ].filter(Boolean);
      if (parts.length) toast(`配布を受け取りました：${parts.join("、")}`);
    }
    // 月別スコアの精算（前月分）。結果があればモーダルで知らせる
    const settled = await settleMonthlyIfNeeded().catch(() => null);
    if (settled && (settled.prevScore > 0 || settled.totalTickets > 0)) {
      const parts = [
        `${settled.prevKey}の月別スコア ${settled.prevScore.toLocaleString("ja-JP")}pt`,
        settled.convTickets ? `スコア換算でチケット${settled.convTickets}枚` : "",
        settled.rank ? `月別ランキング${settled.rank}位でチケット${settled.rankTickets}枚` : ""
      ].filter(Boolean).join("、");
      await noticeDialog([{ id: "monthly-settlement", title: "月別スコアの精算", body: `${parts}。合計チケット${settled.totalTickets}枚を受け取りました。`, createdAt: null }]);
    }
    // 未読のお知らせがあればダイアログで表示し、閉じたら既読にする
    const unseen = unseenNotices();
    if (unseen.length) {
      await noticeDialog(unseen);
      await markNoticesSeen(unseen.map(n => n.id)).catch(() => {});
    }
  } catch (err) {
    state.master = "error";
    toast(`データの読み込みに失敗しました。再読み込みしてください（${err.message}）`, "error");
    if (state.profile) emit();
    else render();
  }
});
