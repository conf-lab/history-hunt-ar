/** 서비스 워커 등록과 "미리 받기" */

const supported = () => 'serviceWorker' in navigator && import.meta.env.PROD;

export function registerOffline() {
  if (!supported()) return;
  // 이 화면이 어느 버전으로 떠 있는지 기억한다.
  // - 열 때 제어되고 있었으면 그 서비스 워커의 버전
  // - 제어되지 않았으면(첫 설치) 처음 알게 되는 버전이 곧 이 화면의 버전
  // 그 뒤 다른 버전이 활성화되었다는 알림이 오면 새 버전으로 다시 연다(옛 캐시가 지워지므로).
  let pageVersion: string | null = null;
  const sw = navigator.serviceWorker;
  const controlledAtLoad = !!sw.controller;
  /** 열 때 제어되던 탭이 자기 버전을 알기 전에 받은 활성화 알림(응답이 온 뒤 판단) */
  let pending: string[] = [];
  /** 열 때 제어되던 탭이 자기 버전을 알아내지 못했음(이후 활성화 알림이 오면 무조건 새로 연다) */
  let unknown = false;
  const decide = (v: string) => {
    if (v !== pageVersion) location.reload();
  };
  if (sw.controller) {
    void ask<{ version: string }>(sw.controller, { type: 'version' }, 10_000).then(
      (r) => {
        pageVersion = r.version;
        for (const v of pending) decide(v);
        pending = [];
      },
      () => {
        // 옛 워커가 이미 교체되어 답하지 못함: 그 사이 활성화 알림이 왔다면 새 버전으로 다시 연다.
        // 아직 안 왔다면, 나중에 오는 알림에서 바로 새로 연다.
        unknown = true;
        if (pending.length) location.reload();
        pending = [];
      },
    );
  }
  sw.addEventListener('message', (e) => {
    const d = e.data as { type?: string; version?: string } | null;
    if (d?.type !== 'activated' || !d.version) return;
    if (pageVersion !== null) decide(d.version);
    else if (unknown) location.reload();
    else if (controlledAtLoad) pending.push(d.version);
    else pageVersion = d.version; // 첫 설치: 이 화면의 버전
  });
  void navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('오프라인 준비 실패', e));
}

const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T) =>
  Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);

function ask<T>(worker: ServiceWorker, msg: unknown, timeout = 60_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => reject(new Error('응답 없음')), timeout);
    ch.port1.onmessage = (e) => {
      clearTimeout(t);
      resolve(e.data as T);
    };
    worker.postMessage(msg, [ch.port2]);
  });
}

async function controller(wait = 10_000): Promise<ServiceWorker | null> {
  if (navigator.serviceWorker.controller) return navigator.serviceWorker.controller;
  // 등록이나 설치가 실패하면 ready가 끝나지 않으므로 시간 제한을 둔다.
  const ready = await withTimeout(navigator.serviceWorker.ready.then(() => true), wait, false);
  if (!ready) return null;
  if (navigator.serviceWorker.controller) return navigator.serviceWorker.controller;
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(navigator.serviceWorker.controller), wait);
    navigator.serviceWorker.addEventListener(
      'controllerchange',
      () => {
        clearTimeout(t);
        resolve(navigator.serviceWorker.controller);
      },
      { once: true },
    );
  });
}

export type PrecacheResult =
  | { ok: true; total: number }
  | { ok: false; reason: 'unsupported' | 'nocontrol' | 'mismatch' | 'error'; message: string }
  | { ok: false; reason: 'partial'; total: number; missing: string[] };

/**
 * 모든 파일을 받아 두고, 실제로 캐시에 다 있는지 확인한 뒤에만 완료라고 한다.
 */
export async function precacheAll(onProgress?: (text: string) => void): Promise<PrecacheResult> {
  if (!supported()) return { ok: false, reason: 'unsupported', message: '이 브라우저는 미리 받기를 지원하지 않아요.' };
  try {
    onProgress?.('준비하는 중…');
    const worker = await controller();
    if (!worker) return { ok: false, reason: 'nocontrol', message: '이 화면을 한 번 새로 고친 뒤 다시 눌러 주세요.' };
    const manifest = (await (await fetch('./precache.json', { cache: 'no-cache' })).json()) as { version: string; files: string[] };
    const { version, cache: cacheName } = await ask<{ version: string; cache: string }>(worker, { type: 'version' }, 10_000);
    if (version !== manifest.version) {
      return { ok: false, reason: 'mismatch', message: '새 버전이 준비되어 있어요. 선생님 화면에서 "새 버전 적용"을 누른 뒤 다시 받아 주세요.' };
    }
    onProgress?.(`파일 ${manifest.files.length}개를 받는 중…`);
    await ask(worker, { type: 'fill' }, 5 * 60_000);
    const cache = await caches.open(cacheName);
    const missing: string[] = [];
    for (const f of manifest.files) if (!(await cache.match(new URL(f, location.href).href, { ignoreVary: true }))) missing.push(f);
    if (missing.length) return { ok: false, reason: 'partial', total: manifest.files.length, missing };
    return { ok: true, total: manifest.files.length };
  } catch (e) {
    return { ok: false, reason: 'error', message: `받지 못했어요(${(e as Error).message}). 인터넷 연결을 확인하고 다시 눌러 주세요.` };
  }
}

/** 새 버전이 기다리고 있는가(교사 화면에서만 알린다) */
export async function updateWaiting(): Promise<boolean> {
  if (!supported()) return false;
  const reg = await withTimeout(navigator.serviceWorker.getRegistration(), 5000, undefined);
  if (!reg) return false;
  await withTimeout(reg.update().catch(() => {}), 8000, undefined);
  // update()는 새 버전 설치가 끝나기 전에 돌아올 수 있으므로, 설치 중이면 끝날 때까지(최대 30초) 기다린다.
  const installing = reg.installing;
  if (installing && !reg.waiting) {
    await withTimeout(
      new Promise<void>((resolve) => {
        const check = () => {
          if (installing.state === 'installed' || installing.state === 'redundant' || installing.state === 'activated') resolve();
        };
        installing.addEventListener('statechange', check);
        check();
      }),
      30_000,
      undefined,
    );
  }
  return !!reg.waiting;
}

export async function applyUpdate() {
  const reg = await withTimeout(navigator.serviceWorker.getRegistration(), 5000, undefined);
  if (!reg?.waiting) return false;
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  reg.waiting.postMessage({ type: 'skip-waiting' });
  return true;
}
