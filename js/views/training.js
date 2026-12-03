// 英文トレーニング（穴埋め・並び替え／ひとり・最大4人対戦）の画面
import App from "../training/core.js";
import Multi from "../training/multi.js";
import { onActions } from "../ui.js";

const MARKUP = `
  <div class="segment" id="x-tabs" role="group" aria-label="遊び方">
    <button type="button" data-seg="x" data-value="solo" data-action="tab">ひとりで</button>
    <button type="button" data-seg="x" data-value="multi" data-action="tab" id="go-multi">みんなで（最大4人）</button>
  </div>
  <p class="notice" id="home-note" hidden></p>

  <section id="scr-solo" class="panel stack">
    <div id="solo-settings" class="stack"></div>
    <button class="btn btn-primary btn-big" id="solo-start">スタート</button>
  </section>

  <section id="scr-multi" class="panel stack" hidden>
    <label class="field">対戦で表示する名前<input id="m-name" maxlength="10" placeholder="ニックネーム" autocomplete="off"></label>
    <button class="btn btn-primary btn-big" id="m-host">ホストになる（部屋を作る）</button>
    <button class="btn btn-big" id="m-guest">コードを入力して参加</button>
  </section>

  <section id="scr-host" class="stack" hidden>
    <button class="link x-back" id="host-back">← 退出</button>
    <div class="card roombox">
      <div class="muted">ルームコード</div>
      <div class="room-code" id="host-code">…</div>
      <div class="x-row"><button class="btn btn-small" id="host-copy">コードをコピー</button><button class="btn btn-small" id="host-link" hidden>招待リンクをコピー</button></div>
    </div>
    <h2>参加者 <span id="host-count"></span></h2>
    <ul class="plist" id="host-players"></ul>
    <div class="panel stack" id="host-settings"></div>
    <button class="btn btn-primary btn-big" id="host-start" disabled>スタート（2人以上で開始）</button>
  </section>

  <section id="scr-guest" class="stack" hidden>
    <button class="link x-back" id="guest-back">← 退出</button>
    <div id="guest-join" class="panel stack">
      <label class="field">ルームコード<input class="code" id="g-code" maxlength="5" placeholder="5文字" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
      <button class="btn btn-primary btn-big" id="g-join">参加</button>
    </div>
    <div id="guest-wait" hidden>
      <h2>参加者</h2>
      <ul class="plist" id="guest-players"></ul>
      <p class="muted">ホストの開始を待っています…</p>
    </div>
  </section>

  <section id="scr-game" hidden>
    <div id="hud" hidden>
      <div class="hud-top"><span id="h-time">0:00.0</span><button class="btn btn-small" id="h-quit">退出</button></div>
      <div id="hud-rows"></div>
      <div id="hud-note" hidden><span id="hud-note-t"></span><button class="btn btn-small" id="h-force" hidden>今すぐ結果発表</button></div>
    </div>
    <div id="solo-bar" class="sbar" hidden>
      <div class="sbar-top"><button class="btn btn-small" id="s-back">← 教材選び</button><span id="s-time">0:00.0</span><span id="s-prog"></span></div>
      <div id="s-actions" class="acts"></div>
    </div>
    <h2 id="g-title"></h2>
    <div id="g-box"></div>
  </section>

  <div id="banners"></div>
  <div class="ov" id="count" hidden><div class="count-box"><div id="count-n"></div><div class="ov-sub" id="count-sub"></div></div></div>
  <div class="ov" id="modal" hidden><div class="x-modal" id="modal-card"></div></div>`;

function mount(root) {
  root.innerHTML = MARKUP;
  onActions(root, { tab: el => App.show(el.dataset.value) });
  App.init();
  if (typeof window.Peer === "undefined") {
    App.$("go-multi").disabled = true;
    App.$("home-note").hidden = false;
    App.$("home-note").textContent = "対戦機能を読み込めませんでした。ネット接続を確認して再読み込みしてください。";
  } else {
    Multi.init();
  }
}

function unmount() {
  Multi.dispose();
  App.dispose();
}

// 画面を離れる前に確認が必要なら、その内容を返す
function guard() {
  if (Multi.active()) return { title: "部屋から退出しますか？", ok: "退出する" };
  if (App.soloPlaying()) return { title: "プレイをやめますか？", ok: "やめる" };
  return null;
}

export default { mount, unmount, guard };
