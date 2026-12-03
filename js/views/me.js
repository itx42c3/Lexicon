// マイページ：着せ替え・称号、UIの申請、アカウント設定
import {
  auth, signOut, updatePassword, updateEmail, verifyBeforeUpdateEmail,
  deleteUser, EmailAuthProvider, reauthenticateWithCredential
} from "../firebase.js";
import { state, ownedIds } from "../state.js";
import { titleRarityOf } from "../logic.js";
import { equip, requestUiItem, saveNickname, deleteProfileDoc } from "../data.js";
import { nameBand, titleBand, bandColors } from "../theme.js";
import { $, $$, esc, fmt, toast, busy, confirmDialog, onActions, setSegment } from "../ui.js";
import { authErrorMessage } from "./auth.js";

let tab = "dress";
const COLOR_FIELDS = [
  ["bg", "背景", "#fff7ed"], ["surface", "パネル", "#ffffff"], ["text", "文字", "#1e293b"],
  ["muted", "サブ文字", "#64748b"], ["accent", "アクセント", "#ea580c"], ["border", "枠線", "#cbd5e1"]
];
const REWARD_UNIT = { clears: ["クリア", "回"], score: ["累計", "pt"], battles: ["対戦", "回"] };

function mount(root) {
  root.innerHTML = `
    <header class="hello" id="who"></header>
    <div class="segment tabs3" role="group" aria-label="マイページの内容">
      <button data-seg="tab" data-value="dress" data-action="tab">着せ替え</button>
      <button data-seg="tab" data-value="request" data-action="tab">デザイン申請</button>
      <button data-seg="tab" data-value="account" data-action="tab">アカウント</button>
    </div>

    <div data-tab="dress">
      <h2>テーマ</h2>
      <div class="theme-grid" id="themes"></div>
      <h2>称号</h2>
      <ul class="rows" id="titles"></ul>
    </div>

    <div data-tab="request">
      <form class="panel stack" id="req" novalidate>
        <p class="muted">承認されると、ガチャの景品に追加されます。</p>
        <label class="field">種類<select name="type"><option value="theme">UIテーマ</option><option value="title">称号</option></select></label>
        <label class="field">名前<input name="itemName" placeholder="夕焼けテーマ"></label>
        <label class="field">レア度
          <select name="rarity"><option>N</option><option selected>R</option><option>SR</option><option>SSR</option><option>UR</option></select>
        </label>
        <label class="field" id="req-title-row">称号の文字列<input name="titleText" placeholder="夕焼けの勇者"></label>
        <div id="req-colors">
          <div class="color-grid">
            ${COLOR_FIELDS.map(([key, label, value]) => `<label>${label}<input type="color" name="c-${key}" value="${value}"></label>`).join("")}
          </div>
          <div class="preview" id="preview" aria-hidden="true">
            <div class="preview-card"><strong>resilient</strong><span class="preview-muted">こんな見た目になります</span><span class="preview-btn">ボタン</span></div>
          </div>
        </div>
        <button class="btn btn-primary">追加を申請</button>
      </form>
    </div>

    <div data-tab="account">
      <p class="muted">現在のメールアドレス：<span id="email"></span></p>
      <form class="panel stack" id="nick">
        <h2>ニックネーム</h2>
        <label class="field">新しいニックネーム<input name="nickname" maxlength="20"></label>
        <button class="btn">変更する</button>
      </form>
      <section class="panel stack">
        <h2>メールアドレス・パスワード</h2>
        <label class="field">現在のパスワード（変更と削除に必要）<input type="password" id="current-pw" autocomplete="current-password"></label>
        <form class="stack" id="mail">
          <label class="field">新しいメールアドレス<input type="email" name="newEmail" autocapitalize="off" autocomplete="email"></label>
          <button class="btn">メールアドレスを変更</button>
        </form>
        <form class="stack" id="pass">
          <label class="field">新しいパスワード（6文字以上）<input type="password" name="newPassword" autocomplete="new-password"></label>
          <button class="btn">パスワードを変更</button>
        </form>
      </section>
      <button class="btn btn-block" data-action="logout">ログアウト</button>
      <section class="panel danger-zone">
        <h2>アカウント削除</h2>
        <p class="muted">プロフィールとログイン情報が消え、元に戻せません。上の「現在のパスワード」も入力してください。</p>
        <button class="btn btn-danger" data-action="delete">アカウントを削除する</button>
      </section>
    </div>`;

  mountRequestForm(root);
  mountAccountForms(root);
  $("#nick", root).nickname.value = state.profile.nickname || "";

  onActions(root, {
    tab: el => { tab = el.dataset.value; update(root); },
    equip: el => {
      const item = state.items.find(i => i.id === el.dataset.id);
      if (item) busy(el, () => equip(item), "装備を保存できませんでした");
    },
    logout: el => busy(el, () => signOut(auth), "ログアウトできませんでした"),
    delete: el => deleteAccount(el, root)
  });
}

