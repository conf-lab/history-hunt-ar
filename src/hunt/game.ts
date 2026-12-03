/**
 * 탐험 진행: 조각 띄우기, 조각 열기, 문제 패널, 기록. 그리기와 기기 입력은 Scene(xr.ts, flat.ts)이 맡는다.
 * 설계 10.3, 10.11(저장 결과별 전이), 10.12.
 */
import { imageUrl, silhouetteUrl, type Item } from '../data';
import { pickQuestion, shuffleOrder } from '../core/quiz';
import type { Store } from '../core/store';
import { button, el } from '../dom';
import { allCollected, nextTargets } from './logic';

export const MAX_FRAGMENTS = 3;
const OPEN_GUARD_MS = 350;
const REST_AFTER_MS = 15 * 60_000;
const RESPAWN_DELAY_MS = 2000;

export interface Aim {
  id: string | null;
  /** 열 수 없는 이유(있으면 열지 않음) */
  block?: string;
}
export interface Arrow {
  /** 0 = 위, 시계 방향 + (라디안) */
  angle: number;
  /** 수평 거리(m), A에서만 */
  distance?: number;
}

export interface Scene {
  /** 조각 하나를 둔다. 둘 곳이 없으면 false(나중에 다시 시도) */
  spawn(id: string): boolean;
  remove(id: string): void;
  /** 최신 프레임 기준 조준 상태(클릭할 때 다시 확인) */
  aim(): Aim;
  showReward(id: string): void;
  clearReward(): void;
  stop(): void;
}

/** Scene이 진행에 알리는 것 */
export interface Host {
  readonly ui: HuntUI;
  readonly ended: boolean;
  frame(aim: Aim, arrow: Arrow | null): void;
  /** 위치를 믿을 수 없게 되었다가 돌아옴: 모두 다시 흩는다 */
  respawn(): void;
  walkOff(): void;
  say(text: string, seconds?: number): void;
  /** 조각을 직접 눌렀다(B·C) */
  openTap(id: string): void;
  /** 세션·그리기가 끝나 버림 */
  fail(reason: ExitReason): void;
}

export type ExitReason = 'user' | 'leave' | 'hidden' | 'reset' | 'xr-end' | 'gl' | 'error' | 'observe' | 'xr-denied' | 'busy';

export interface HuntUI {
  root: HTMLElement;
  video: HTMLVideoElement;
  bg: HTMLElement;
  layer: HTMLElement;
  cross: HTMLElement;
  arrow: HTMLElement;
  arrowText: HTMLElement;
  cameraButton: HTMLButtonElement;
  recenterButton: HTMLButtonElement;
}

export interface HuntOptions {
  store: Store;
  pool: Item[];
  walk: boolean;
  kind: 'xr' | 'flat';
  words: { collected: string };
  onExit(reason: ExitReason, extra?: string): void;
}

export class Hunt implements Host {
  readonly ui: HuntUI;
  private scene: Scene | null = null;
  private active = new Set<string>();
  private review = false;
  private panelOpen = false;
  private doneShown = false;
  private _ended = false;
  private gen: number;
  private fillTimer = 0;
  private restTimer = 0;
  private msgTimer = 0;
  private nextSpawnAt = 0;
  private aimKey = '';
  private arrowKey = '';
  private openButton: HTMLButtonElement;
  private count: HTMLElement;
  private msg: HTMLElement;
  private modal: HTMLElement;
  private panel: HTMLElement;
  private baseMessage = '';

