// 英文トレーニングの共通部品・内部の画面切り替え・ひとりモード
import cloze from "./cloze.js";
import order from "./order.js";
import { esc, toast, setSegment } from "../ui.js";

// 問題データは data/ 配下のファイルが window.LESSONS / window.LOGIC に積む
export const Modes = { comm: cloze, logic: order };
export const hasUnit = (cat, key) =>
  Object.hasOwn(Modes, cat) && Modes[cat].catalog().some(u => u.key === key);

const App = (function () {
  const $ = id => document.getElementById(id);
  const SCREENS = ["solo", "multi", "host", "guest", "game"];
  let inst = null, soloTimer = 0, soloT0 = 0, soloPlaying = false, screen = "solo";

  function show(name) {
    screen = name;
    SCREENS.forEach(s => { $("scr-" + s).hidden = s !== name; });
    const menu = name === "solo" || name === "multi";
    $("x-tabs").hidden = !menu;
    if (menu) setSegment($("x-tabs"), "x", name);
    // 対戦の部屋とプレイ中は下のメニューを隠す
    document.body.classList.toggle("immersive", !menu);
    window.scrollTo(0, 0);
  }
  const fmt = ms => { const t = Math.floor(ms / 100) / 10, m = Math.floor(t / 60), s = (t - m * 60).toFixed(1); return m + ":" + (s < 10 ? "0" : "") + s; };
  const rnd = () => Math.floor(Math.random() * 1e6);
  const lsGet = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };

  // opt = {title, titleClass, html, buttons:[{label, primary, fn}]}
  function modal(opt) {
    const c = $("modal-card");
    c.innerHTML = '<div class="res-title ' + (opt.titleClass || "") + '">' + esc(opt.title || "") + "</div>" +
      '<div class="res-body">' + (opt.html || "") + '</div><div class="x-row"></div>';
    const row = c.querySelector(".x-row");
    (opt.buttons || []).forEach(b => {
      const e = document.createElement("button"); e.textContent = b.label; e.className = b.primary ? "btn btn-primary" : "btn";
      e.onclick = b.fn; row.appendChild(e);
    });
    $("modal").hidden = false;
  }
  const closeModal = () => { $("modal").hidden = true; };

  // ---- 設定フォーム（ひとり／ホスト共通）----
  function Settings(root) {
    let cat = null;
    const cats = Object.keys(Modes).filter(k => Modes[k].catalog().length);
    root.innerHTML =
      '<div class="field">教材<div class="segment"></div></div>' +
      '<label class="field">レッスン<select class="s-lesson"></select></label>' +
      '<label class="field s-secf">セクション<select class="s-section"></select></label>' +
      '<label class="field">難易度<select class="s-level"><option value="easy">やさしい</option><option value="normal" selected>ふつう</option><option value="hard">むずかしい</option></select></label>' +
      '<p class="muted s-hint"></p>';
    const q = s => root.querySelector(s), seg = q(".segment"), ls = q(".s-lesson"), ss = q(".s-section"), lv = q(".s-level");
    cats.forEach(k => {
      const b = document.createElement("button"); b.type = "button"; b.textContent = Modes[k].label; b.dataset.k = k;
      b.onclick = () => setCat(k); seg.appendChild(b);
    });
    function setCat(k) {
      cat = k;
      [...seg.children].forEach(b => b.setAttribute("aria-pressed", String(b.dataset.k === k)));
      const m = new Map();
      Modes[k].catalog().forEach(u => { if (!m.has(u.lesson)) m.set(u.lesson, u); });
      ls.innerHTML = "";
      [...m.values()].sort((a, b) => a.lesson - b.lesson).forEach(u => {
        const o = document.createElement("option"); o.value = u.lesson;
        o.textContent = "Lesson " + u.lesson + (u.name ? "：" + u.name : ""); ls.appendChild(o);
      });
      // 並び替えには難易度の違いがない
      lv.closest(".field").hidden = (k === "logic");
      q(".s-hint").hidden = (k === "logic");
      q(".s-hint").textContent = Modes[k].hint || "";
      setLesson();
    }
    function setLesson() {
      const us = Modes[cat].catalog().filter(u => u.lesson === +ls.value).sort((a, b) => a.section - b.section);
      ss.innerHTML = "";
      us.forEach(u => { const o = document.createElement("option"); o.value = u.key; o.textContent = "Section " + u.section; ss.appendChild(o); });
      q(".s-secf").hidden = us.length < 2;
    }
    ls.onchange = setLesson;
    if (cats.length) setCat(cats[0]);
    return { get: () => ({ cat, key: ss.value, level: cat === "logic" ? "" : lv.value }) };
  }

  // ---- ゲームの実行 ----
  function run(cfg, opts) {
    stop();
    const M = Modes[cfg.cat], unit = M.catalog().find(u => u.key === cfg.key);
    $("g-title").textContent = unit.title;
    show("game");
    inst = M.mount($("g-box"), { key: cfg.key, level: cfg.level, seed: cfg.seed, auto: !!opts.auto },
      { onProgress: opts.onProgress || (() => {}), onComplete: opts.onComplete || (() => {}) });
    return inst;
  }
  function stop() { if (inst && inst.destroy) inst.destroy(); inst = null; const box = $("g-box"); if (box) box.innerHTML = ""; }
  const lock = on => { if (inst) inst.lock(on); };

  // ---- ひとりで ----
  function playSolo(cfg) {
    closeModal();
    $("hud").hidden = true; $("solo-bar").hidden = false;
    soloPlaying = true;
    const i = run(cfg, {
      auto: false,
      onProgress: (n, t) => { $("s-prog").textContent = n + "/" + t; },
      onComplete: () => {
        soloPlaying = false;
        clearInterval(soloTimer);
        const ms = Date.now() - soloT0;
        modal({ title: "クリア！", titleClass: "win", html: "<p>タイム　" + (ms / 1000).toFixed(1) + "秒</p>",
          buttons: [
            { label: "もう一度", primary: true, fn: () => playSolo(Object.assign({}, cfg, { seed: rnd() })) },
            { label: "教材選びへ", fn: leaveSolo }
          ] });
      }
    });
    const box = $("s-actions"); box.innerHTML = "";
    i.actions.forEach(a => {
      const b = document.createElement("button"); b.textContent = a.label; b.className = "btn btn-small" + (a.primary ? " btn-primary" : "");
      b.onclick = a.fn; box.appendChild(b);
    });
    $("s-prog").textContent = cfg.cat === "logic" ? "0/" + i.total : "";
    clearInterval(soloTimer); soloT0 = Date.now(); $("s-time").textContent = "0:00.0";
    soloTimer = setInterval(() => { $("s-time").textContent = fmt(Date.now() - soloT0); }, 200);
  }
  function leaveSolo() { soloPlaying = false; closeModal(); clearInterval(soloTimer); stop(); show("solo"); }

  function init() {
    const soloSettings = Settings($("solo-settings"));
    $("solo-start").onclick = () => {
      const g = soloSettings.get();
      if (!g.key) { toast("教材データがありません", "error"); return; }
      playSolo({ cat: g.cat, key: g.key, level: g.level, seed: rnd() });
    };
    $("s-back").onclick = leaveSolo;
    show("solo");
  }
  function dispose() {
    soloPlaying = false; clearInterval(soloTimer); stop();
    document.body.classList.remove("immersive");
  }

  return {
    $, show, fmt, rnd, esc, lsGet, lsSet, toast, modal, closeModal, Settings, run, stop, lock, init, dispose,
    soloPlaying: () => soloPlaying && screen === "game"
  };
})();

export default App;