function mountRequestForm(root) {
  const form = $("#req", root);
  const preview = () => {
    const box = $("#preview", root);
    for (const [key] of COLOR_FIELDS) box.style.setProperty(`--p-${key}`, form[`c-${key}`].value);
  };
  const syncType = () => {
    const isTitle = form.type.value === "title";
    $("#req-title-row", root).hidden = !isTitle;
    $("#req-colors", root).hidden = isTitle;
    // SSR／UR は称号だけ
    [...form.rarity.options].forEach(o => { o.disabled = !isTitle && (o.value === "SSR" || o.value === "UR"); });
    if (form.rarity.selectedOptions[0]?.disabled) form.rarity.value = "SR";
  };
  form.type.addEventListener("change", syncType);
  form.addEventListener("input", preview);
  syncType();
  preview();

  form.addEventListener("submit", e => {
    e.preventDefault();
    const type = form.type.value;
    const name = form.itemName.value.trim();
    if (!name) return toast("名前を入力してください。", "error");
    const payload = { type, name, rarity: form.rarity.value };
    const exists = (kind, key, value) =>
      state.items.some(i => i.type === kind && i[key] === value) || state.uiRequests.some(r => r.type === kind && r[key] === value);
    if (type === "title") {
      payload.title = form.titleText.value.trim();
      if (!payload.title) return toast("称号の文字列を入力してください。", "error");
      if (exists("title", "title", payload.title)) return toast("その称号はすでに存在するか、申請中です。", "error");
    } else {
      if (exists("theme", "name", name)) return toast("そのテーマ名はすでに存在するか、申請中です。", "error");
      const c = key => form[`c-${key}`].value;
      payload.colors = {
        bg: c("bg"), surface: c("surface"), surfaceAlt: c("surface"), text: c("text"),
        muted: c("muted"), accent: c("accent"), accentText: "#ffffff", border: c("border")
      };
    }
    busy($("button", form), async () => {
      await requestUiItem(payload);
      form.itemName.value = form.titleText.value = "";
      toast("申請しました。承認されるとガチャに追加されます。");
    }, "申請できませんでした");
  });
}

// メール／パスワードの変更と削除の前に、現在のパスワードで再認証する
async function reauthenticate(root) {
  const password = $("#current-pw", root).value;
  if (!password) throw new Error("現在のパスワードを入力してください。");
  await reauthenticateWithCredential(state.user, EmailAuthProvider.credential(state.user.email, password));
}

function accountAction(button, task, failMessage) {
  return busy(button, async () => {
    try { await task(); }
    catch (err) { throw new Error(authErrorMessage(err)); }
  }, failMessage);
}

function mountAccountForms(root) {
  $("#nick", root).addEventListener("submit", e => {
    e.preventDefault();
    const name = e.target.nickname.value.trim();
    if (!name) return toast("ニックネームを入力してください。", "error");
    busy($("button", e.target), async () => {
      await saveNickname(name);
      toast(`ニックネームを「${name}」に変更しました。`);
    }, "変更できませんでした");
  });

  $("#mail", root).addEventListener("submit", e => {
    e.preventDefault();
    const email = e.target.newEmail.value.trim();
    if (!email) return toast("新しいメールアドレスを入力してください。", "error");
    accountAction($("button", e.target), async () => {
      await reauthenticate(root);
      if (typeof verifyBeforeUpdateEmail === "function") {
        await verifyBeforeUpdateEmail(state.user, email); // リンクを開くまで変更されない
        toast(`確認メールを ${email} に送りました。リンクを開くと変更が完了します。`);
      } else {
        await updateEmail(state.user, email);
        toast("メールアドレスを変更しました。");
        update(root);
      }
    }, "メールアドレスを変更できませんでした");
  });

  $("#pass", root).addEventListener("submit", e => {
    e.preventDefault();
    const next = e.target.newPassword.value;
    if (next.length < 6) return toast("新しいパスワードは6文字以上にしてください。", "error");
    accountAction($("button", e.target), async () => {
      await reauthenticate(root);
      await updatePassword(state.user, next);
      e.target.newPassword.value = "";
      $("#current-pw", root).value = "";
      toast("パスワードを変更しました。");
    }, "パスワードを変更できませんでした");
  });
}