  constructor(private o: HuntOptions) {
    // 탐험은 시작 순간의 세대에 묶인다(설계 10.7).
    this.gen = o.store.generation;
    this.openButton = button('조각 열기', () => this.tryOpen(), 'primary big hunt-open');
    this.count = el('span', { class: 'hunt-count' });
    this.msg = el('p', { class: 'hunt-msg', role: 'status' });
    this.panel = el('div', { class: 'hunt-panel', role: 'dialog', 'aria-modal': 'true' });
    this.modal = el('div', { class: 'hunt-modal', hidden: true }, this.panel);
    const video = el('video', { class: 'hunt-video', muted: true, playsinline: true, autoplay: true, hidden: true, 'aria-hidden': 'true' });
    const ui: HuntUI = {
      root: el('div', { id: 'hunt-ui', class: o.kind === 'xr' ? 'xr' : 'flat' }),
      video,
      bg: el('div', { class: 'hunt-bg' }),
      layer: el('div', { class: 'hunt-layer' }),
      cross: el('div', { class: 'hunt-cross', 'aria-hidden': 'true' }),
      arrow: el('div', { class: 'hunt-arrow', hidden: true, 'aria-hidden': 'true' }),
      arrowText: el('span', { class: 'hunt-arrow-text' }),
      cameraButton: button('📷 카메라 켜기', () => {}, 'hunt-small', { hidden: true }),
      recenterButton: button('정면 다시 맞추기', () => {}, 'hunt-small', { hidden: true }),
    };
    ui.arrow.append(el('span', { class: 'hunt-arrow-head' }, '▲'), ui.arrowText);
    ui.root.append(
      ui.video,
      ui.bg,
      ui.layer,
      ui.cross,
      ui.arrow,
      el('div', { class: 'hunt-top' }, this.count, button('그만하기', () => this.end('user'), 'hunt-small')),
      this.msg,
      el('div', { class: 'hunt-bottom' }, el('div', { class: 'row' }, ui.cameraButton, ui.recenterButton), this.openButton),
      this.modal,
    );
    // AR 화면 위 어디를 눌러도 XR 선택(select)으로 처리되지 않게 한다. 입력은 DOM click 하나로만(설계 10.3).
    ui.root.addEventListener('beforexrselect', (e) => e.preventDefault());
    this.ui = ui;
    document.body.append(ui.root);
    document.body.classList.add('hunting');
    this.updateCount();
    this.setAim({ id: null });
    this.say(o.kind === 'xr' ? 'AR을 여는 중…' : '준비하는 중…');
  }

  get ended() {
    return this._ended;
  }

  get root() {
    return this.ui.root;
  }

  /** Scene이 붙었는가(AR 요청 대기 중이면 false) */
  get attached() {
    return !!this.scene;
  }

  attach(scene: Scene) {
    if (this._ended) {
      scene.stop();
      return;
    }
    this.scene = scene;
    this.fill();
    this.fillTimer = window.setInterval(() => this.fill(), 1000);
    this.restTimer = window.setTimeout(() => this.say('잠깐 쉬어요. 태블릿이 뜨거우면 "그만하기"를 눌러요.', 10), REST_AFTER_MS);
  }

  private collected = (id: string) => this.o.store.record(id).collected;
  private poolIds() {
    return this.o.pool.map((i) => i.id);
  }

  private updateCount() {
    const n = this.o.pool.filter((i) => this.collected(i.id)).length;
    this.count.textContent = `${this.review ? '복습 · ' : ''}기록 ${n} / ${this.o.pool.length}`;
  }

  /** 조각을 채운다. force면 문제 패널이 열려 있거나 대기 시간이 남아도 채운다(추적 복구 재배치). */
  private fill(force = false) {
    if (this._ended || !this.scene) return;
    if (!force && (this.panelOpen || performance.now() < this.nextSpawnAt)) return;
    const ids = nextTargets(this.poolIds(), [...this.active], this.collected, this.review, MAX_FRAGMENTS);
    for (const id of ids) if (this.scene.spawn(id)) this.active.add(id);
    // 완료 안내는 패널이 닫혀 있을 때만(정답 해설을 덮지 않게). 닫힌 뒤 다음 채우기에서 보여 준다.
    if (!this.panelOpen && !this.review && !this.active.size && allCollected(this.poolIds(), this.collected) && !this.doneShown) {
      this.doneShown = true;
      this.showDone();
    }
  }

  // ---------- Host ----------
  frame(aim: Aim, arrow: Arrow | null) {
    if (this._ended) return;
    this.setAim(aim);
    const key = arrow ? `${Math.round(arrow.angle * 20)}|${arrow.distance === undefined ? '' : arrow.distance.toFixed(1)}` : '';
    if (key === this.arrowKey) return;
    this.arrowKey = key;
    this.ui.arrow.hidden = !arrow;
    if (arrow) {
      this.ui.arrow.style.setProperty('--a', `${arrow.angle}rad`);
      this.ui.arrowText.textContent = arrow.distance === undefined ? '' : `${arrow.distance.toFixed(1)}m`;
    }
  }

