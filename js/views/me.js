// マイページ：着せ替え・称号、お知らせ、アカウント設定
import {
  auth, signOut, updatePassword, updateEmail, verifyBeforeUpdateEmail,
  deleteUser, EmailAuthProvider, reauthenticateWithCredential
} from "../firebase.js";
import { state, ownedIds } from "../state.js";
import { titleRarityOf, byRarityThenName } from "../logic.js";
import { equip, saveNickname, deleteProfileDoc } from "../data.js";
import { nameBand, titleBand, bandColors } from "../theme.js";
import { $, $$, esc, fmt, toast, busy, confirmDialog, onActions, setSegment } from "../ui.js";
import { authErrorMessage } from "./auth.js";

let tab = "dress";

function mount(root) {
  root.innerHTML = `
    <header class="hello" id="who"></header>
    <div class="segment tabs3" role="group" aria-label="マイページの内容">
      <button data-seg="tab" data-value="dress" data-action="tab">着せ替え</button>
      <button data-seg="tab" data-value="notices" data-action="tab">通知</button>
      <button data-seg="tab" data-value="account" data-action="tab">アカウント</button>
    </div>

    <div data-tab="dress">
      <h2>テーマ</h2>
      <div class="theme-grid" id="themes"></div>
      <h2>称号</h2>
      <ul class="rows" id="titles"></ul>
    </div>

    <div data-tab="notices">
      <h2>お知らせ</h2>
      <ul class="rows" id="notices"></ul>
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
      <div><dt>今月のスコア</dt><dd>${fmt(p.monthlyScore)}</dd></div>
      <div><dt>クリア</dt><dd>${fmt(p.clears)}</dd></div>
      <div><dt>アイテム</dt><dd>${owned.size}</dd></div>
    </dl>`;

  // 持っているものだけを、テーマ・称号それぞれレア度が高い順→名前の五十音順で表示する
  const mine = kind => state.items.filter(i => i.type === kind && owned.has(i.id)).sort(byRarityThenName);

  $("#themes", root).innerHTML = mine("theme").map(i => {
    const on = p.equippedTheme === i.theme;
    const c = bandColors(i.theme);
    return `
      <button class="swatch ${on ? "on" : ""}" data-action="equip" data-id="${esc(i.id)}" ${on ? "disabled" : ""}>
        <span class="chip" style="background:${c.bg};color:${c.text};border-color:${c.accent}">Aa<i style="background:${c.accent}"></i></span>
        <span class="swatch-name">${esc(i.name)}</span>
        <span class="muted">${esc(i.rarity || "N")} ${on ? "装備中" : "タップで装備"}</span>
      </button>`;
  }).join("") || `<p class="muted">読み込み中…</p>`;

  $("#titles", root).innerHTML = mine("title").map(i => {
    const on = p.equippedTitle === i.title;
    return `
      <li>
        <span class="grow"><span class="tag rarity-${titleRarityOf(i)}">${titleRarityOf(i)}</span> <strong>${esc(i.title)}</strong></span>
        <button class="btn btn-small" data-action="equip" data-id="${esc(i.id)}" ${on ? "disabled" : ""}>${on ? "装備中" : "装備する"}</button>
      </li>`;
  }).join("");

  // お知らせ（state.notices は新しい順）。未読には印を付ける
  const seen = new Set(p.seenNoticeIds || []);
  const noticeDate = t => {
    const d = t?.toDate ? t.toDate() : t ? new Date(t) : null;
    return d && !Number.isNaN(d.getTime()) ? d.toLocaleString("ja-JP") : "";
  };
  $("#notices", root).innerHTML = state.notices.map(n => `
    <li>
      <div class="grow">
        <strong>${esc(n.title || "お知らせ")}</strong> ${seen.has(n.id) ? "" : `<span class="tag tag-hot">未読</span>`}
        ${noticeDate(n.createdAt) ? `<div class="muted">${esc(noticeDate(n.createdAt))}</div>` : ""}
        <div>${esc(n.body || "")}</div>
      </div>
    </li>`).join("") || `<li class="empty">お知らせはまだありません。</li>`;
}

export default { mount, update };
