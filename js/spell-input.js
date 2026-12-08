// スペル問題の入力欄用：予測変換・全角文字を入れさせないための部品
// - スマホ：ネイティブキーボードを出さず、画面内の QWERTY キーボードで入力する
// - デスクトップ：全角文字など半角英数字・記号以外の文字の入力をその場で弾く

// スマホ判定：細かいポインタがなく、タッチが主の端末。
// マウスやトラックパッドがある端末（タッチ対応ノートPCや、キーボード付きiPad）では
// 独自キーボードを出さず、物理キーボードでの入力を優先する。
export function isTouchDevice() {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(pointer: fine)").matches) return false;
  if (window.matchMedia?.("(pointer: coarse)").matches) return true;
  const touch = navigator.maxTouchPoints > 0 || "ontouchstart" in window;
  return touch && /Mobi|Android|iPhone|iPad|iPod/.test(navigator.userAgent || "");
}

// 半角 ASCII の印字可能文字だけ残す（半角英数字・ハイフン・アポストロフィ・空白・記号）。
// 全角英字・かな・漢字・全角空白・絵文字はすべて落とす。
// typographic アポストロフィ（’‘）は半角の ' に直して残す。
export const sanitizeSpellText = value =>
  String(value ?? "").replace(/[’‘]/g, "'").replace(/[^\x20-\x7E]/g, "");

// 入力欄に「全角禁止」のガードを付ける（デスクトップ想定。スマホの独自キーボード経由の入力にも無害）。
// beforeinput で弾けるものは弾き、貼り付け・IME確定などで入ったものは input 時に除去する。
export function attachSpellGuard(input) {
  if (!input) return;
  input.setAttribute("autocomplete", "off");
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("autocorrect", "off");
  input.setAttribute("spellcheck", "false");
  input.setAttribute("lang", "en");

  // 変換中（IMEの編集中）は弾かない：編集中の文字を除去すると変換自体が壊れて
  // キーボードで何も打てなくなる。確定したあと compositionend で除去する。
  input.addEventListener("beforeinput", e => {
    if (e.data == null || e.isComposing || e.inputType === "insertCompositionText") return; // 削除など data のない操作は通す
    if (sanitizeSpellText(e.data) !== e.data) e.preventDefault();
  });
  const clean = () => {
    const cleaned = sanitizeSpellText(input.value);
    if (cleaned === input.value) return;
    // カーソル位置を保ったまま除去する（除去された文字の分だけ前にずらす）
    const start = input.selectionStart ?? cleaned.length;
    const end = input.selectionEnd ?? cleaned.length;
    const removedBefore = pos => {
      let n = 0;
      for (let i = 0; i < Math.min(pos, input.value.length); i++) {
        if (sanitizeSpellText(input.value[i]) === "") n++;
      }
      return n;
    };
    const removedStart = removedBefore(start), removedEnd = removedBefore(end);
    input.value = cleaned;
    try { input.setSelectionRange(start - removedStart, end - removedEnd); } catch { /* 対応外の入力欄では無視 */ }
  };
  input.addEventListener("input", e => { if (!e.isComposing) clean(); });
  input.addEventListener("compositionend", clean);
}

// キーのアイコン（文字の ⇧ ⌫ ⏎ は環境で見た目が崩れるので SVG で描く）
const ICON_SHIFT = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M12 3.5 20 11h-4.5v9.5h-7V11H4L12 3.5Z"/></svg>';
const ICON_BACKSPACE = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M21 5.5H9.8L2.5 12l7.3 6.5H21a1 1 0 0 0 1-1v-11a1 1 0 0 0-1-1Z"/><path d="m13.8 9.2 4.6 5.6M18.4 9.2l-4.6 5.6"/></svg>';
const ICON_RETURN = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/></svg>';

