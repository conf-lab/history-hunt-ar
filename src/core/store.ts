/**
 * 기기 브라우저에 도감 기록을 저장한다.
 * - 모든 쓰기는 "잠금 → 최신 읽기 → 바꾸기 → 쓰기" 순서(다른 탭과 덮어쓰기 방지)
 * - 초기화할 때 세대 번호(gen)를 올린다. 이전 세대에서 시작한 화면의 뒤늦은 쓰기는 버린다.
 */
export const STORAGE_KEY = 'history-hunt-ar:v1';
export const LOCK_NAME = 'history-hunt-ar';
const SCHEMA = 1;

export interface ItemRecord {
  collected: boolean;
  /** 처음 답한 결과. 아직 안 답했으면 없음 */
  first?: boolean;
  attempts: number;
  /** 이번 순서에서 이미 낸 문항 번호 */
  asked: string[];
}

export interface State {
  v: number;
  gen: number;
  items: Record<string, ItemRecord>;
  /** 교사 초기화 번호(4자리). 실수 방지용이지 보안 수단이 아니다. */
  pin?: string;
}

export interface KV {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type Locker = <T>(fn: () => Promise<T> | T) => Promise<T>;

export const emptyState = (gen = 0): State => ({ v: SCHEMA, gen, items: {} });

export const emptyRecord = (): ItemRecord => ({ collected: false, attempts: 0, asked: [] });

function isRecord(r: unknown): r is ItemRecord {
  if (!r || typeof r !== 'object') return false;
  const o = r as Record<string, unknown>;
  return (
    typeof o.collected === 'boolean' &&
    (o.first === undefined || typeof o.first === 'boolean') &&
    typeof o.attempts === 'number' &&
    Array.isArray(o.asked) &&
    o.asked.every((x) => typeof x === 'string')
  );
}

/** 저장된 글을 읽는다. 망가진 값은 버리고, 옛 형식은 지금 형식으로 바꾼다. */
export function parse(raw: string | null): State {
  if (!raw) return emptyState();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return emptyState();
  }
  if (!data || typeof data !== 'object') return emptyState();
  const o = data as Record<string, unknown>;
  // 앞으로 형식이 바뀌면 여기서 v에 따라 옮긴다.
  if (o.v !== SCHEMA) return emptyState(typeof o.gen === 'number' ? o.gen : 0);
  const items: Record<string, ItemRecord> = {};
  if (o.items && typeof o.items === 'object') {
    for (const [id, r] of Object.entries(o.items as Record<string, unknown>)) if (isRecord(r)) items[id] = { ...r, asked: [...r.asked] };
  }
  const state: State = { v: SCHEMA, gen: typeof o.gen === 'number' ? o.gen : 0, items };
  if (typeof o.pin === 'string' && /^\d{4}$/.test(o.pin)) state.pin = o.pin;
  return state;
}

/** 브라우저 Web Locks가 있으면 쓰고, 없으면 그냥 실행한다(탭 간 경합은 감수). */
export const browserLocker: Locker = (fn) => {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (locks?.request) return locks.request(LOCK_NAME, () => fn()) as Promise<Awaited<ReturnType<typeof fn>>>;
  return Promise.resolve().then(fn);
};

/** Web Locks가 없으면 여러 탭을 동시에 쓸 때 기록이 덮일 수 있다(화면에 안내한다). */
export const hasLocks = () => !!(globalThis.navigator as Navigator | undefined)?.locks?.request;

export type WriteResult<T> = { ok: true; state: State; value: T } | { ok: false; reason: 'stale' | 'storage'; state: State };

export class Store {
  /** 이 화면이 알고 있는 세대 */
  private gen: number;
  private cached: State;
  private listeners = new Set<(s: State) => void>();

  constructor(
    private kv: KV,
    private lock: Locker = browserLocker,
  ) {
    this.cached = this.read();
    this.gen = this.cached.gen;
  }

  read(): State {
    try {
      return parse(this.kv.getItem(STORAGE_KEY));
    } catch {
      return emptyState();
    }
  }

  get state(): State {
    return this.cached;
  }

