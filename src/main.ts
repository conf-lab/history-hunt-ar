import '@google/model-viewer';
import type { ModelViewerElement } from '@google/model-viewer';
import './style.css';
import { ALL_ITEMS, UNITS, imageUrl, lookup, modelUrl, silhouetteUrl, unitOf, type Item } from './data';
import { apply as applyBackup, decode, encode, plan, samePlan, type Entry } from './core/backup';
import { pickQuestion, shuffleOrder } from './core/quiz';
import { browserName, normalizeCard, parseHash, parseScan, type Route } from './core/route';
import { STORAGE_KEY, Store, hasLocks, stats, type KV, type WriteResult } from './core/store';
import { button, el, link, toast } from './dom';
import { runAR, webxrSupported } from './ar/session';
import { startScanner, stopScanner } from './scanner';
import { applyUpdate, precacheAll, registerOffline, updateWaiting } from './offline';

const app = document.getElementById('app')!;
const IDS = ALL_ITEMS.map((i) => i.id);
const UNIT = UNITS[0]!; // 지금 공개된 단원(3단원)
const BROWSER = browserName(navigator.userAgent);
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ---------- 저장소 ----------
/** 쓰기 시험에 실패했는가(읽기는 될 수 있으므로 기존 기록은 계속 보여 준다) */
let storageWritable = true;
function openStorage(): KV {
  let ls: Storage;
  try {
    ls = window.localStorage;
  } catch {
    // 저장소 자체를 열 수 없음: 읽기는 빈 값, 쓰기는 실패로 알린다(성공으로 보이지 않게).
    storageWritable = false;
    return {
      getItem: () => null,
      setItem: () => {
        throw new Error('저장소 없음');
      },
    };
  }
  try {
    const k = '__hh_probe__';
    ls.setItem(k, '1');
    ls.removeItem(k);
  } catch {
    storageWritable = false;
  }
  return ls;
}
const store = new Store(openStorage());

window.addEventListener('storage', (e) => {
  if (e.key !== null && e.key !== STORAGE_KEY) return;
  const before = store.generation;
  store.reload();
  if (store.generation !== before) {
    // 다른 탭에서 초기화: 열려 있던 문제·확인 화면은 무효
    toast('선생님이 기록을 초기화했어요. 처음부터 다시 시작해요.', 6);
    if (current.name === 'quiz' || current.name === 'backup') go('#/');
    else render();
    return;
  }
  if (['home', 'dex', 'today', 'detail'].includes(current.name)) render();
});

/** 쓰기 결과를 학생에게 알린다. 실패면 false */
function checkWrite(r: WriteResult<unknown>): boolean {
  if (r.ok) return true;
  if (r.reason === 'stale') {
    toast('선생님이 기록을 초기화했어요. 처음부터 다시 시작해요.', 6);
    go('#/');
  } else toast('기록을 저장하지 못했어요. 선생님께 알려 주세요(종이 기록지 사용).', 8);
  return false;
}

// ---------- AR 상태 ----------
/** null = 아직 모름 */
let webxr: boolean | null = null;
/** 이 페이지에서 WebXR 세션이 한 번 거절되면 다시 쓰지 않는다(5장 AR 실패 전환 규칙). */
let webxrOff = false;
let arBusy = false;
void webxrSupported().then((ok) => {
  webxr = ok;
  refreshAR?.();
});

let refreshAR: (() => void) | null = null;

// ---------- 화면 전환 ----------
let current: Route = { name: 'home' };
let leave: (() => void) | null = null;
/** 화면을 그릴 때마다 바뀐다. 늦게 끝난 비동기 작업이 다른 화면을 덮지 않게 확인한다. */
let renderId = 0;
const stillOn = (id: number) => id === renderId;

function go(hash: string) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

