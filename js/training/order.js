// 論理表現（短文）：並び替え（語群 → 枠へドラッグ＆ドロップ。順不同・好きな枠に置ける）

  const FILL = { easy: 0.4, normal: 0.2, hard: 0 };   // あらかじめ置かれている単語の割合
  function rng(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function shuffle(a, r) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

export default {
    label: "論理表現",
    hint: "あらかじめ置かれている単語の数が変わります（並び替え）",
    catalog() {
      return (window.LOGIC || []).map(u => ({
        key: u.title, lesson: u.lesson, section: 1, name: u.pages || "",
        title: u.title + (u.pages ? "（" + u.pages + "）" : "") + " 基本例文"
      }));
    },
    mount(box, cfg, hooks) {
      const unit = window.LOGIC.find(u => u.title === cfg.key);
      const root = document.createElement("div"); root.className = "ord"; box.appendChild(root);
      let seed = cfg.seed, locked = false, solved = 0, revealed = false, S = [];

      function init() {
        const r = rng(seed), fill = 0;
        solved = 0; revealed = false;
        S = unit.items.map(([en, ja], si) => {
          const words = en.split(" "), n = words.length;
          const toks = words.map((w, i) => ({ id: si + "_" + i, text: w, home: i, locked: false }));
          const slots = Array(n).fill(null);
          const k = Math.max(0, Math.min(Math.round(n * fill), n - 2));
          const idx = shuffle([...Array(n).keys()], r);
          for (let q = 0; q < k; q++) { toks[idx[q]].locked = true; slots[idx[q]] = toks[idx[q]]; }
          const bank = shuffle(toks.filter(t => !t.locked), r);
          if (bank.length > 1 && bank.every((t, i) => i === 0 || bank[i - 1].home < t.home)) { [bank[0], bank[1]] = [bank[1], bank[0]]; }
          return { en, ja, words, slots, bank, done: false, wrong: false, shown: false, toks };
        });
        render();
      }

      function tokEl(t, si) {
        const e = document.createElement("div"); e.className = "tok" + (t.locked ? " fixed" : ""); e.textContent = t.text;
        e.addEventListener("pointerdown", ev => down(ev, si, t)); return e;
      }
      function card(si) {
        const s = S[si], c = document.createElement("div");
        c.className = "sent" + (s.done ? " done" : "") + (s.shown ? " shown" : "") + (s.wrong ? " wrong" : "");
        c.dataset.s = si;
        c.innerHTML = '<div class="shead"><span class="sno"></span><span class="sja"></span></div><div class="slots"></div><div class="bank"></div>';
        c.querySelector(".sno").textContent = String.fromCharCode(0x2460 + si);
        c.querySelector(".sja").textContent = s.ja;
        const sl = c.querySelector(".slots"), bk = c.querySelector(".bank");
        s.slots.forEach((t, j) => { const e = document.createElement("div"); e.className = "slot"; e.dataset.i = j; if (t) e.appendChild(tokEl(t, si)); sl.appendChild(e); });
        s.bank.forEach(t => bk.appendChild(tokEl(t, si)));
        return c;
      }
      function render() { root.innerHTML = ""; S.forEach((_, i) => root.appendChild(card(i))); }
      function renderCard(si) { root.replaceChild(card(si), root.children[si]); }

      // ---- 状態操作 ----
      function place(si, t, j) {
        const s = S[si]; if (s.done || s.shown) return;
        const occ = s.slots[j]; if (occ === t || (occ && occ.locked)) return;
        const from = s.slots.indexOf(t);
        if (from >= 0) s.slots[from] = null; else s.bank.splice(s.bank.indexOf(t), 1);
        s.slots[j] = t;
        if (occ) { if (from >= 0) s.slots[from] = occ; else s.bank.push(occ); }
        after(si);
      }
      function toBank(si, t) {
        const s = S[si], from = s.slots.indexOf(t); if (from < 0 || s.done || s.shown) return;
        s.slots[from] = null; s.bank.push(t); after(si);
      }
      function tap(si, t) {
        const s = S[si];
        if (s.slots.includes(t)) toBank(si, t);
        else { const j = s.slots.indexOf(null); if (j >= 0) place(si, t, j); }
      }
      function after(si) {
        const s = S[si]; s.wrong = false;
        if (s.slots.every(Boolean)) {
          if (s.slots.map(t => t.text).join(" ") === s.en) {
            s.done = true; solved++; renderCard(si);
            hooks.onProgress(solved, S.length);
            if (solved === S.length && !revealed) hooks.onComplete();
            return;
          }
          s.wrong = true;
        }
        renderCard(si);
      }

      // ---- ドラッグ＆ドロップ（Pointer Events：マウス・タッチ共通。タップでも移動可）----
      function target(x, y, si) {
        const e = document.elementFromPoint(x, y); if (!e) return null;
        const c = e.closest(".slot,.bank"); if (!c) return null;
        const cd = c.closest(".sent"); return cd && +cd.dataset.s === si ? c : null;
      }
      function down(ev, si, t) {
        if ((ev.button != null && ev.button > 0) || locked || S[si].done || S[si].shown || t.locked) return;
        ev.preventDefault();
        const el = ev.currentTarget, sx = ev.clientX, sy = ev.clientY;
        let ghost = null, moved = false, over = null;
        try { el.setPointerCapture(ev.pointerId); } catch (e) {}
        const mv = e => {
          if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) < 6) return;
          if (!moved) { moved = true; ghost = el.cloneNode(true); ghost.classList.add("ghost"); document.body.appendChild(ghost); el.classList.add("drag"); }
          ghost.style.left = e.clientX + "px"; ghost.style.top = e.clientY + "px";
          const tg = target(e.clientX, e.clientY, si), sl = tg && tg.classList.contains("slot") ? tg : null;
          if (over !== sl) { if (over) over.classList.remove("over"); over = sl; if (over) over.classList.add("over"); }
        };
        const up = e => {
          el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
          if (ghost) ghost.remove(); if (over) over.classList.remove("over"); el.classList.remove("drag");
          if (e.type === "pointercancel") return;
          if (!moved) { tap(si, t); return; }
          const tg = target(e.clientX, e.clientY, si); if (!tg) return;
          if (tg.classList.contains("slot")) place(si, t, +tg.dataset.i); else toBank(si, t);
        };
        el.addEventListener("pointermove", mv); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
      }

      // ---- ひとり用アクション ----
      function hint() {
        const si = S.findIndex(s => !s.done && !s.shown); if (si < 0) return;
        const s = S[si], j = s.slots.findIndex((t, k) => !t || t.text !== s.words[k]); if (j < 0) return;
        const cand = s.bank.find(t => t.text === s.words[j]) ||
          s.slots.find((t, k) => t && !t.locked && k !== j && t.text === s.words[j] && s.words[k] !== t.text);
        if (cand) place(si, cand, j);
      }
      function reveal() {
        revealed = true;
        S.forEach((s, si) => { if (!s.done) { s.slots = s.toks.slice(); s.bank = []; s.shown = true; s.wrong = false; } });
        render();
      }

      init();
      return {
        get total() { return S.length; },
        lock(on) { locked = on; root.classList.toggle("locked", on); },
        destroy() { root.remove(); },
        actions: cfg.auto ? [] : [
          { label: "シャッフル", fn() { seed = Math.floor(Math.random() * 1e6); init(); hooks.onProgress(0, S.length); } },
          { label: "ヒント", fn: hint },
          { label: "正解を見る", fn: reveal }
        ]
      };
    }
};
