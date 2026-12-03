// 빌드할 때 vite.config.ts가 버전과 파일 목록 자리표시자를 채워 sw.js로 내보낸다.
// - 설치: 앱 화면 파일은 모두 받아야 설치 성공, 모델·이미지는 받을 수 있는 만큼 받는다.
// - 새 버전은 열린 탭에 강제로 적용하지 않는다(수업 중 바뀌지 않게). 교사 화면에서만 적용.
const VERSION = '__VERSION__';
const FILES = __FILES__;
// 캐시 이름은 앱 경로와 버전으로 한정한다(같은 도메인의 다른 앱 캐시를 지우지 않게).
const PREFIX = `hh:${self.registration.scope}:`;
const CACHE = PREFIX + VERSION;
const isAsset = (f) => /\.(glb|webp|png|jpg)$/.test(f);
const SHELL = FILES.filter((f) => !isAsset(f));
const ASSETS = FILES.filter(isAsset);
const scope = new URL(self.registration.scope);
const url = (f) => new URL(f, scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(SHELL.map(url));
      await Promise.allSettled(ASSETS.map((f) => cache.add(url(f))));
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
      // 이 등록이 제어하는 탭(claim 뒤라 범위 안의 모든 탭)에 새 버전을 알린다. 다른 버전의 화면을 띄운 탭은 새로 연다.
      // 교사 화면에서 수업 중이 아닐 때만 적용하므로 학생 화면이 수업 중에 바뀌지 않는다.
      for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'activated', version: VERSION });
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin !== scope.origin || !u.pathname.startsWith(scope.pathname)) return;
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        return (await cache.match(url('./index.html'), { ignoreVary: true })) ?? fetch(req);
      })(),
    );
    return;
  }
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // 서버가 Vary(Origin 등)를 붙여도 모듈 스크립트 요청이 캐시와 맞도록 ignoreVary
      const hit = await cache.match(req, { ignoreSearch: true, ignoreVary: true });
      if (hit) return hit;
      return fetch(req);
    })(),
  );
});

self.addEventListener('message', (event) => {
  const data = event.data ?? {};
  const port = event.ports[0];
  const reply = (msg) => port?.postMessage(msg);
  if (data.type === 'version') reply({ version: VERSION, cache: CACHE });
  else if (data.type === 'skip-waiting') self.skipWaiting();
  else if (data.type === 'fill') {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(CACHE);
        const failed = [];
        for (const f of FILES) {
          if (await cache.match(url(f), { ignoreVary: true })) continue;
          try {
            await cache.add(url(f));
          } catch {
            failed.push(f);
          }
        }
        reply({ version: VERSION, cache: CACHE, total: FILES.length, failed });
      })(),
    );
  }
});
