/* Lexicon Service Worker
 * 方針: 同一オリジンの静的ファイル（HTML/JS/CSS/画像/JSON）のみ対象。
 * 常にネットワーク優先で取得し、成功したらキャッシュを更新、失敗時のみキャッシュを返す。
 * これにより古い JS が残って更新が届かない事故を避ける。
 * Firebase / Firestore / Google Fonts / CDN など他オリジンには一切介入しない。
 */
const CACHE_NAME = "lexicon-v2";

self.addEventListener("install", (event) => {
  // 新しい SW を即時有効化する
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // 他オリジン（Firebase等）は素通し
  if (!url.protocol.startsWith("http")) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() =>
        caches.match(request, { ignoreSearch: true })
          .then((cached) => cached || Response.error())
      )
  );
});