  private setAim(aim: Aim) {
    const key = `${aim.id}|${aim.block ?? ''}|${this.panelOpen}`;
    if (key === this.aimKey) return;
    this.aimKey = key;
    const ready = !!aim.id && !aim.block;
    this.ui.cross.classList.toggle('on', ready);
    this.openButton.classList.toggle('dim', !ready);
    this.openButton.textContent = ready ? '조각 열기' : aim.id ? aim.block! : '조준점을 조각에 맞춰요';
  }

  respawn() {
    if (this._ended || !this.scene) return;
    for (const id of this.active) this.scene.remove(id);
    this.active.clear();
    this.say('위치를 다시 잡았어요. 조각을 다시 흩어 놓을게요.', 4);
    // 열린 문제(대상·문항·세대)는 그대로 두고, 이 프레임에 한 번 다시 놓는다.
    this.fill(true);
  }

  walkOff() {
    this.say('이 자리에서 둘러보며 찾아요.', 6);
  }

  say(text: string, seconds = 0) {
    clearTimeout(this.msgTimer);
    if (!seconds) this.baseMessage = text;
    this.msg.textContent = text;
    if (seconds) this.msgTimer = window.setTimeout(() => !this._ended && (this.msg.textContent = this.baseMessage), seconds * 1000);
  }

  openTap(id: string) {
    if (this._ended || this.panelOpen || !this.active.has(id)) return;
    void this.openPanel(id);
  }

  fail(reason: ExitReason) {
    this.end(reason);
  }

  // ---------- 조각 열기와 문제 ----------
  private tryOpen() {
    if (this._ended || this.panelOpen || !this.scene) return;
    // 버튼 표시만 믿지 않고 최신 프레임 상태로 다시 확인한다(설계 10.11).
    const a = this.scene.aim();
    if (!a.id || !this.active.has(a.id)) return this.say('가운데 조준점을 조각에 맞춘 뒤 눌러요.', 3);
    if (a.block) return this.say(a.block, 3);
    void this.openPanel(a.id);
  }

  private showPanel(...children: (Node | false | null | undefined)[]) {
    this.panel.replaceChildren(...children.filter((c): c is Node => !!c));
    this.modal.hidden = false;
    this.panelOpen = true;
    this.setAim({ id: null });
  }

  private closePanel() {
    this.modal.hidden = true;
    this.panelOpen = false;
    this.aimKey = '';
  }

  private async openPanel(id: string) {
    const item = this.o.pool.find((i) => i.id === id);
    if (!item) return;
    navigator.vibrate?.(40);
    this.showPanel(el('p', { role: 'status' }, '조각을 찾았어요! 문제를 고르는 중…'));
    await this.ask(item);
  }

