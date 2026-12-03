/** 교사용 인쇄물: QR 카드, 종이 문제지(오프라인 대비) */
import QRCode from 'qrcode';
import { UNITS, silhouetteUrl } from './data';
import { OFFICIAL_BASE, appBase, cardUrl } from './core/route';
import { button, el } from './dom';

export async function renderCards(root: HTMLElement, unitId: number, back: () => void, isCurrent: () => boolean = () => true) {
  const unit = UNITS.find((u) => u.id === unitId);
  if (!unit) return;
  const here = appBase(location.href);
  const base = here === OFFICIAL_BASE ? OFFICIAL_BASE : here;
  const sheet = el('div', { class: 'print-sheet' });
  for (const item of unit.items) {
    const qr = await QRCode.toDataURL(cardUrl(item.id, base), { errorCorrectionLevel: 'M', margin: 4, scale: 8 });
    sheet.append(
      el(
        'div',
        { class: 'qr-card' },
        el('div', {}, el('div', { class: 'no' }, item.id), el('img', { class: 'sil', src: silhouetteUrl(item.id), alt: '' })),
        el('img', { class: 'qr', src: qr, alt: `카드 ${item.id} QR` }),
        el('small', {}, `역사 유물 찾기 AR · ${unit.id}단원 · 앱의 "카드 찾기"로 읽거나 번호 ${item.id}를 입력해요`),
      ),
    );
  }
  // QR을 만드는 사이에 다른 화면으로 갔으면 덮지 않는다.
  if (!isCurrent()) return;
  root.replaceChildren(
    el(
      'div',
      { class: 'no-print stack' },
      el('div', { class: 'topbar' }, button('← 선생님 화면', back), button('인쇄하기', () => window.print(), 'primary')),
      el('h1', {}, `${unit.id}단원 QR 카드 (${unit.items.length}장)`),
      base !== OFFICIAL_BASE &&
        el('p', { class: 'warn' }, `지금 주소(${base})로 카드를 만들었어요. 공개 주소가 아니므로 시험용으로만 쓰세요.`),
      el(
        'p',
        { class: 'muted' },
        'A4 한 장에 6장씩 인쇄돼요. 흑백으로 인쇄해도 돼요. 첫 수업은 서로 다른 카드 4종을 모둠 수만큼 인쇄해 구역마다 나누어 두는 것을 권해요. 출입구·통로·책상 밑에는 두지 마세요.',
      ),
    ),
    sheet,
  );
}

export function renderPaper(root: HTMLElement, unitId: number, back: () => void) {
  const unit = UNITS.find((u) => u.id === unitId);
  if (!unit) return;
  const letters = ['①', '②', '③', '④'];
  const body = el('div', { class: 'paper stack' });
  const key: string[] = [];
  for (const item of unit.items) {
    const ol = el('ol', { class: 'q' });
    item.questions.forEach((q, i) => {
      ol.append(el('li', {}, q.q, el('div', {}, q.options.map((o, j) => `${letters[j]} ${o}`).join('   '))));
      key.push(`${item.id}-${i + 1}: ${letters[q.answer]}`);
    });
    body.append(el('section', {}, el('h3', {}, `${item.id} ${item.name} (교과서 ${item.pages}쪽)`), ol));
  }
  body.append(el('section', { style: 'break-before: page' }, el('h3', {}, '정답'), el('p', {}, key.join(' · '))));
  root.replaceChildren(
    el(
      'div',
      { class: 'no-print stack' },
      el('div', { class: 'topbar' }, button('← 선생님 화면', back), button('인쇄하기', () => window.print(), 'primary')),
      el('p', { class: 'muted' }, '기기나 인터넷이 안 될 때 쓰는 종이 문제지예요. 마지막 장에 정답이 있어요.'),
    ),
    el('h1', {}, `${unit.id}단원 ${unit.title} — 종이 문제지`),
    el('p', {}, '이름: ____________   번호: ______'),
    body,
  );
}
