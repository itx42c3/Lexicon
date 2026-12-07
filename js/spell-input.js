// スペル問題の入力欄用：予測変換・全角文字を入れさせないための部品
// - スマホ：ネイティブキーボードを出さず、画面内の QWERTY キーボードで入力する
// - デスクトップ：全角文字など英単語に使わない文字の入力をその場で弾く

// スマホ判定：細かいポインタ（マウス等）がない端末、またはモバイル端末でタッチがある場合。
// タッチ対応の Windows ノート等（pointer: fine）では独自キーボードを出さない。
export function isTouchDevice() {
  if (typeof window === "undefined") return false;
  if (window.matchMedia?.("(pointer: coarse)").matches) return true;
  const touch = navigator.maxTouchPoints > 0 || "ontouchstart" in window;
  return touch && /Mobi|Android|iPhone|iPad|iPod/.test(navigator.userAgent || "");
}

// 英単語の答えに使える文字だけ残す：半角英字・ハイフン・アポストロフィ・半角空白。
// 全角英字・かな・漢字・全角空白・数字・記号はすべて落とす。
export const sanitizeSpellText = value =>
  String(value ?? "").replace(/[^A-Za-z' -]/g, "");

// 入力欄に「全角禁止」のガードを付ける（デスクトップ想定。スマホの独自キーボード経由の入力にも無害）。
// beforeinput で弾けるものは弾き、貼り付け・IME確定などで入ったものは input 時に除去する。
export function attachSpellGuard(input) {
  if (!input) return;
  input.setAttribute("autocomplete", "off");
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("autocorrect", "off");
  input.setAttribute("spellcheck", "false");
  input.setAttribute("lang", "en");

  input.addEventListener("beforeinput", e => {
    if (e.data == null) return; // 削除など data のない操作は通す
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
        if (/[^A-Za-z' -]/.test(input.value[i])) n++;
      }
      return n;
    };
    const removedStart = removedBefore(start), removedEnd = removedBefore(end);
    input.value = cleaned;
    try { input.setSelectionRange(start - removedStart, end - removedEnd); } catch { /* 対応外の入力欄では無視 */ }
  };
  input.addEventListener("input", clean);
  input.addEventListener("compositionend", clean);
}

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];

// スマホ用 QWERTY キーボードを作る。input は readonly にしてある前提で、
// タップした文字をカーソル位置に挿入する（予測変換・IME は一切通らない）。
// 小文字のみ：答えの判定は大文字小文字を区別しないため。
export function createSpellKeyboard(input) {
  const kbd = document.createElement("div");
  kbd.className = "spell-kbd";
  kbd.setAttribute("aria-label", "英字キーボード");

  const insert = text => {
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + text + input.value.slice(end);
    const pos = start + text.length;
    try { input.setSelectionRange(pos, pos); } catch { /* 対応外では無視 */ }
    input.dispatchEvent(new Event("input", { bubbles: true }));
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

  const makeKey = (label, text, { wide = false, ariaLabel = null } = {}) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `spell-key${wide ? " spell-key-wide" : ""}`;
    b.textContent = label;
    if (ariaLabel) b.setAttribute("aria-label", ariaLabel);
    // ボタンのタップで入力欄のフォーカスが外れないようにする
    b.addEventListener("pointerdown", e => e.preventDefault());
    b.addEventListener("mousedown", e => e.preventDefault());
    b.addEventListener("click", () => insert(text));
    return b;
  };

  for (const row of ROWS) {
    const rowEl = document.createElement("div");
    rowEl.className = "spell-kbd-row";
    for (const ch of row) rowEl.appendChild(makeKey(ch, ch));
    if (row === "zxcvbnm") {
      const bs = document.createElement("button");
      bs.type = "button";
      bs.className = "spell-key spell-key-wide";
      bs.textContent = "⌫";
      bs.setAttribute("aria-label", "1文字消す");
      bs.addEventListener("pointerdown", e => e.preventDefault());
      bs.addEventListener("mousedown", e => e.preventDefault());
      bs.addEventListener("click", backspace);
      rowEl.appendChild(bs);
    }
    kbd.appendChild(rowEl);
  }
  // 下段：ハイフン・アポストロフィ・空白（next-door / X chromosome のような単語用）
  const bottom = document.createElement("div");
  bottom.className = "spell-kbd-row";
  bottom.appendChild(makeKey("-", "-", { wide: true, ariaLabel: "ハイフン" }));
  bottom.appendChild(makeKey("'", "'", { wide: true, ariaLabel: "アポストロフィ" }));
  bottom.appendChild(makeKey("space", " ", { wide: true, ariaLabel: "空白" }));
  kbd.appendChild(bottom);
  return kbd;
}
