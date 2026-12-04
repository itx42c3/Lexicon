// 共通の部品：エスケープ、通知、確認ダイアログ、ボタンの処理中表示
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = value => String(value ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// style 属性に入れる色は #hex だけ許可する
export const safeColor = (value, fallback) => (/^#[0-9a-f]{3,8}$/i.test(value || "") ? value : fallback);

export const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
export const fmt = value => num(value).toLocaleString("ja-JP");

const ICONS = {
  home: '<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>',
  gacha: '<circle cx="12" cy="9" r="6"/><path d="M6 9h12M7 15l-2 6h14l-2-6"/>',
  reward: '<path d="M4 11h16v10H4zM3 7h18v4H3zM12 7v14"/><path d="M12 7C9 2 5 5 8 7M12 7c3-5 7-2 4 0"/>',
  ranking: '<path d="M4 20v-7h4v7M10 20V4h4v16M16 20v-10h4v10"/>',
  words: '<rect x="3" y="6" width="18" height="13" rx="2"/><circle cx="7" cy="10" r="1.2"/><path d="M11 11h6M7 15h10"/>',
  me: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 4-7 8-7s7 2 8 7"/>',
  admin: '<path d="M12 3 20 6v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  ticket: '<path d="M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4z"/><path d="M14 7v10" stroke-dasharray="2 2"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>'
};
export const icon = name =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

export function toast(message, kind = "ok") {
  const box = $("#toasts");
  const el = document.createElement("div");
  el.className = `toast toast-${kind}`;
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.textContent = message;
  box.append(el);
  while (box.children.length > 3) box.firstElementChild.remove();
  setTimeout(() => el.remove(), kind === "error" ? 6000 : 3500);
}

export function confirmDialog({ title, body = "", ok = "OK", cancel = "キャンセル", danger = false }) {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "sheet";
    dialog.innerHTML = `
      <form method="dialog">
        <h2>${esc(title)}</h2>
        ${body ? `<p>${esc(body)}</p>` : ""}
        <div class="sheet-actions">
          <button class="btn" value="cancel" autofocus>${esc(cancel)}</button>
          <button class="btn ${danger ? "btn-danger" : "btn-primary"}" value="ok">${esc(ok)}</button>
        </div>
      </form>`;
    dialog.addEventListener("close", () => { dialog.remove(); resolve(dialog.returnValue === "ok"); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

// お知らせダイアログ（新しい順に並べて表示）。閉じたら解決する
export function noticeDialog(notices) {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "sheet";
    const date = t => {
      const d = t?.toDate ? t.toDate() : t ? new Date(t) : null;
      return d && !Number.isNaN(d.getTime()) ? d.toLocaleString("ja-JP") : "";
    };
    dialog.innerHTML = `
      <form method="dialog">
        <h2>お知らせ</h2>
        ${notices.map(n => `
          <h3>${esc(n.title || "お知らせ")}</h3>
          ${date(n.createdAt) ? `<p class="muted">${esc(date(n.createdAt))}</p>` : ""}
          <p>${esc(n.body || "")}</p>`).join("")}
        <div class="sheet-actions">
          <button class="btn btn-primary" value="ok" autofocus>閉じる</button>
        </div>
      </form>`;
    dialog.addEventListener("close", () => { dialog.remove(); resolve(); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

// 処理中はボタンを押せなくして二重実行を防ぐ。失敗はまとめて通知する
export async function busy(button, task, failMessage = "処理に失敗しました") {
  if (button?.dataset.busy) return false;
  if (button) { button.dataset.busy = "1"; button.disabled = true; }
  try {
    await task();
    return true;
  } catch (err) {
    const reason = err.code === "permission-denied"
      ? "権限がありません。firestore.rules を Firebase コンソールで公開してください。"
      : err.message;
    toast(`${failMessage}：${reason}`, "error");
    return false;
  } finally {
    if (button) { delete button.dataset.busy; button.disabled = false; }
  }
}

// data-action 属性を持つ要素のクリックを1か所で受ける
export function onActions(root, handlers) {
  root.addEventListener("click", event => {
    const el = event.target.closest("[data-action]");
    if (!el || !root.contains(el) || el.disabled) return;
    handlers[el.dataset.action]?.(el, event);
  });
}

export function setSegment(root, name, value) {
  $$(`[data-seg="${name}"]`, root).forEach(b => b.setAttribute("aria-pressed", String(b.dataset.value === String(value))));
}
