// 報酬：デイリー／ウィークリーミッションとマンスリーマップ
import { state } from "../state.js";
import { claimMission, grantMilestones } from "../data.js";
import {
  MAP_SIZE, REWARD_INTERVAL, GOAL_TICKETS, GOAL_FALLBACK_SCORE,
  currentProgress, missionList, squareReward, rewardText
} from "../rewards.js";
import { $, $$, esc, fmt, icon, toast, busy, onActions, setSegment } from "../ui.js";

let tab = "mission";
let clock = null;
let drawnMap = "";
let needScroll = true;

function mount(root) {
  root.innerHTML = `
    <div class="segment" role="group" aria-label="報酬の種類">
      <button data-seg="reward" data-value="mission" data-action="tab">ミッション</button>
      <button data-seg="reward" data-value="map" data-action="tab">マンスリーマップ</button>
    </div>

    <div data-tab="mission">
      <section class="panel">
        <h2>デイリー</h2>
        <p class="muted">毎日0時に切り替わります。受け取っていない報酬は消えます。</p>
        <ul class="rows missions" id="daily"></ul>
      </section>
      <section class="panel">
        <h2>ウィークリー</h2>
        <p class="muted">月曜0時に切り替わります。</p>
        <ul class="rows missions" id="weekly"></ul>
      </section>
      <p class="muted">単語学習・スコア対戦・システム英単語が対象です。クリアは5問以上で正答率60%以上のときに数えます。</p>
    </div>

    <div data-tab="map">
      <section class="card ringed">
        <h2 id="map-title"></h2>
        <div class="big-score"><span id="map-pos">0</span><small>/ ${MAP_SIZE} マス</small></div>
        <progress id="map-bar" max="${MAP_SIZE}" value="0"></progress>
        <p id="map-next"></p>
      </section>
      <section class="panel goal-card" id="goal-card"></section>
      <ol class="board" id="board" aria-label="すごろくマップ"></ol>
      <details class="panel">
        <summary>進み方</summary>
        <p>正答率60%以上でクリアすると進みます。</p>
        <ul>
          <li>正答率：100%で5マス／80%以上で4マス／60%以上で3マス</li>
          <li>1問あたりの解答時間：5秒以内で+3／8秒以内で+2／12秒以内で+1</li>
          <li>5問を基準に、問題数に応じて増減します（最大4倍）</li>
        </ul>
        <p class="muted">マスの報酬は通過した時点で自動で受け取ります。毎月1日に最初のマスに戻ります。</p>
      </details>
    </div>`;

  onActions(root, {
    tab: el => { tab = el.dataset.value; needScroll = true; update(root); },
    claim: el => busy(el, async () => {
      const reward = await claimMission(el.dataset.scope, el.dataset.id);
      if (!reward) {
        toast("この報酬は受け取れません。期間が変わった可能性があります。", "error");
        return update(root);
      }
      toast(`${rewardText(reward)}を受け取りました`);
      const granted = await grantMilestones();
      if (granted.length) toast(`称号を獲得しました：${granted.map(i => i.title).join("、")}`);
    }, "受け取れませんでした")
  });
  drawnMap = "";
  needScroll = true;
  clock = setInterval(() => update(root), 30000); // 日付の切り替わりを反映する
}

function missionRows(p, scope) {
  return missionList(p, scope).map(m => `
    <li>
      <div class="grow">
        <strong>${esc(m.label)}</strong>
        <progress max="${m.goal}" value="${m.value}"></progress>
        <span class="muted">${m.value} / ${m.goal}、報酬：${rewardText(m.reward)}</span>
      </div>
      <button class="btn btn-small ${m.claimable ? "btn-primary" : ""}" data-action="claim" data-scope="${scope}" data-id="${m.id}" ${m.claimable ? "" : "disabled"}>
        ${m.claimed ? "受取済み" : m.claimable ? "受け取る" : "挑戦中"}
      </button>
    </li>`).join("");
}

// 5マスで1段。段ごとに向きを変えて、ひと続きの道にする
function boardHtml(pos) {
  const rows = [];
  for (let start = 1; start <= MAP_SIZE; start += REWARD_INTERVAL) {
    const back = rows.length % 2 === 1;
    const cells = [];
    for (let n = start; n < start + REWARD_INTERVAL; n++) {
      const reward = squareReward(n);
      const goal = n === MAP_SIZE;
      const cls = ["sq", n <= pos ? "passed" : "", n === pos ? "here" : "", reward ? "gift" : "", reward?.tickets ? "gift-ticket" : "", goal ? "goal" : ""].filter(Boolean).join(" ");
      const label = goal ? "ゴール" : reward ? (reward.tickets ? `${icon("ticket")}${reward.tickets}` : `${reward.score}pt`) : "";
      const spoken = `${n}マス目${goal ? "、ゴール" : reward ? `、${rewardText(reward)}` : ""}${n === pos ? "、現在地" : ""}`;
      cells.push(`<span class="${cls}" role="img" aria-label="${spoken}"><i>${n}</i><b>${label}</b></span>`);
    }
    rows.push(`<li class="${back ? "back" : ""} ${start + REWARD_INTERVAL - 1 < pos ? "done" : ""}">${cells.join("")}</li>`);
  }
  return rows.join("");
}

function update(root) {
  const p = state.profile;
  if (!p) return;
  setSegment(root, "reward", tab);
  $$("[data-tab]", root).forEach(el => { el.hidden = el.dataset.tab !== tab; });
  for (const scope of ["daily", "weekly"]) $(`#${scope}`, root).innerHTML = missionRows(p, scope);

  const { map } = currentProgress(p);
  const [year, month] = map.month.split("-").map(Number);
  $("#map-title", root).textContent = `${year}年${month}月のマップ`;
  $("#map-pos", root).textContent = fmt(map.pos);
  $("#map-bar", root).value = map.pos;
  let next = map.pos + 1;
  while (next < MAP_SIZE && !squareReward(next)) next++;
  $("#map-next", root).textContent = map.pos >= MAP_SIZE ? "今月はゴールしました。"
    : next === MAP_SIZE ? `ゴールまであと${MAP_SIZE - map.pos}マス`
    : `次の報酬まであと${next - map.pos}マス（${rewardText(squareReward(next))}）`;

  const item = map.goal?.itemId && state.items.find(i => i.id === map.goal.itemId);
  $("#goal-card", root).innerHTML = map.goal ? `
      <h2>ゴール報酬を獲得しました</h2>
      <p class="good">${item ? `「${esc(item.name)}」と` : ""}${rewardText(map.goal)}</p>` : `
      <h2>ゴール報酬</h2>
      <p>持っていないテーマか称号を1つランダムで獲得＋チケット${GOAL_TICKETS}枚</p>
      <p class="muted">限定テーマ・行動報酬の称号は対象外です。対象をすべて持っている場合は、代わりに${fmt(GOAL_FALLBACK_SCORE)}ptがもらえます。</p>`;

  const key = `${map.month}:${map.pos}`;
  if (drawnMap !== key) {
    $("#board", root).innerHTML = boardHtml(map.pos);
    drawnMap = key;
  }
  // 現在地が見える位置まで、マップの中だけをスクロールする
  if (tab === "map" && needScroll) {
    const board = $("#board", root);
    const here = $(".here", board)?.parentElement || board.firstElementChild;
    board.scrollTop = here.offsetTop - board.clientHeight / 2 + here.offsetHeight / 2;
    needScroll = false;
  }
}

export default { mount, update, unmount() { clearInterval(clock); } };
