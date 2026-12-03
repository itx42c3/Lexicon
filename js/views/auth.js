// ようこそ画面：ログイン／新規登録／パスワード再設定
import {
  auth, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail
} from "../firebase.js";
import { $, onActions, setSegment } from "../ui.js";

let pendingNickname = "";
export const takePendingNickname = () => { const n = pendingNickname; pendingNickname = ""; return n; };

export function authErrorMessage(err) {
  const messages = {
    "auth/invalid-email": "メールアドレスの形式が正しくありません",
    "auth/user-not-found": "メールアドレスまたはパスワードが違います",
    "auth/invalid-credential": "メールアドレスまたはパスワードが違います",
    "auth/wrong-password": "メールアドレスまたはパスワードが違います",
    "auth/email-already-in-use": "このメールアドレスは既に登録されています",
    "auth/weak-password": "パスワードは6文字以上にしてください",
    "auth/requires-recent-login": "再認証が必要です。一度ログアウトして再ログインしてからお試しください",
    "auth/too-many-requests": "試行回数が多すぎます。しばらく待ってから再度お試しください",
    "auth/network-request-failed": "ネットワークエラーが発生しました"
  };
  return messages[err?.code] || err.message;
}

function mount(root) {
  let mode = "login";
  root.innerHTML = `
    <div class="welcome">
      <div class="welcome-intro">
        <h1 class="wordmark">Lexicon</h1>
        <div class="card ringed sample" aria-hidden="true">
          <span class="headword">lexicon</span>
          <span class="sample-ja">語彙、辞書</span>
        </div>
        <p>5問解いてチケット獲得。<br>ガチャで画面を着せ替え。<br>ランキングで競う。</p>
      </div>
      <form class="panel" novalidate>
        <div class="segment" role="group" aria-label="ログインか新規登録">
          <button type="button" data-seg="mode" data-value="login" data-action="mode">ログイン</button>
          <button type="button" data-seg="mode" data-value="register" data-action="mode">はじめて使う</button>
        </div>
        <label class="field" data-only="register">表示名
          <input name="nickname" maxlength="20" autocomplete="nickname" placeholder="例：こうめい">
        </label>
        <label class="field">メールアドレス
          <input name="email" type="email" autocomplete="email" autocapitalize="off" placeholder="user01@lexicon.local">
        </label>
        <label class="field">パスワード
          <span class="with-button">
            <input name="password" type="password" placeholder="6文字以上">
            <button type="button" class="btn btn-quiet" data-action="peek" aria-pressed="false">表示</button>
          </span>
        </label>
        <p class="form-msg" role="status"></p>
        <button class="btn btn-primary btn-block" type="submit"></button>
        <button type="button" class="link" data-action="reset" data-only="login">パスワードを忘れた</button>
      </form>
    </div>`;

  const form = $("form", root);
  const message = $(".form-msg", root);
  const submit = $("button[type=submit]", root);
  const say = (text, kind = "error") => { message.textContent = text; message.dataset.kind = kind; };

  const setMode = next => {
    mode = next;
    setSegment(root, "mode", mode);
    root.querySelectorAll("[data-only]").forEach(el => { el.hidden = el.dataset.only !== mode; });
    submit.textContent = mode === "login" ? "ログイン" : "アカウントを作成";
    form.password.autocomplete = mode === "login" ? "current-password" : "new-password";
    say("");
  };
  setMode("login");

  form.addEventListener("submit", async e => {
    e.preventDefault();
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!email || !password) return say("メールアドレスとパスワードを入力してください。");
    say("");
    const label = submit.textContent;
    submit.disabled = true;
    submit.textContent = "処理中…";
    pendingNickname = mode === "register" ? form.nickname.value.trim() : "";
    try {
      if (mode === "login") {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        try { await sendEmailVerification(cred.user); } catch { /* 確認メールは届かなくても使える */ }
      }
    } catch (err) {
      say(`${mode === "login" ? "ログイン" : "登録"}できませんでした：${authErrorMessage(err)}`);
    } finally {
      submit.disabled = false;
      submit.textContent = label;
    }
  });

  onActions(root, {
    mode: el => setMode(el.dataset.value),
    peek: el => {
      const show = form.password.type === "password";
      form.password.type = show ? "text" : "password";
      el.textContent = show ? "隠す" : "表示";
      el.setAttribute("aria-pressed", String(show));
    },
    reset: async () => {
      const email = form.email.value.trim();
      if (!email) return say("再設定するメールアドレスを入力してください。");
      try {
        await sendPasswordResetEmail(auth, email);
        say("パスワード再設定メールを送信しました。", "ok");
      } catch (err) {
        say(authErrorMessage(err));
      }
    }
  });
}

export default { mount };