// iOS キーボード風の配置：
// 英字：qwertyuiop / asdfghjkl（字下げ） / ⇧ zxcvbnm ⌫ / 123 space ⏎
// 数字：1234567890 / -/:;()$&@"（字下げ） / .,?!' ⌫ / ABC space ⏎
// ⇧は1文字だけ大文字にする（答えの判定は大文字小文字を区別しない）。⏎は解答する。
export function createSpellKeyboard(input) {
  const kbd = document.createElement("div");
  kbd.className = "spell-kbd";
  kbd.setAttribute("aria-label", "英字キーボード");
  let layout = "letters"; // "letters" | "numbers"
  let shift = false;

  const insert = text => {
    if (shift && /^[a-z]$/.test(text)) { text = text.toUpperCase(); shift = false; }
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + text + input.value.slice(end);
    const pos = start + text.length;
    try { input.setSelectionRange(pos, pos); } catch { /* 対応外では無視 */ }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    render();
    input.focus({ preventScroll: true });
  };
  const backspace = () => {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    if (start !== end) {
      input.value = input.value.slice(0, start) + input.value.slice(end);
      try { input.setSelectionRange(start, start); } catch { /* 対応外では無視 */ }
    } else if (start > 0) {
      input.value = input.value.slice(0, start - 1) + input.value.slice(start);
      try { input.setSelectionRange(start - 1, start - 1); } catch { /* 対応外では無視 */ }
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus({ preventScroll: true });
  };
  const submit = () => { input.form?.requestSubmit?.(); };

  // 物理キーボード対応：入力欄は readonly でも keydown は届くので、
  // 独自キーボード表示中でもハードウェアキーボード（キーボード付きiPadやタッチ対応PC）で打てるようにする。
  input.addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (e.key === "Backspace") { e.preventDefault(); backspace(); }
    else if (e.key === "Enter") { e.preventDefault(); submit(); }
    else if (e.key.length === 1 && sanitizeSpellText(e.key) === e.key) { e.preventDefault(); insert(e.key); }
  });

  const makeKey = (label, onClick, { wide = false, func = false, active = false, ariaLabel = null, svg = null } = {}) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `spell-key${wide ? " spell-key-wide" : ""}${func ? " spell-key-func" : ""}${active ? " is-active" : ""}`;
    if (svg) b.innerHTML = svg;
    else b.textContent = label;
    if (ariaLabel) b.setAttribute("aria-label", ariaLabel);
    if (active) b.setAttribute("aria-pressed", "true");
    // ボタンのタップで入力欄のフォーカスが外れないようにする
    b.addEventListener("pointerdown", e => e.preventDefault());
    b.addEventListener("mousedown", e => e.preventDefault());
    b.addEventListener("click", onClick);
    return b;
  };
  const row = (keys, { indented = false } = {}) => {
    const rowEl = document.createElement("div");
    rowEl.className = `spell-kbd-row${indented ? " spell-kbd-row-indented" : ""}`;
    for (const k of keys) rowEl.appendChild(k);
    return rowEl;
  };

  function render() {
    kbd.replaceChildren();
    kbd.setAttribute("aria-label", layout === "letters" ? "英字キーボード" : "数字キーボード");
    if (layout === "letters") {
      kbd.appendChild(row("qwertyuiop".split("").map(ch => makeKey(ch, () => insert(ch)))));
      kbd.appendChild(row("asdfghjkl".split("").map(ch => makeKey(ch, () => insert(ch))), { indented: true }));
      const row3 = [makeKey("", () => { shift = !shift; render(); }, { func: true, active: shift, ariaLabel: "シフト", svg: ICON_SHIFT })];
      for (const ch of "zxcvbnm") row3.push(makeKey(ch, () => insert(ch)));
      row3.push(makeKey("", backspace, { func: true, ariaLabel: "1文字消す", svg: ICON_BACKSPACE }));
      kbd.appendChild(row(row3));
      kbd.appendChild(row([
        makeKey("123", () => { layout = "numbers"; shift = false; render(); }, { func: true, ariaLabel: "数字キーボードに切り替え" }),
        makeKey("", () => insert(" "), { wide: true, ariaLabel: "空白" }),
        makeKey("", submit, { func: true, ariaLabel: "解答する", svg: ICON_RETURN }),
      ]));
    } else {
      kbd.appendChild(row("1234567890".split("").map(ch => makeKey(ch, () => insert(ch)))));
      kbd.appendChild(row("-/:;()$&@\"".split("").map(ch => makeKey(ch, () => insert(ch))), { indented: true }));
      const row3 = [];
      for (const ch of ".,?!'") row3.push(makeKey(ch, () => insert(ch)));
      row3.push(makeKey("", backspace, { func: true, ariaLabel: "1文字消す", svg: ICON_BACKSPACE }));
      kbd.appendChild(row(row3));
      kbd.appendChild(row([
        makeKey("ABC", () => { layout = "letters"; render(); }, { func: true, ariaLabel: "英字キーボードに切り替え" }),
        makeKey("", () => insert(" "), { wide: true, ariaLabel: "空白" }),
        makeKey("", submit, { func: true, ariaLabel: "解答する", svg: ICON_RETURN }),
      ]));
    }
  }

  render();
  return kbd;
}