async function deleteAccount(button, root) {
  if (!$("#current-pw", root).value) {
    $("#current-pw", root).focus();
    return toast("現在のパスワードを入力してください。", "error");
  }
  const ok = await confirmDialog({
    title: "アカウントを削除しますか？", body: "スコアや集めたアイテムも消えます。元に戻せません。",
    ok: "削除する", danger: true
  });
  if (!ok) return;
  accountAction(button, async () => {
    await reauthenticate(root);
    await deleteProfileDoc();
    await deleteUser(state.user);
  }, "アカウントを削除できませんでした");
}

function update(root) {
  const p = state.profile;
  if (!p) return;
  setSegment(root, "tab", tab);
  $$("[data-tab]", root).forEach(el => { el.hidden = el.dataset.tab !== tab; });
  $("#email", root).textContent = state.user.email;
  const owned = ownedIds();
  $("#who", root).innerHTML = `
    <div class="who">${nameBand(p.nickname || "プレイヤー", p.equippedTheme)} ${titleBand(p.equippedTitle)}</div>
    <dl class="stats">
      <div><dt>累計スコア</dt><dd>${fmt(p.score)}</dd></div>
      <div><dt>クリア</dt><dd>${fmt(p.clears)}</dd></div>
      <div><dt>アイテム</dt><dd>${owned.size}</dd></div>
    </dl>`;

  // 持っていないものも並べて、集める目標が見えるようにする（限定品は入手後に表示）
  const visible = state.items.filter(i => owned.has(i.id) || !i.limitedOnly);
  const sorted = kind => visible.filter(i => i.type === kind).sort((a, b) => owned.has(b.id) - owned.has(a.id));

  $("#themes", root).innerHTML = sorted("theme").map(i => {
    const has = owned.has(i.id);
    const on = p.equippedTheme === i.theme;
    const c = bandColors(i.theme);
    return `
      <button class="swatch ${on ? "on" : ""}" data-action="equip" data-id="${esc(i.id)}" ${has && !on ? "" : "disabled"}>
        <span class="chip" style="background:${c.bg};color:${c.text};border-color:${c.accent}">Aa<i style="background:${c.accent}"></i></span>
        <span class="swatch-name">${esc(i.name)}</span>
        <span class="muted">${esc(i.rarity || "N")} ${on ? "装備中" : has ? "タップで装備" : "ガチャで入手"}</span>
      </button>`;
  }).join("") || `<p class="muted">読み込み中…</p>`;

  $("#titles", root).innerHTML = sorted("title").map(i => {
    const has = owned.has(i.id);
    const on = p.equippedTitle === i.title;
    let hint = "";
    if (!has && i.reward) {
      const [label, unit] = REWARD_UNIT[i.reward.kind] || ["", ""];
      hint = `<span class="muted">${label}${fmt(i.reward.threshold)}${unit}で獲得（現在${fmt(p[i.reward.kind])}）</span>
        <progress max="${num(i.reward.threshold)}" value="${num(Math.min(p[i.reward.kind] ?? 0, i.reward.threshold))}"></progress>`;
    } else if (!has) hint = `<span class="muted">ガチャで入手</span>`;
    return `
      <li class="${has ? "" : "locked"}">
        <span class="grow"><span class="tag rarity-${titleRarityOf(i)}">${titleRarityOf(i)}</span> <strong>${esc(i.title)}</strong>${hint}</span>
        ${has ? `<button class="btn btn-small" data-action="equip" data-id="${esc(i.id)}" ${on ? "disabled" : ""}>${on ? "装備中" : "装備する"}</button>` : ""}
      </li>`;
  }).join("");
}
const num = v => Number(v) || 0;

export default { mount, update };