function render() {
  leave?.();
  leave = null;
  refreshAR = null;
  renderId += 1;
  current = parseHash(location.hash);
  // 카드 링크로 들어왔는데 이미 기록한 대상이면 도감 상세로
  if (current.name === 'card' && store.record(current.id).collected && lookup(current.id).kind === 'ok') {
    history.replaceState(null, '', `#/d/${current.id}`);
    current = { name: 'detail', id: current.id };
  }
  const r = current;
  window.scrollTo(0, 0);
  switch (r.name) {
    case 'home':
      return home();
    case 'scan':
      return scan();
    case 'number':
      return numberInput();
    case 'card':
    case 'view':
      return observe(r.id);
    case 'quiz':
      return quiz(r.id);
    case 'dex':
      return dex();
    case 'detail':
      return detail(r.id);
    case 'today':
      return today();
    case 'backup':
      return backup();
    case 'teacher':
      return teacher();
    case 'print':
    case 'paper': {
      const id = renderId;
      app.replaceChildren(el('p', { role: 'status' }, '인쇄물을 만드는 중…'));
      void import('./print').then(
        (m) => {
          if (!stillOn(id)) return;
          if (r.name === 'print') void m.renderCards(app, r.unit, () => go('#/teacher'), () => stillOn(id));
          else m.renderPaper(app, r.unit, () => go('#/teacher'));
        },
        () => stillOn(id) && app.replaceChildren(el('p', { class: 'warn' }, '인쇄 화면을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.')),
      );
      return;
    }
  }
}

function screen(...children: (Node | string | null | undefined | false)[]) {
  app.replaceChildren(...children.filter((c): c is Node | string => !!c));
  app.focus({ preventScroll: true });
}

const topbar = (title: string, backHash = '#/') =>
  el('div', { class: 'topbar' }, link('← 처음으로', backHash, 'button'), el('span', { class: 'muted' }, title));

