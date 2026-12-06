// Firebase の初期化と、アプリで使う関数の窓口。設定値を変えるときはこのファイルだけ。
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

export {
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  sendPasswordResetEmail, sendEmailVerification, updatePassword, updateEmail,
  verifyBeforeUpdateEmail, deleteUser, EmailAuthProvider, reauthenticateWithCredential
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";

export {
  doc, getDoc, setDoc, updateDoc, collection, increment, arrayUnion, runTransaction,
  writeBatch, getDocs, addDoc, deleteDoc, query, orderBy, limit, serverTimestamp, where
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCGOpyLOeaSmRhNflIsx4KmZai_Dxw5MWw",
  authDomain: "lexicon-88232.firebaseapp.com",
  projectId: "lexicon-88232",
  storageBucket: "lexicon-88232.firebasestorage.app",
  messagingSenderId: "573933201878",
  appId: "1:573933201878:web:dda18634fa60215f9edc77"
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

// 管理者（Firebase Auth のメールアドレスで判定。firestore.rules と揃える）
export const ADMIN_EMAILS = ["mei.kome.yh.1230@gmail.com", "itx42c3@gmail.com"];