  record(id: string): ItemRecord {
    return this.cached.items[id] ?? emptyRecord();
  }

  onChange(fn: (s: State) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 다른 탭에서 바뀌었을 때(storage 이벤트) 부른다. 초기화됐으면 세대도 따라간다. */
  reload() {
    this.cached = this.read();
    this.gen = this.cached.gen;
    this.emit();
  }

  private emit() {
    for (const fn of this.listeners) fn(this.cached);
  }

  /** 지금 알고 있는 세대. 화면을 열 때 받아 두었다가 쓰기에 넘긴다. */
  get generation(): number {
    return this.gen;
  }

  /**
   * 최신 값을 읽어 fn으로 바꾼 뒤 저장한다. fn은 state를 직접 바꾸고 결과값을 돌려준다.
   * gen(화면을 열 때의 세대)이 잠금 안에서 읽은 최신 세대와 다르면 쓰지 않는다.
   * gen을 넘기지 않으면 이 Store가 알고 있는 세대와 비교한다.
   */
  async update<T>(fn: (s: State) => T, opts: { reset?: boolean; gen?: number } = {}): Promise<WriteResult<T>> {
    return this.lock(() => {
      const latest = this.read();
      const expected = opts.gen ?? this.gen;
      if (!opts.reset && latest.gen !== expected) {
        this.cached = latest;
        this.gen = latest.gen;
        this.emit();
        return { ok: false as const, reason: 'stale' as const, state: latest };
      }
      const value = fn(latest);
      if (opts.reset) latest.gen += 1;
      try {
        this.kv.setItem(STORAGE_KEY, JSON.stringify(latest));
      } catch {
        // 저장하지 못했으면 화면의 값도 바꾸지 않는다.
        this.cached = this.read();
        this.emit();
        return { ok: false as const, reason: 'storage' as const, state: this.cached };
      }
      this.cached = latest;
      this.gen = latest.gen;
      this.emit();
      return { ok: true as const, state: latest, value };
    });
  }

  /**
   * 낼 문항을 최신 기록으로 고르고, 낸 것으로 적는다(한 번의 잠금 안에서).
   * pick은 (이번 순서에서 낸 문항들) → { 고른 문항 번호, 순서를 새로 시작했는가 }
   */
  nextQuestion(id: string, pick: (asked: string[]) => { qid: string; restart: boolean }, gen?: number) {
    return this.update(
      (s) => {
        const r = (s.items[id] ??= emptyRecord());
        const { qid, restart } = pick(r.asked);
        if (restart) r.asked = [];
        if (!r.asked.includes(qid)) r.asked.push(qid);
        return qid;
      },
      { gen },
    );
  }

  /** 답을 기록한다. 맞히면 도감에 들어간다. 이번이 첫 답이었는지 돌려준다. */
  answer(id: string, correct: boolean, gen?: number) {
    return this.update((s) => {
      const r = (s.items[id] ??= emptyRecord());
      r.attempts += 1;
      const firstTime = r.first === undefined;
      const wasCollected = r.collected;
      if (firstTime) r.first = correct;
      if (correct) r.collected = true;
      return { firstTime, newlyCollected: correct && !wasCollected };
    }, { gen });
  }

  setPin(pin: string) {
    if (!/^\d{4}$/.test(pin)) throw new Error('번호는 숫자 4자리');
    return this.update((s) => {
      s.pin = pin;
    });
  }

  /** 기록을 모두 지운다. 교사 번호는 남긴다. */
  resetAll() {
    return this.update(
      (s) => {
        s.items = {};
      },
      { reset: true },
    );
  }
}

/** 오늘의 기록: 모은 수, 답한 수, 첫 시도에 맞힌 수 */
export function stats(state: State, ids: string[]) {
  let collected = 0;
  let answered = 0;
  let firstRight = 0;
  for (const id of ids) {
    const r = state.items[id];
    if (!r) continue;
    if (r.collected) collected += 1;
    if (r.first !== undefined) {
      answered += 1;
      if (r.first) firstRight += 1;
    }
  }
  return { collected, answered, firstRight, rate: answered ? firstRight / answered : null };
}
