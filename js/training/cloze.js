// コミュニケーション（長文）：穴埋め
import { toast } from "../ui.js";

  const RATIO = { easy: 0.2, normal: 0.4, hard: 0.7 };
  function rng(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const norm = s => s.replace(/[’‘]/g, "'").toLowerCase().trim();

export default {
    label: "コミュニケーション",
    hint: "空欄の数が変わります（穴埋め）",
    catalog() {
      return window.LESSONS.map(l => {
        const m = l.title.match(/^Lesson (\d+) Section (\d+)：(.*)$/);
        return { key: l.title, lesson: m ? +m[1] : 0, section: m ? +m[2] : 1, name: m ? m[3] : l.title, title: l.title };
      });
    },
    mount(box, cfg, hooks) {
      const lesson = window.LESSONS.find(l => l.title === cfg.key);
      const root = document.createElement("div"); root.className = "cloze"; box.appendChild(root);
      let seed = cfg.seed, revealed = false;
      const inputs = () => [...root.querySelectorAll("input")];

      function build() {
        const r = rng(seed), ratio = RATIO[cfg.level] || 0.4;
        revealed = false; root.innerHTML = "";
        lesson.sections.forEach(sec => {
          const h = document.createElement("h2"); h.textContent = sec.title; root.appendChild(h);
          sec.chunks.forEach(([en, ja, sp]) => {
            if (sp) { const s = document.createElement("div"); s.className = "spk"; s.textContent = sp; root.appendChild(s); }
            const c = document.createElement("div"); c.className = "chunk";
            const e = document.createElement("div"); e.className = "en";
            en.split(" ").forEach((w, i) => {
              if (i) e.appendChild(document.createTextNode(" "));
              const m = w.match(/^([^A-Za-z0-9]*)(.*[A-Za-z0-9%])?(.*)$/), core = m[2] || "";
              if (core.length >= 3 && r() < ratio) {
                e.appendChild(document.createTextNode(m[1]));
                const inp = document.createElement("input");
                inp.dataset.a = core; inp.autocomplete = "off"; inp.autocapitalize = "off"; inp.spellcheck = false;
                inp.style.width = (core.length * 0.62 + 0.8) + "em";
                e.appendChild(inp); e.appendChild(document.createTextNode(m[3]));
              } else e.appendChild(document.createTextNode(w));
            });
            const j = document.createElement("div"); j.className = "ja"; j.textContent = ja;
            c.appendChild(e); c.appendChild(j); root.appendChild(c);
          });
        });
      }

      root.addEventListener("keydown", e => {
        if (e.target.tagName === "INPUT" && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault(); const l = inputs(), i = l.indexOf(e.target); (l[i + 1] || l[0]).focus();
        }
      });
      root.addEventListener("input", e => {
        const i = e.target; if (i.tagName !== "INPUT") return;
        i.classList.remove("ok", "ng");
        if (!cfg.auto) return;
        // 対戦：正解した瞬間に確定して次の空欄へ
        if (norm(i.value) === norm(i.dataset.a)) {
          i.classList.add("ok"); i.readOnly = true;
          const l = inputs(), idx = l.indexOf(i);
          const next = l.slice(idx + 1).find(x => !x.readOnly) || l.find(x => !x.readOnly);
          if (next) next.focus(); else i.blur();
          const n = l.filter(x => x.readOnly).length;
          hooks.onProgress(n, l.length);
          if (n === l.length) hooks.onComplete();
        }
      });

      function check() {
        const l = inputs(); let ok = 0;
        l.forEach(i => {
          const good = norm(i.value) === norm(i.dataset.a);
          i.classList.toggle("ok", good); i.classList.toggle("ng", !good && i.value !== ""); if (good) ok++;
        });
        toast(ok + " / " + l.length + " 正解");
        if (ok === l.length && !revealed) hooks.onComplete();
      }
      function hint() {
        const t = inputs().find(i => norm(i.value) !== norm(i.dataset.a)); if (!t) return;
        const a = t.dataset.a, v = t.value, prefixOk = v && norm(a.slice(0, v.length)) === norm(v);
        t.value = a.slice(0, Math.min(a.length, (prefixOk ? v.length : 0) + 1)); t.focus();
      }
      function show() { revealed = true; inputs().forEach(i => { i.value = i.dataset.a; i.classList.remove("ng"); i.classList.add("ok"); }); }

      build();
      return {
        get total() { return inputs().length; },
        lock(on) { inputs().forEach(i => { i.disabled = on; }); },
        destroy() { root.remove(); },
        actions: cfg.auto ? [] : [
          { label: "シャッフル", fn() { seed = Math.floor(Math.random() * 1e6); build(); } },
          { label: "ヒント", fn: hint },
          { label: "答え合わせ", primary: true, fn: check },
          { label: "正解を見る", fn: show }
        ]
      };
    }
};
