/* ============================================================
   입찰 보조 — 서비스 워커 (오프라인 캐시)
   앱 파일은 캐시 우선, 나라장터 API 응답은 캐시하지 않습니다.
   파일을 고치면 CACHE_VERSION 을 올려 주세요.
   ============================================================ */
const CACHE_VERSION = 'bid-assistant-v1.0.10';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app-core.js',
  './app-api.js',
  './app.js',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => {
      // HTTP 캐시에 남은 예전 파일이 아닌 서버의 최신 파일을 담는다
      const requests = APP_SHELL.map((url) => new Request(url, { cache: 'reload' }));
      return cache.addAll(requests).catch(() => null);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

function isApiRequest(url) {
  return url.hostname === 'apis.data.go.kr' || url.hostname === 'script.google.com';
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }

  // API 호출은 항상 네트워크 (캐시 금지)
  if (isApiRequest(url)) return;

  // 페이지 이동: 네트워크 우선, 실패하면 캐시된 index
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE_VERSION).then((c) => c.put('./index.html', copy)).catch(() => {});
        return res;
      }).catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./')))
    );
    return;
  }

  // 같은 출처 파일: 캐시 우선 + 백그라운드 갱신
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((hit) => {
        const network = fetch(req).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        }).catch(() => hit);
        return hit || network;
      })
    );
    return;
  }

  // 외부 CDN(SheetJS 등): 캐시 우선, 없으면 받아서 저장
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      const copy = res.clone();
      caches.open(CACHE_VERSION).then((c) => c.put(req, copy)).catch(() => {});
      return res;
    }).catch(() => hit))
  );
});