  private async ask(item: Item) {
    const picked = await this.o.store.nextQuestion(
      item.id,
      (asked) => {
        const p = pickQuestion(item.questions, asked);
        return { qid: p.question.id, restart: p.restart };
      },
      this.gen,
    );
    if (this._ended) return;
    if (!picked.ok && picked.reason === 'stale') return this.end('reset');
    // 출제 순서를 저장하지 못해도 문제는 낸다(답 저장 때 다시 알린다).
    const question = picked.ok ? item.questions.find((q) => q.id === picked.value)! : pickQuestion(item.questions, this.o.store.record(item.id).asked).question;
    const order = shuffleOrder(4);
    const options = el('div', { class: 'options' });
    const feedback = el('div', { class: 'feedback-slot' });
    const openedAt = performance.now();
    let saving = false;
    const buttons: HTMLButtonElement[] = [];
    const submit = async (orig: number, b: HTMLButtonElement) => {
      saving = true;
      for (const x of buttons) x.disabled = true;
      feedback.replaceChildren(el('p', { class: 'muted' }, '기록하는 중…'));
      const correct = orig === question.answer;
      const res = await this.o.store.answer(item.id, correct, this.gen);
      // 탐험이 이미 끝났으면 기록은 Store 결과대로 남고, 화면은 건드리지 않는다.
      if (this._ended) return;
      if (!res.ok && res.reason === 'stale') return this.end('reset');
      if (!res.ok) {
        // 같은 세대의 저장 오류: 같은 제출을 다시 시도(설계 10.11)
        feedback.replaceChildren(
          el('div', { class: 'warn stack' }, el('p', {}, '기록하지 못했어요. 다시 시도해 주세요. 계속 안 되면 선생님께 알려 주세요.'), button('다시 시도', () => void submit(orig, b), 'primary')),
        );
        return;
      }
      this.updateCount();
      if (correct) return this.reward(item, question.explain, res.value.newlyCollected);
      b.classList.add('chosen-wrong');
      feedback.replaceChildren(
        el(
          'div',
          { class: 'feedback bad stack' },
          el('strong', {}, '아쉬워요!'),
          el('p', {}, '💡 ', question.hint),
          el(
            'div',
            { class: 'row' },
            button('다른 문제로 다시', () => {
              this.showPanel(el('p', { role: 'status' }, '문제를 고르는 중…'));
              void this.ask(item);
            }, 'primary'),
            button('나중에 하기', () => this.closePanel()),
          ),
        ),
      );
    };
    order.forEach((orig, i) => {
      const b = el('button', { type: 'button' }, el('span', { class: 'num' }, String(i + 1)), question.options[orig]!);
      b.addEventListener('click', () => {
        // 조각을 연 누름이 보기 누름으로 이어지지 않게(설계 10.3-7)
        if (saving || performance.now() - openedAt < OPEN_GUARD_MS) return;
        void submit(orig, b);
      });
      buttons.push(b);
      options.append(b);
    });
    this.showPanel(
      el('div', { class: 'hunt-panel-head' }, el('img', { src: silhouetteUrl(item.id), alt: '' }), el('div', {}, el('strong', {}, item.name), item.replica && el('span', { class: 'badge' }, '학습용 재현'), el('div', { class: 'muted' }, `${item.lesson} · 교과서 ${item.pages}쪽`))),
      el('h2', {}, question.q),
      options,
      feedback,
    );
  }

  private reward(item: Item, explain: string, fresh: boolean) {
    this.active.delete(item.id);
    this.scene?.remove(item.id);
    this.scene?.showReward(item.id);
    this.showPanel(
      el(
        'div',
        { class: 'feedback good stack' },
        el('strong', { class: 'big-text' }, fresh ? `📖 ${this.o.words.collected}` : '⭕ 정답이에요'),
        this.o.kind === 'flat' && el('img', { class: 'hunt-reward-img', src: imageUrl(item.id), alt: `${item.name} 그림` }),
        el('h2', {}, item.name),
        el('p', {}, explain),
        el('p', { class: 'muted' }, `교과서 ${item.pages}쪽`),
      ),
      el(
        'div',
        { class: 'row' },
        button('계속 찾기', () => {
          this.scene?.clearReward();
          this.closePanel();
          this.nextSpawnAt = performance.now() + RESPAWN_DELAY_MS;
        }, 'primary big'),
        button('3D로 자세히 보기', () => this.end('observe', item.id)),
      ),
    );
  }

  private showDone() {
    this.showPanel(
      el('div', { class: 'feedback good stack' }, el('strong', { class: 'big-text' }, '범위 안 조각을 모두 찾았어요!'), el('p', {}, '복습 조각을 찾아 문제를 더 풀어 볼까요? 복습 문제는 기록을 바꾸지 않아요.')),
      el(
        'div',
        { class: 'row' },
        button('복습 조각 찾기', () => {
          this.review = true;
          this.updateCount();
          this.closePanel();
          this.fill();
        }, 'primary big'),
        button('그만하기', () => this.end('user')),
      ),
    );
  }

  // ---------- 끝 ----------
  /** 여러 번 불러도 한 번만 정리한다. */
  end(reason: ExitReason, extra?: string) {
    if (this._ended) return;
    this._ended = true;
    clearInterval(this.fillTimer);
    clearTimeout(this.restTimer);
    clearTimeout(this.msgTimer);
    try {
      this.scene?.stop();
    } catch (e) {
      console.warn(e);
    }
    this.ui.root.remove();
    document.body.classList.remove('hunting');
    if (reason !== 'leave') this.o.onExit(reason, extra);
  }
}
