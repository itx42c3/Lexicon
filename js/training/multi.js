// 複数人対戦（最大4人）：ロビー → カウントダウン → 進捗ヘッダー → 結果発表
// 判定はホストが行う（先に届いた順に順位をつける）。
import A, { Modes, hasUnit } from "./core.js";
import Net from "./net.js";
import { confirmDialog } from "../ui.js";
import { state } from "../state.js";

const Multi = (function () {
  const $ = A.$, esc = A.esc, MAX = 4;
  // 相手の端末から届く値は信用せず、型をそろえてから使う
  const int = v => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
  const cleanName = v => String(v ?? "").slice(0, 12);
  const cleanPlayers = list => (Array.isArray(list) ? list.slice(0, MAX) : []).map(p => mk(int(p.id) % MAX, cleanName(p.name)));
  const ERR = {
    "peer-unavailable": "その部屋が見つかりません。コードを確認してください",
    "unavailable-id": "コードが重複しました。もう一度やり直してください",
    "network": "サーバーに接続できません。ネット接続を確認してください",
    "server-error": "サーバーに接続できません。しばらくしてからお試しください",
    "socket-error": "サーバーに接続できません。ネット接続を確認してください",
    "socket-closed": "サーバーとの接続が切れました"
  };
  const MEDAL = ["", "", "", "", "4位"];
  let S = null, hostSettings = null;

  const mk = (id, name, c) => ({ id, name, c, n: 0, total: 0, rank: 0, ms: 0, left: false });
  const pub = p => ({ id: p.id, name: p.name });
  const me = () => S.players.find(p => p.id === S.myId);
  const byId = id => S.players.find(p => p.id === id);
  const sendAll = (m, except) => S.players.forEach(p => { if (p.c && p !== except) Net.send(p.c, m); });

  // ---------- ロビー ----------
  function renderLobby() {
    const list = $(S.role === "host" ? "host-players" : "guest-players");
    list.innerHTML = "";
    S.players.forEach(p => {
      const li = document.createElement("li");
      li.innerHTML = '<span class="dot c' + p.id + '"></span><span>' + esc(p.name) + (p.id === 0 ? "（ホスト）" : "") + (p.id === S.myId ? "（あなた）" : "") + "</span>";
      list.appendChild(li);
    });
    if (S.role === "host") {
      $("host-count").textContent = S.players.length + "/" + MAX;
      $("host-start").disabled = S.players.length < 2;
      $("host-start").textContent = S.players.length < 2 ? "スタート（2人以上で開始）" : "スタート";
    }
  }
  function pushLobby() { sendAll({ t: "lobby", players: S.players.map(pub) }); renderLobby(); }

  function enter(role) {
    const name = $("m-name").value.trim();
    if (!name) { A.toast("名前を入力してください"); $("m-name").focus(); return; }
    A.lsSet("cz-name", name);
    S = { role, name, players: [], myId: 0, playing: false, run: 0, rank: 0, t0: 0, timer: 0, joined: false, jt: 0, over: false };
    if (role === "host") enterHost(); else enterGuest();
  }

  function enterHost() {
    A.show("host");
    $("host-code").textContent = "…"; $("host-link").hidden = true;
    S.players = [mk(0, S.name)]; renderLobby();
    Net.host(e => {
      if (!S) return;
      if (e.t === "ready") {
        S.code = e.code; $("host-code").textContent = e.code;
        $("host-link").hidden = !/^https?:/.test(location.protocol);
      } else if (e.t === "conn") onGuestConn(e.c);
      else if (e.t === "data") onHostData(e.c, e.m);
      else if (e.t === "close") onGuestClose(e.c);
      else if (e.t === "error") { A.toast(ERR[e.e.type] || "エラー：" + e.e.type); if (!S.code) leave(); }
    });
  }
  function reject(c, why) { c._rej = true; Net.send(c, { t: "full", why }); setTimeout(() => { try { c.close(); } catch (e) {} }, 300); }
  function onGuestConn(c) { if (S.playing || S.players.length >= MAX) reject(c, S.playing ? "playing" : "full"); }

  function onHostData(c, m) {
    if (c._rej) return;
    const p = S.players.find(x => x.c === c);
    if (m.t === "hello") {
      if (p) return;
      if (S.playing || S.players.length >= MAX) { reject(c, S.playing ? "playing" : "full"); return; }
      let id = 0; while (S.players.some(x => x.id === id)) id++;
      let nm = String(m.name || "ゲスト").slice(0, 10), base = nm, k = 2;
      while (S.players.some(x => x.name === nm)) nm = base + k++;
      S.players.push(mk(id, nm, c));
      Net.send(c, { t: "welcome", id, name: nm });
      pushLobby();
    } else if (!p) return;
    else if (m.t === "prog") { p.n = int(m.n); p.total = int(m.total); sendAll({ t: "prog", id: p.id, n: p.n, total: p.total }, p); updateHud(); }
    else if (m.t === "done") finishPlayer(p, int(m.ms));
    else if (m.t === "nodata") { A.toast(p.name + " に同じ教材データがありません"); abortGame(true); }
  }
  function onGuestClose(c) {
    const p = S.players.find(x => x.c === c); if (!p) return;
    if (S.playing) { p.left = true; sendAll({ t: "left", id: p.id }); updateHud(); banner(p.name + " が退出しました"); checkAllDone(); }
    else { S.players = S.players.filter(x => x !== p); pushLobby(); }
  }

  function hostStart() {
    if (S.players.length < 2) return;
    const g = hostSettings.get();
    if (!g.key) { A.toast("教材データがありません"); return; }
    const cfg = { cat: g.cat, key: g.key, level: g.level, seed: A.rnd() };
    sendAll({ t: "start", cfg, players: S.players.map(pub) });
    beginGame(cfg);
  }

  // ---------- ゲスト ----------
  function enterGuest() { A.show("guest"); $("guest-join").hidden = false; $("guest-wait").hidden = true; $("g-join").disabled = false; }
  function guestJoin() {
    const code = $("g-code").value.trim().toUpperCase();
    if (code.length !== 5) { A.toast("5文字のコードを入力してください"); return; }
    $("g-join").disabled = true; S.joined = false;
    clearTimeout(S.jt);
    S.jt = setTimeout(() => { if (S && !S.joined) { A.toast("接続できませんでした。コードとネット環境を確認してください"); Net.close(); $("g-join").disabled = false; } }, 12000);
    Net.join(code, e => {
      if (!S) return;
      if (e.t === "open") Net.toHost({ t: "hello", name: S.name });
      else if (e.t === "data") onGuestData(e.m);
      else if (e.t === "close") { A.toast("ホストとの接続が切れました"); leave(); }
      else if (e.t === "error") { A.toast(ERR[e.e.type] || "エラー：" + e.e.type); if (!S.joined) { Net.close(); $("g-join").disabled = false; } }
    });
  }
  function onGuestData(m) {
    if (m.t === "welcome") {
      S.joined = true; clearTimeout(S.jt); S.myId = int(m.id) % MAX; S.name = cleanName(m.name);
      $("guest-join").hidden = true; $("guest-wait").hidden = false;
    } else if (m.t === "full") { A.toast(m.why === "playing" ? "対戦がすでに始まっています" : "満員です（最大4人）"); leave(); }
    else if (m.t === "lobby") { S.players = cleanPlayers(m.players); renderLobby(); }
    else if (m.t === "start") { S.players = cleanPlayers(m.players); beginGame(m.cfg); }
    else if (m.t === "prog") { const p = byId(m.id); if (p) { p.n = int(m.n); p.total = int(m.total); updateHud(); } }
    else if (m.t === "fin") onFin(int(m.id), int(m.rank), int(m.ms));
    else if (m.t === "left") { const p = byId(m.id); if (p) { p.left = true; updateHud(); banner(p.name + " が退出しました"); } }
    else if (m.t === "results") showResults((Array.isArray(m.list) ? m.list.slice(0, MAX) : []).map(x =>
      ({ id: int(x.id), name: cleanName(x.name), rank: int(x.rank), ms: int(x.ms), left: !!x.left, n: int(x.n), total: int(x.total) })));
    else if (m.t === "abort") abortGame(false);
  }

  // ---------- 対戦 ----------
  function buildHud() {
    const box = $("hud-rows"); box.innerHTML = "";
    S.players.forEach(p => {
      const r = document.createElement("div");
      r.className = "hud-row c" + p.id + (p.id === S.myId ? " me" : ""); r.id = "hr-" + p.id;
      r.innerHTML = '<span class="who"></span><div class="pbar"><i></i></div><span class="n"></span>';
      r.querySelector(".who").textContent = p.name;
      box.appendChild(r);
    });
    $("hud-note").hidden = true; $("h-time").textContent = "0:00.0";
    updateHud();
  }
  function updateHud() {
    S.players.forEach(p => {
      const r = $("hr-" + p.id); if (!r) return;
      r.classList.toggle("gone", !!p.left);
      r.querySelector("i").style.width = (p.total ? p.n / p.total * 100 : 0) + "%";
      r.querySelector(".n").textContent = p.rank ? (MEDAL[p.rank] || p.rank + "位") + " " + (p.ms / 1000).toFixed(1) + "s" : p.left ? "退出" : p.n + "/" + p.total;
    });
  }
  function banner(text, cls) {
    const el = document.createElement("div"); el.className = "banner " + (cls || ""); el.textContent = text;
    $("banners").appendChild(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("in")));
    setTimeout(() => { el.classList.remove("in"); setTimeout(() => el.remove(), 400); }, 3200);
  }
  function showCount(text) { const el = $("count-n"); el.textContent = text; el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop"); }

  function beginGame(cfg) {
    if (!cfg || !hasUnit(cfg.cat, cfg.key)) {
      A.toast("同じ教材データがありません"); if (S.role === "guest") Net.toHost({ t: "nodata" }); return;
    }
    A.closeModal(); clearInterval(S.timer);
    S.playing = true; S.over = false; S.rank = 0;
    S.players.forEach(p => { p.n = 0; p.total = 0; p.rank = 0; p.ms = 0; p.left = false; });
    const my = ++S.run;
    $("solo-bar").hidden = true; $("hud").hidden = false; $("h-force").hidden = true;
    const inst = A.run(cfg, {
      auto: true,
      onProgress: (n, t) => {
        const m = me(); m.n = n; m.total = t; updateHud();
        if (S.role === "host") sendAll({ t: "prog", id: 0, n, total: t }); else Net.toHost({ t: "prog", n, total: t });
      },
      onComplete: () => {
        const ms = Date.now() - S.t0;
        if (S.role === "host") finishPlayer(me(), ms); else Net.toHost({ t: "done", ms });
      }
    });
    S.players.forEach(p => { p.total = inst.total; });
    A.lock(true); buildHud();
    $("count-sub").textContent = $("g-title").textContent; $("count").hidden = false;
    const seq = ["3", "2", "1", "GO!"]; let i = 0;
    (function tick() {
      if (my !== S.run) return;
      if (i < seq.length) { showCount(seq[i]); setTimeout(tick, i < 3 ? 1000 : 600); i++; return; }
      $("count").hidden = true; A.lock(false); S.t0 = Date.now();
      S.timer = setInterval(() => { $("h-time").textContent = A.fmt(Date.now() - S.t0); }, 100);
      const f = document.querySelector("#g-box input"); if (f) f.focus();
    })();
  }

  function abortGame(broadcast) {
    S.run++; S.playing = false; clearInterval(S.timer);
    $("count").hidden = true; $("hud").hidden = true; A.stop();
    if (broadcast) sendAll({ t: "abort" });
    A.show(S.role === "host" ? "host" : "guest"); renderLobby();
  }

  function finishPlayer(p, ms) {   // ホストのみ
    if (p.rank) return;
    p.rank = ++S.rank; p.ms = ms;
    sendAll({ t: "fin", id: p.id, rank: p.rank, ms });
    onFin(p.id, p.rank, ms);
    checkAllDone();
  }
  function onFin(id, rank, ms) {
    const p = byId(id); if (!p) return;
    p.rank = rank; p.ms = ms; updateHud();
    const mine = id === S.myId, label = MEDAL[rank] ? MEDAL[rank] + " " : "";
    banner(" " + p.name + (mine ? "（あなた）" : "") + " が " + rank + "位でフィニッシュ！ " + (ms / 1000).toFixed(1) + "秒", mine ? "me" : "");
    if (mine) {
      clearInterval(S.timer); $("h-time").textContent = A.fmt(ms); A.lock(true);
      $("hud-note-t").textContent = label + "あなたは " + rank + "位！ 他の人を待っています…";
      $("hud-note").hidden = false; $("h-force").hidden = S.role !== "host";
    }
  }
  function checkAllDone() {
    if (!S.playing) return;
    const act = S.players.filter(p => !p.left);
    if (act.length && act.every(p => p.rank)) hostResults();
  }
  function hostResults() {
    const list = S.players.slice().sort((a, b) => (a.rank || 99) - (b.rank || 99))
      .map(p => ({ id: p.id, name: p.name, rank: p.rank, ms: p.ms, left: p.left, n: p.n, total: p.total }));
    sendAll({ t: "results", list }); showResults(list);
  }
  function showResults(list) {
    S.playing = false; S.over = true; clearInterval(S.timer); A.lock(true);
    const mine = list.find(x => x.id === S.myId);
    const html = '<div class="x-ranks">' + list.map((x, i) =>
      '<div class="rk' + (x.id === S.myId ? " me" : "") + '"><span class="m">' + (x.rank ? (MEDAL[x.rank] || x.rank + "位") : "—") + '</span><span class="nm">' + esc(x.name) +
      '</span><span class="tm">' + (x.rank ? (x.ms / 1000).toFixed(1) + "秒" : x.left ? "退出" : x.n + "/" + x.total) + "</span></div>").join("") + "</div>";
    A.modal({
      emoji: mine && mine.rank === 1 ? "" : "", title: "結果発表", titleClass: mine && mine.rank === 1 ? "win" : "", html,
      buttons: [{ label: "ロビーに戻る", primary: true, fn: backToLobby }, { label: "退出", fn: leave }]
    });
  }
  function backToLobby() {
    A.closeModal(); $("hud").hidden = true; A.stop();
    A.show(S.role === "host" ? "host" : "guest"); renderLobby();
  }

  function leave() {
    if (S) { clearTimeout(S.jt); clearInterval(S.timer); S.run++; }
    Net.close(); S = null;
    A.closeModal(); $("count").hidden = true; $("hud").hidden = true; A.stop();
    A.show("multi");
  }
  // 画面ごと離れるとき。部屋にいる場合は退出する
  function dispose() { if (S) leave(); }

  // ---------- 初期化 ----------
  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); A.toast(msg); }
    catch (e) {
      const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); A.toast(msg); } catch (_) { A.toast("コピーできませんでした"); }
      ta.remove();
    }
  }
  function init() {
    if (typeof Peer === "undefined") {
      $("go-multi").disabled = true; $("home-note").textContent = "対戦機能を読み込めませんでした（ネット接続を確認してください）"; return;
    }
    hostSettings = A.Settings($("host-settings"));
    $("m-name").value = A.lsGet("cz-name") || (state.profile?.nickname || "").slice(0, 10);
    $("m-host").onclick = () => enter("host");
    $("m-guest").onclick = () => enter("guest");
    $("host-back").onclick = leave; $("guest-back").onclick = leave;
    $("host-start").onclick = hostStart;
    $("host-copy").onclick = () => { if (S && S.code) copy(S.code, "コードをコピーしました"); };
    $("host-link").onclick = () => { if (S && S.code) copy(location.origin + location.pathname + "?room=" + S.code, "リンクをコピーしました"); };
    $("g-join").onclick = guestJoin;
    $("g-code").oninput = e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); };
    $("g-code").onkeydown = e => { if (e.key === "Enter") guestJoin(); };
    $("h-quit").onclick = async () => {
      if (await confirmDialog({ title: "対戦を抜けて退出しますか？", ok: "退出する", danger: true })) leave();
    };
    $("h-force").onclick = () => { if (S && S.role === "host" && S.playing) hostResults(); };
    // 共有リンク（?room=XXXXX）から開いたら、ゲスト用にコードを入れておく
    const q = new URLSearchParams(location.search).get("room");
    if (q && /^[A-Za-z0-9]{5}$/.test(q)) {
      $("g-code").value = q.toUpperCase(); A.show("multi"); A.toast("「ゲストで参加」を押してください");
      history.replaceState(null, "", location.pathname + location.hash);
    }
  }
  return { init, dispose, active: () => !!S };
})();
export default Multi;