// ---------- 처음 화면 ----------
function home() {
  const s = stats(store.state, UNIT.items.map((i) => i.id));
  screen(
    el(
      'div',
      { class: 'hero' },
      el('h1', {}, '역사 유물 찾기 AR'),
      el('p', { class: 'muted' }, `${UNIT.id}단원 · ${UNIT.title}`),
    ),
    !storageWritable && el('p', { class: 'warn' }, '이 브라우저에서는 새 기록을 저장할 수 없어요(시크릿 모드나 저장 공간을 확인해 주세요). 지금까지의 기록은 "기록 옮기기·백업"에서 코드로 저장할 수 있어요.'),
    !hasLocks() && el('p', { class: 'warn' }, '이 브라우저에서는 이 앱을 탭 하나로만 열어 주세요. 여러 탭에서 동시에 쓰면 기록이 덮일 수 있어요.'),
    el(
      'div',
      { class: 'stack' },
      button('📷 카드 찾기', () => go('#/scan'), 'primary big'),
      button('카드 번호로 입력', () => go('#/number'), 'big'),
      el(
        'div',
        { class: 'panel stack' },
        el('strong', {}, `${UNIT.words.dex}  ${s.collected} / ${UNIT.items.length}`),
        el('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(UNIT.items.length), 'aria-valuenow': String(s.collected) }, el('span', { style: `width:${(s.collected / UNIT.items.length) * 100}%` })),
        el('div', { class: 'row' }, link('도감 보기', '#/dex'), link('오늘의 기록', '#/today')),
      ),
      el('div', { class: 'row' }, link('기록 옮기기·백업', '#/backup'), link('선생님', '#/teacher')),
      el('p', { class: 'muted' }, `기록은 이 기기의 ${BROWSER}에 저장돼요. 다른 브라우저로 열면 기록이 따로 보여요.`),
    ),
  );
}

// ---------- 카드 찾기 ----------
function openCard(id: string): boolean {
  const l = lookup(id);
  if (l.kind === 'missing') {
    toast(`${id}번 카드는 없어요. 선생님께 보여 주세요.`, 5);
    return false;
  }
  if (l.kind === 'unpublished') {
    toast('아직 열리지 않은 단원의 카드예요. 선생님께 보여 주세요.', 5);
    return false;
  }
  go(`#/c/${id}`);
  return true;
}

function scan() {
  const video = el('video', { muted: true, playsinline: true, autoplay: true, 'aria-label': '카메라 화면' });
  const msg = el('p', { role: 'status' }, '카메라를 켜는 중…');
  screen(
    topbar('카드 찾기'),
    el('div', { class: 'scanner' }, video, el('div', { class: 'frame' })),
    msg,
    el('p', { class: 'muted' }, '카드는 멈춰 서서 찍어요. 걸어갈 때는 화면을 내려 주세요.'),
    button('카드 번호로 입력', () => go('#/number'), 'big'),
  );
  void startScanner(video, {
    onStarted: () => (msg.textContent = '카드의 QR을 노란 네모 안에 맞춰 주세요.'),
    onText: (text) => {
      const r = parseScan(text, location.href);
      if (r.kind === 'foreign') {
        msg.textContent = '이 게임 카드가 아니에요. 다른 카드를 찾아보세요.';
        return false;
      }
      const l = lookup(r.id);
      if (l.kind !== 'ok') {
        msg.textContent = '선생님께 보여 주세요. (아직 열리지 않았거나 없는 카드예요)';
        return false;
      }
      navigator.vibrate?.(60);
      go(`#/c/${r.id}`);
      return true;
    },
    onError: (e) => {
      msg.textContent =
        e === 'denied'
          ? '카메라를 쓸 수 없어요. 카메라 권한을 허용하거나, 아래 "카드 번호로 입력"을 눌러 주세요.'
          : e === 'nocamera'
            ? '카메라를 찾지 못했어요. "카드 번호로 입력"을 눌러 주세요.'
            : '카메라를 켜지 못했어요. "카드 번호로 입력"을 눌러 주세요.';
    },
  });
  leave = () => stopScanner(video);
}

function numberInput() {
  const input = el('input', {
    type: 'text',
    inputmode: 'numeric',
    autocomplete: 'off',
    class: 'number-input',
    placeholder: '3-01',
    maxlength: '4',
    'aria-label': '카드 번호',
  });
  const msg = el('p', { role: 'status', class: 'muted' }, '카드에 크게 적힌 번호를 입력해요. 숫자만 눌러도 돼요.');
  input.addEventListener('input', () => {
    const d = input.value.replace(/\D/g, '').slice(0, 3);
    input.value = d.length > 1 ? `${d[0]}-${d.slice(1)}` : d;
  });
  const submit = () => {
    const id = normalizeCard(input.value);
    if (!id) {
      msg.textContent = '번호는 숫자 3개예요. 예) 3-01';
      return;
    }
    openCard(id);
  };
  const form = el('form', { class: 'stack', on: { submit: (e) => (e.preventDefault(), submit()) } }, input, el('button', { type: 'submit', class: 'primary big' }, '확인'));
  screen(topbar('카드 번호 입력'), form, msg);
  setTimeout(() => input.focus(), 50);
}

// ---------- 관찰 ----------
let viewer: ModelViewerElement | null = null;
function getViewer(): ModelViewerElement {
  if (viewer) return viewer;
  const v = document.createElement('model-viewer') as ModelViewerElement;
  v.setAttribute('camera-controls', '');
  v.setAttribute('touch-action', 'pan-y');
  v.setAttribute('shadow-intensity', '0.8');
  v.setAttribute('exposure', '1.05');
  v.setAttribute('ar', '');
  v.setAttribute('ar-modes', 'scene-viewer quick-look');
  v.setAttribute('ar-placement', 'floor');
  v.setAttribute('camera-orbit', '25deg 70deg auto');
  v.setAttribute('interaction-prompt', 'auto');
  // 기본 AR 버튼은 숨기고 우리 버튼을 쓴다.
  v.append(el('span', { slot: 'ar-button' }));
  viewer = v;
  return v;
}

function observe(id: string) {
  const l = lookup(id);
  if (l.kind !== 'ok') {
    screen(topbar('카드'), el('p', { class: 'warn' }, l.kind === 'missing' ? `${id}번 카드는 없어요.` : '아직 열리지 않은 단원이에요.'), el('p', {}, '선생님께 보여 주세요.'));
    return;
  }
  const item = l.item;
  const v = getViewer();
  const fallback = el('img', { class: 'fallback-img', src: imageUrl(id), alt: `${item.name} 그림`, hidden: true });
  const status = el('p', { role: 'status', class: 'muted' }, '3D를 불러오는 중… 손가락으로 돌려 볼 수 있어요.');
  const arButton = button('🪑 책상 위에 놓아 보기', () => startAR(item), '', { hidden: true });
  const arNote = el('p', { class: 'muted', hidden: true });
  v.alt = `${item.name} 3D 모델`;
  v.poster = imageUrl(id);
  v.hidden = false;
  v.style.display = '';
  const src = modelUrl(id);
  if (v.getAttribute('src') !== src) v.setAttribute('src', src);

  const onLoad = () => {
    status.textContent = '손가락으로 돌리고, 두 손가락으로 크게 볼 수 있어요.';
    refreshAR?.();
  };
  const onError = (e: Event) => {
    if ((e as CustomEvent<{ type?: string }>).detail?.type !== 'loadfailure') return;
    v.hidden = true;
    fallback.hidden = false;
    status.textContent = '3D를 불러오지 못해 그림으로 보여 줘요. 문제는 그대로 풀 수 있어요.';
    // 다음에 이 카드를 열 때 다시 받도록 주소를 비운다(같은 주소면 model-viewer가 다시 받지 않음).
    v.removeAttribute('src');
    refreshAR?.();
  };
  const onStatus = (e: Event) => {
    const s = (e as CustomEvent<{ status: string }>).detail.status;
    if (s === 'failed' && v.getAttribute('src')) {
      arNote.textContent = 'AR을 시작하지 못했어요. 3D로 돌려 보며 관찰해 주세요.';
      arNote.hidden = false;
    }
  };
  v.addEventListener('load', onLoad);
  v.addEventListener('error', onError);
  v.addEventListener('ar-status', onStatus);
  if (v.loaded && v.getAttribute('src') === src) onLoad();

  refreshAR = () => {
    const failed = !fallback.hidden;
    const xr = webxr === true && !webxrOff;
    const fb = !xr && v.canActivateAR && !failed;
    // Scene Viewer는 인터넷 주소에서 모델을 다시 받는다(iOS Quick Look은 기기에서 만든다).
    const needsNet = fb && !isIOS && !navigator.onLine;
    arButton.hidden = !(xr || fb) || failed;
    arButton.disabled = needsNet || arBusy;
    arButton.textContent = xr ? '🪑 책상 위에 놓아 보기' : webxrOff ? '🪑 다른 방식으로 놓아 보기' : '🪑 책상 위에 놓아 보기';
    if (needsNet) {
      arNote.textContent = '이 방식의 AR은 인터넷이 필요해요. 3D로 돌려 보며 관찰해 주세요.';
      arNote.hidden = false;
    }
  };
  const onNet = () => refreshAR?.();
  window.addEventListener('online', onNet);
  window.addEventListener('offline', onNet);
  // model-viewer의 AR 가능 여부는 늦게 정해질 수 있다.
  const poll = window.setInterval(() => refreshAR?.(), 1500);
  // 이 화면을 떠나면 준비 중인 AR 세션도 취소한다.
  const arAbort = new AbortController();

  leave = () => {
    arAbort.abort();
    v.removeEventListener('load', onLoad);
    v.removeEventListener('error', onError);
    v.removeEventListener('ar-status', onStatus);
    window.removeEventListener('online', onNet);
    window.removeEventListener('offline', onNet);
    clearInterval(poll);
    v.remove();
  };

  const rec = store.record(id);
  screen(
    topbar(`${item.lesson} · 교과서 ${item.pages}쪽`),
    el('h1', {}, item.name, ' ', item.replica && el('span', { class: 'badge' }, '학습용 재현')),
    v,
    fallback,
    status,
    el('div', { class: 'panel look' }, el('strong', {}, '살펴보기  '), item.lookFor),
    el('div', { class: 'stack' }, arButton, arNote, button(rec.collected ? '문제 다시 풀기' : `문제 풀고 ${UNIT.words.collect}`, () => go(`#/quiz/${id}`), 'primary big')),
  );
  refreshAR();

  function startAR(target: Item) {
    if (arBusy) return;
    const xr = webxr === true && !webxrOff;
    if (!xr) {
      // 대체 AR(Scene Viewer·Quick Look). 학생이 누른 이 클릭에서 바로 연다.
      Promise.resolve()
        .then(() => v.activateAR())
        .catch((e) => {
          console.error(e);
          arNote.textContent = 'AR을 시작하지 못했어요. 3D로 돌려 보며 관찰해 주세요.';
          arNote.hidden = false;
        });
      return;
    }
    arBusy = true;
    arButton.disabled = true;
    // 관찰 화면의 3D를 화면에서 빼서(display:none) 그리기를 멈추고 WebGL이 두 개 동시에 돌지 않게 한다.
    v.style.display = 'none';
    // 클릭 처리 안에서 바로 세션을 요청한다(runAR의 첫 대기 전에 requestSession이 불린다).
    runAR({ name: target.name, modelUrl: modelUrl(target.id), replica: target.replica }, arAbort.signal)
      .catch((e) => {
        console.error(e);
        webxrOff = true;
        const denied = e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
        if (v.canActivateAR) toast(denied ? 'AR을 시작하지 못했어요. 카메라 권한을 확인하거나, 버튼을 다시 눌러 다른 방식으로 열어 보세요.' : '이 기기에서는 다른 방식의 AR로 열어요. 버튼을 한 번 더 눌러 주세요.', 6);
        else toast('이 기기에서는 AR을 쓸 수 없어요. 3D로 돌려 보며 관찰해 주세요.', 6);
      })
      .finally(() => {
        arBusy = false;
        v.style.display = '';
        refreshAR?.();
      });
  }
}

// ---------- 퀴즈 ----------
async function quiz(id: string) {
  const l = lookup(id);
  if (l.kind !== 'ok') return go('#/');
  const item = l.item;
  const rid = renderId;
  // 이 문제 화면은 연 순간의 세대에 묶인다(그 뒤 초기화되면 답을 저장하지 않음).
  const gen = store.generation;
  screen(topbar(`${item.name} · 문제`, `#/c/${id}`), el('p', { role: 'status' }, '문제를 고르는 중…'));
  const picked = await store.nextQuestion(
    id,
    (asked) => {
      const p = pickQuestion(item.questions, asked);
      return { qid: p.question.id, restart: p.restart };
    },
    gen,
  );
  if (!stillOn(rid)) return;
  if (!picked.ok && picked.reason === 'stale') return void checkWrite(picked);
  // 저장에 실패해도 문제는 풀 수 있게 한다(답 저장 때 다시 알림).
  const question = picked.ok ? item.questions.find((q) => q.id === picked.value)! : pickQuestion(item.questions, store.record(id).asked).question;
  const order = shuffleOrder(4);
  const feedback = el('div', { class: 'panel feedback', role: 'status', hidden: true });
  const options = el('div', { class: 'options' });
  let done = false;
  order.forEach((orig, i) => {
    const b = el('button', { type: 'button' }, el('span', { class: 'num' }, String(i + 1)), question.options[orig]!);
    b.addEventListener('click', () => choose(orig, b));
    options.append(b);
  });
  screen(
    topbar(`${item.name} · 문제`, `#/c/${id}`),
    el('h2', {}, question.q),
    options,
    feedback,
  );

  async function choose(orig: number, b: HTMLButtonElement) {
    if (done) return;
    done = true;
    for (const x of options.querySelectorAll('button')) x.disabled = true;
    const correct = orig === question.answer;
    const res = await store.answer(id, correct, gen);
    if (!stillOn(rid)) return;
    if (!checkWrite(res)) {
      if (!res.ok && res.reason === 'stale') return;
      done = false;
      for (const x of options.querySelectorAll('button')) x.disabled = false;
      return;
    }
    if (correct) {
      showResult(item, question.explain, res.ok && res.value.newlyCollected);
      return;
    }
    b.classList.add('chosen-wrong');
    feedback.className = 'panel feedback bad stack';
    feedback.hidden = false;
    feedback.replaceChildren(
      el('strong', {}, '아쉬워요! 다시 살펴볼까요?'),
      el('p', {}, '💡 ', question.hint),
      el('div', { class: 'row' }, button('다시 관찰하기', () => go(`#/v/${id}`)), button('다른 문제 풀기', () => render(), 'primary')),
    );
    feedback.querySelector('button')?.focus();
  }
}

function showResult(item: Item, explain: string, fresh: boolean) {
  const unit = unitOf(item);
  screen(
    topbar(fresh ? unit.words.collected : '정답이에요'),
    el(
      'div',
      { class: 'panel feedback good stack pop' },
      el('h1', {}, fresh ? `📖 ${unit.words.collected}` : '⭕ 정답이에요'),
      el('img', { class: 'result-img', src: imageUrl(item.id), alt: '' }),
      el('h2', {}, item.name),
      el('p', {}, explain),
      el('p', { class: 'muted' }, item.summary),
      el('p', { class: 'muted' }, `교과서 ${item.pages}쪽`),
    ),
    el('div', { class: 'row' }, button('📷 다음 카드 찾기', () => go('#/scan'), 'primary big'), button('도감 보기', () => go('#/dex'), 'big')),
  );
}

// ---------- 도감 ----------
function dex() {
  const s = stats(store.state, UNIT.items.map((i) => i.id));
  const grid = el('div', { class: 'dex' });
  for (const item of UNIT.items) {
    const got = store.record(item.id).collected;
    grid.append(
      got
        ? el('button', { type: 'button', on: { click: () => go(`#/d/${item.id}`) } }, el('img', { src: imageUrl(item.id), alt: '' }), `${item.id} ${item.name}`)
        : el('button', { type: 'button', class: 'locked', on: { click: () => toast(`${item.id}번 카드를 찾아 ${UNIT.words.collect}를 해 보세요.`) } }, el('img', { src: silhouetteUrl(item.id), alt: '' }), `${item.id} ???`),
    );
  }
  screen(topbar(UNIT.words.dex), el('h1', {}, `${UNIT.words.dex} ${s.collected} / ${UNIT.items.length}`), grid);
}

function detail(id: string) {
  const l = lookup(id);
  if (l.kind !== 'ok') return go('#/dex');
  const item = l.item;
  if (!store.record(id).collected) return go('#/dex');
  screen(
    topbar('도감', '#/dex'),
    el('h1', {}, item.name, ' ', item.replica && el('span', { class: 'badge' }, '학습용 재현')),
    el('img', { class: 'fallback-img', src: imageUrl(id), alt: `${item.name} 그림` }),
    el('p', {}, item.summary),
    el(
      'dl',
      { class: 'facts panel' },
      el('dt', {}, '때'),
      el('dd', {}, item.year),
      el('dt', {}, '곳'),
      el('dd', {}, item.place),
      el('dt', {}, '실제 크기'),
      el('dd', {}, item.realSize),
      el('dt', {}, '교과서'),
      el('dd', {}, `${item.pages}쪽 (천재교과서 박기범 외, 2022 개정 기준) · ${item.lesson}`),
    ),
    el('div', { class: 'panel look' }, el('strong', {}, '생각해 보기  '), item.lookFor),
    el(
      'div',
      { class: 'panel' },
      el('strong', {}, '출처'),
      el('ul', {}, ...item.sources.map((s) => el('li', {}, s.url ? el('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.label) : s.label))),
      el('p', { class: 'muted' }, '3D 모델과 그림은 이 앱에서 직접 만든 학습용 재현이에요. 실물 사진이 아니에요.'),
    ),
    item.teacherNote && el('details', { class: 'panel' }, el('summary', {}, '선생님 참고'), el('p', {}, item.teacherNote)),
    el('div', { class: 'row' }, button('3D로 다시 보기', () => go(`#/v/${id}`)), button('문제 다시 풀기', () => go(`#/quiz/${id}`))),
  );
}

// ---------- 오늘의 기록 ----------
function today() {
  const s = stats(store.state, UNIT.items.map((i) => i.id));
  const list = el('ul', {});
  for (const item of UNIT.items) {
    const r = store.record(item.id);
    if (r.first === undefined) continue;
    list.append(el('li', {}, `${item.id} ${item.name} — 첫 답 ${r.first ? '⭕' : '❌'}${r.collected ? ' · 기록함' : ''}`));
  }
  screen(
    topbar('오늘의 기록'),
    el('h1', {}, '오늘의 기록'),
    el(
      'div',
      { class: 'stats' },
      el('div', { class: 'panel' }, el('strong', {}, String(s.collected)), '모은 기록'),
      el('div', { class: 'panel' }, el('strong', {}, String(s.answered)), '답한 카드'),
      el('div', { class: 'panel' }, el('strong', {}, String(s.firstRight)), '첫 답이 맞은 카드'),
    ),
    el(
      'p',
      { class: 'muted' },
      s.rate === null
        ? '아직 푼 문제가 없어요.'
        : `카드별 첫 답 정답률 ${Math.round(s.rate * 100)}% (답한 카드 ${s.answered}장 중 첫 답이 맞은 비율). 이 기기에 저장된 모든 기록(가져온 기록 포함)을 센 값이에요.`,
    ),
    list,
  );
}

// ---------- 기록 옮기기 ----------
function backup() {
  const code = encode(store.state, IDS);
  const out = el('div', { class: 'stack' });
  if (code) {
    const canvas = el('canvas', { 'aria-label': '기록 옮기기 코드 QR' });
    void import('qrcode').then((q) => q.default.toCanvas(canvas, code, { margin: 2, scale: 6 }));
    out.append(
      el('p', { class: 'code' }, code),
      canvas,
      el('p', { class: 'warn' }, '이 코드를 사진으로 찍거나 적어 두세요. 기록이 지워진 뒤에는 미리 저장해 둔 코드로만 되살릴 수 있어요.'),
    );
  } else out.append(el('p', { class: 'muted' }, '아직 옮길 기록이 없어요.'));

  const input = el('input', { type: 'text', placeholder: 'HH1-…', autocomplete: 'off', autocapitalize: 'characters', 'aria-label': '기록 옮기기 코드' });
  const msg = el('div', { role: 'status' });
  const gen = store.generation;
  let pending: { entries: Entry[]; p: ReturnType<typeof plan> } | null = null;
  let merging = false;
  // 입력이 바뀌면 이전 미리보기와 합치기 버튼은 무효
  input.addEventListener('input', () => {
    pending = null;
    msg.replaceChildren();
  });
  const check = () => {
    const d = decode(input.value, IDS);
    pending = null;
    if (!d.ok) {
      msg.replaceChildren(el('p', { class: 'warn' }, d.error));
      return;
    }
    const p = plan(store.state, d.entries);
    if (!p.newCollected.length && !p.newFirst.length) {
      msg.replaceChildren(el('p', {}, '이미 이 기기에 모두 있는 기록이에요. 바뀌는 것이 없어요.'));
      return;
    }
    pending = { entries: d.entries, p };
    msg.replaceChildren(
      el(
        'div',
        { class: 'panel stack' },
        el('p', {}, `새로 들어오는 기록 ${p.newCollected.length}개`, p.newCollected.length ? ` (${p.newCollected.join(', ')})` : '', `, 첫 답 기록 ${p.newFirst.length}개`),
        el('p', { class: 'muted' }, '이 기기에 이미 있는 첫 답 기록은 바뀌지 않아요.'),
        button('합치기', confirm, 'primary'),
      ),
    );
  };
  const confirm = async () => {
    if (!pending || merging) return;
    merging = true;
    for (const b of msg.querySelectorAll('button')) b.disabled = true;
    const rid = renderId;
    const { entries, p } = pending;
    const r = await store.update(
      (s) => {
        // 그 사이 다른 탭에서 기록이 바뀌었으면 쓰지 않고 다시 확인받는다.
        if (!samePlan(plan(s, entries), p)) return 'changed' as const;
        applyBackup(s, entries);
        return 'done' as const;
      },
      { gen },
    );
    merging = false;
    if (!stillOn(rid)) return;
    if (!checkWrite(r)) {
      for (const b of msg.querySelectorAll('button')) b.disabled = false;
      return;
    }
    if (r.ok && r.value === 'changed') {
      toast('그 사이 기록이 바뀌었어요. 내용을 다시 확인해 주세요.', 5);
      check();
      return;
    }
    toast('기록을 합쳤어요.');
    render();
  };
  screen(
    topbar('기록 옮기기·백업'),
    el('h1', {}, '기록 옮기기·백업'),
    el('section', { class: 'panel stack' }, el('h2', {}, '내 기록 코드'), out),
    el(
      'section',
      { class: 'panel stack' },
      el('h2', {}, '다른 곳의 기록 가져오기'),
      el('p', { class: 'muted' }, '다른 브라우저나 기기에서 받은 코드를 입력해요. 모은 기록은 합쳐지고, 이 기기의 기록은 지워지지 않아요.'),
      el('form', { class: 'stack', on: { submit: (e) => (e.preventDefault(), check()) } }, input, el('button', { type: 'submit' }, '확인')),
      msg,
    ),
  );
}

// ---------- 선생님 ----------
let teacherUnlocked = false;

function teacher() {
  if (!teacherUnlocked) return pinGate();
  const s = stats(store.state, IDS);
  const pre = el('p', { role: 'status', class: 'muted' }, '수업 전에 학생 기기마다 한 번 눌러 두면, 와이파이가 끊겨도 진행할 수 있어요.');
  const preButton = button('미리 받기', async () => {
    preButton.disabled = true;
    const r = await precacheAll((t) => (pre.textContent = t));
    preButton.disabled = false;
    if (r.ok) pre.textContent = `✅ 미리 받기 완료 (파일 ${r.total}개). 이 기기는 인터넷 없이도 쓸 수 있어요.`;
    else if (r.reason === 'partial') {
      pre.textContent = `파일 ${r.total}개 중 ${r.missing.length}개를 받지 못했어요. "다시 받기"를 눌러 주세요.`;
      preButton.textContent = '다시 받기';
    } else pre.textContent = r.message;
  }, 'primary');
  const update = el('div', { hidden: true, class: 'warn stack' }, el('p', {}, '새 버전이 있어요. 수업 중이 아닐 때 적용하세요(적용하면 화면이 새로 열려요). 적용한 뒤 "미리 받기"를 다시 눌러 주세요.'), button('새 버전 적용', () => void applyUpdate()));
  void updateWaiting().then((w) => (update.hidden = !w));

  screen(
    topbar('선생님'),
    el('h1', {}, '선생님 화면'),
    update,
    el('section', { class: 'panel stack' }, el('h2', {}, '인쇄'), el('div', { class: 'row' }, link(`${UNIT.id}단원 QR 카드 인쇄`, `#/print/${UNIT.id}`), link('종이 문제지 인쇄(오프라인 대비)', `#/paper/${UNIT.id}`))),
    el('section', { class: 'panel stack' }, el('h2', {}, '미리 받기'), preButton, pre),
    el(
      'section',
      { class: 'panel stack' },
      el('h2', {}, '수업 운영 안내'),
      el(
        'ul',
        {},
        el('li', {}, '첫 수업: 서로 다른 카드 4종을 모둠 수만큼 인쇄해 모둠마다 시작 구역을 다르게 해요. 학생당 목표는 3개예요.'),
        el('li', {}, '40분: 안내·시연 5분, 활동 20분, 정리 10분, 문제 대응 5분.'),
        el('li', {}, '이동할 때는 화면을 내리고, 카드 읽기·관찰·문제는 책상에서 멈춰서 해요.'),
        el('li', {}, '기기 번호를 학생에게 고정해 주세요. 기록은 기기(브라우저)에 저장돼요.'),
        el('li', {}, '마무리: 학생이 "오늘의 기록"을 띄우면 많이 틀린 내용을 함께 정리해요.'),
      ),
    ),
    el(
      'section',
      { class: 'panel stack' },
      el('h2', {}, '도감 초기화'),
      el('p', {}, `이 기기의 기록: 모은 기록 ${s.collected}개, 답한 문제 ${s.answered}개`),
      el('p', { class: 'muted' }, '초기화 전에 학생 기기에서 "기록 옮기기·백업" 코드를 저장해 두면 나중에 다시 가져올 수 있어요.'),
      button('이 기기의 도감 초기화', async () => {
        if (!window.confirm(`이 기기의 기록(모은 기록 ${s.collected}개, 답한 문제 ${s.answered}개)을 모두 지울까요? 되돌릴 수 없어요.`)) return;
        const r = await store.resetAll();
        if (checkWrite(r)) toast('초기화했어요.');
        render();
      }),
    ),
  );
}

function pinGate() {
  const hasPin = !!store.state.pin;
  const input = el('input', { type: 'password', inputmode: 'numeric', maxlength: '4', autocomplete: 'off', 'aria-label': '선생님 번호 4자리', class: 'number-input' });
  const msg = el('p', { role: 'status', class: 'muted' }, hasPin ? '선생님 번호 4자리를 입력해 주세요.' : '처음이에요. 이 기기에서 쓸 선생님 번호 4자리를 정해 주세요(실수로 초기화하는 것을 막는 용도예요).');
  let first = '';
  const submit = async () => {
    const v = input.value.trim();
    if (!/^\d{4}$/.test(v)) {
      msg.textContent = '숫자 4자리를 입력해 주세요.';
      return;
    }
    if (hasPin) {
      if (v === store.state.pin) {
        teacherUnlocked = true;
        render();
      } else msg.textContent = '번호가 맞지 않아요.';
      return;
    }
    if (!first) {
      first = v;
      input.value = '';
      msg.textContent = '확인을 위해 한 번 더 입력해 주세요.';
      return;
    }
    if (first !== v) {
      first = '';
      input.value = '';
      msg.textContent = '두 번 입력한 번호가 달라요. 처음부터 다시 정해 주세요.';
      return;
    }
    if (checkWrite(await store.setPin(v))) {
      teacherUnlocked = true;
      render();
    }
  };
  screen(
    topbar('선생님'),
    el('h1', {}, '선생님 화면'),
    el('form', { class: 'stack', on: { submit: (e) => (e.preventDefault(), void submit()) } }, input, el('button', { type: 'submit', class: 'primary big' }, '확인')),
    msg,
  );
  setTimeout(() => input.focus(), 50);
}

// ---------- 시작 ----------
window.addEventListener('hashchange', render);
// 페이지를 떠날 때(다른 앱, 탭 닫기, 뒤로 가기 캐시) 카메라를 반드시 끈다.
window.addEventListener('pagehide', () => stopScanner());
window.addEventListener('pageshow', (e) => {
  if (e.persisted && current.name === 'scan') render();
});
document.addEventListener('visibilitychange', () => {
  // 화면을 끄거나 다른 앱으로 가면 카메라를 끈다. 돌아오면 다시 켠다.
  if (current.name !== 'scan') return;
  if (document.visibilityState === 'hidden') stopScanner();
  else render();
});
registerOffline();
render();
