import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { ALL_ITEMS, UNITS, lookup, validate } from '../src/data';
import { apply, decode, encode, plan, samePlan } from '../src/core/backup';
import { pickQuestion, shuffleOrder } from '../src/core/quiz';
import { appBase, browserName, cardUrl, normalizeCard, parseHash, parseScan } from '../src/core/route';
import { STORAGE_KEY, Store, emptyState, parse, stats, type KV, type Locker } from '../src/core/store';

class MemKV implements KV {
  data = new Map<string, string>();
  failWrites = false;
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.failWrites) throw new Error('QuotaExceededError');
    this.data.set(k, v);
  }
}

/** 차례대로 실행하는 잠금(테스트용) */
function serialLocker(): Locker {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T> | T) => {
    const run = tail.then(fn);
    tail = run.catch(() => {});
    return run;
  };
}

const IDS = ALL_ITEMS.map((i) => i.id);

describe('데이터', () => {
  it('규칙을 모두 지킨다', () => {
    expect(validate()).toEqual([]);
  });

  it('3단원은 12개이고 모델·이미지·실루엣 파일이 있다', () => {
    const u3 = UNITS.find((u) => u.id === 3)!;
    expect(u3.items).toHaveLength(12);
    for (const item of u3.items) {
      expect(existsSync(`public/models/${item.id}.glb`), item.id).toBe(true);
      expect(existsSync(`public/images/${item.id}.webp`), item.id).toBe(true);
      expect(existsSync(`public/images/${item.id}-s.webp`), item.id).toBe(true);
    }
  });

  it('정답 위치가 한쪽으로 몰리지 않는다(화면에서 섞지만 데이터도 고르게)', () => {
    const counts = [0, 0, 0, 0];
    for (const item of ALL_ITEMS) for (const q of item.questions) counts[q.answer]! += 1;
    for (const c of counts) expect(c).toBeGreaterThan(0);
  });

  it('금지 표현을 잡아낸다', () => {
    const bad = structuredClone(UNITS);
    bad[0]!.items[0]!.summary = '유물을 발굴했어요';
    expect(validate(bad).some((e) => e.includes('금지 표현'))).toBe(true);
  });

  it('번호로 찾는다', () => {
    expect(lookup('3-01').kind).toBe('ok');
    expect(lookup('3-99').kind).toBe('missing');
    expect(lookup('1-01').kind).toBe('missing');
  });
});

describe('카드 번호와 주소', () => {
  it('번호 입력을 정리한다', () => {
    expect(normalizeCard('301')).toBe('3-01');
    expect(normalizeCard('3-01')).toBe('3-01');
    expect(normalizeCard(' 3 12 ')).toBe('3-12');
    expect(normalizeCard('31')).toBeNull();
    expect(normalizeCard('3a1')).toBeNull();
    expect(normalizeCard('3011')).toBeNull();
  });

  it('공개 주소와 지금 앱 주소의 카드만 받는다', () => {
    const here = 'http://localhost:5173/#/scan';
    expect(parseScan(cardUrl('3-05'), here)).toEqual({ kind: 'card', id: '3-05' });
    expect(parseScan('https://conf-lab.github.io/history-hunt-ar/index.html#/c/3-05', here)).toEqual({ kind: 'card', id: '3-05' });
    expect(parseScan('http://localhost:5173/#/c/3-02', here)).toEqual({ kind: 'card', id: '3-02' });
    expect(parseScan('https://evil.example/history-hunt-ar/#/c/3-01', here).kind).toBe('foreign');
    expect(parseScan('https://conf-lab.github.io/other/#/c/3-01', here).kind).toBe('foreign');
    expect(parseScan('https://conf-lab.github.io/history-hunt-ar/?x=1#/c/3-01', here).kind).toBe('foreign');
    expect(parseScan('https://conf-lab.github.io/history-hunt-ar/#/c/301', here).kind).toBe('foreign');
    expect(parseScan('그냥 글자', here).kind).toBe('foreign');
  });

  it('앱 주소를 정리한다', () => {
    expect(appBase('https://a.b/x/index.html#/dex')).toBe('https://a.b/x/');
    expect(appBase('https://a.b/x')).toBe('https://a.b/x/');
  });

  it('화면 주소를 해석한다', () => {
    expect(parseHash('#/c/3-01')).toEqual({ name: 'card', id: '3-01' });
    expect(parseHash('#/quiz/3-12')).toEqual({ name: 'quiz', id: '3-12' });
    expect(parseHash('#/c/abc')).toEqual({ name: 'home' });
    expect(parseHash('#/print/3')).toEqual({ name: 'print', unit: 3 });
    expect(parseHash('')).toEqual({ name: 'home' });
  });

  it('브라우저 이름', () => {
    expect(browserName('Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36')).toBe('삼성 인터넷');
    expect(browserName('Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')).toBe('Chrome');
    expect(browserName('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1')).toBe('Safari');
  });
});

describe('문항 고르기', () => {
  const qs = ALL_ITEMS[0]!.questions;
  it('안 낸 문항부터', () => {
    const asked = qs.slice(0, qs.length - 1).map((q) => q.id);
    const { question, restart } = pickQuestion(qs, asked, () => 0.5);
    expect(question.id).toBe(qs[qs.length - 1]!.id);
    expect(restart).toBe(false);
  });
  it('모두 냈으면 다시 시작하되 바로 앞 문항은 피한다', () => {
    const asked = qs.map((q) => q.id);
    for (let i = 0; i < 20; i++) {
      const { question, restart } = pickQuestion(qs, asked, () => i / 20);
      expect(restart).toBe(true);
      expect(question.id).not.toBe(asked[asked.length - 1]);
    }
  });
  it('보기 섞기는 0~3을 한 번씩', () => {
    for (let i = 0; i < 10; i++) expect([...shuffleOrder(4)].sort()).toEqual([0, 1, 2, 3]);
  });
});

describe('저장', () => {
  it('망가진 값과 다른 버전은 빈 기록으로', () => {
    expect(parse('{')).toEqual(emptyState());
    expect(parse(JSON.stringify({ v: 99, gen: 3 }))).toEqual(emptyState(3));
    expect(parse(JSON.stringify({ v: 1, gen: 1, items: { '3-01': { collected: 'yes' } } })).items).toEqual({});
  });

  it('첫 답과 모으기를 기록한다', async () => {
    const kv = new MemKV();
    const s = new Store(kv, serialLocker());
    let r = await s.answer('3-01', false);
    expect(r.ok && r.value).toEqual({ firstTime: true, newlyCollected: false });
    r = await s.answer('3-01', true);
    expect(r.ok && r.value).toEqual({ firstTime: false, newlyCollected: true });
    expect(s.record('3-01')).toMatchObject({ collected: true, first: false, attempts: 2 });
    expect(stats(s.state, IDS)).toMatchObject({ collected: 1, answered: 1, firstRight: 0, rate: 0 });
  });

  it('다른 탭의 쓰기를 덮어쓰지 않는다', async () => {
    const kv = new MemKV();
    const lock = serialLocker();
    const a = new Store(kv, lock);
    const b = new Store(kv, lock);
    await a.answer('3-01', true);
    await b.answer('3-02', true); // b는 3-01을 모르는 채로 시작했지만 최신 값을 읽어 합친다
    expect(Object.keys(parse(kv.getItem(STORAGE_KEY)).items).sort()).toEqual(['3-01', '3-02']);
  });

  it('초기화 뒤 이전 세대 화면의 쓰기는 버린다', async () => {
    const kv = new MemKV();
    const lock = serialLocker();
    const teacher = new Store(kv, lock);
    const student = new Store(kv, lock);
    await student.answer('3-01', true);
    await teacher.resetAll();
    const late = await student.answer('3-02', true);
    expect(late.ok).toBe(false);
    expect(!late.ok && late.reason).toBe('stale');
    expect(parse(kv.getItem(STORAGE_KEY)).items).toEqual({});
    // 세대를 따라잡은 뒤에는 다시 쓸 수 있다.
    const again = await student.answer('3-02', true);
    expect(again.ok).toBe(true);
  });

  it('다른 탭 초기화 소식(reload)을 받은 뒤에도, 초기화 전에 연 문제 화면의 답은 버린다', async () => {
    const kv = new MemKV();
    const lock = serialLocker();
    const teacher = new Store(kv, lock);
    const student = new Store(kv, lock);
    const quizGen = student.generation; // 문제 화면을 연 때의 세대
    await teacher.resetAll();
    student.reload(); // storage 이벤트
    expect(student.generation).toBe(quizGen + 1);
    const late = await student.answer('3-01', true, quizGen);
    expect(!late.ok && late.reason).toBe('stale');
    expect(parse(kv.getItem(STORAGE_KEY)).items).toEqual({});
  });

  it('문항 고르기와 낸 기록은 최신 값으로 한 번에', async () => {
    const kv = new MemKV();
    const lock = serialLocker();
    const a = new Store(kv, lock);
    const b = new Store(kv, lock);
    const qs = ALL_ITEMS[0]!.questions;
    const pick = (asked: string[]) => {
      const p = pickQuestion(qs, asked, () => 0);
      return { qid: p.question.id, restart: p.restart };
    };
    const seen = new Set<string>();
    for (let i = 0; i < qs.length; i++) {
      const r = await (i % 2 ? a : b).nextQuestion(qs[0] ? ALL_ITEMS[0]!.id : '', pick);
      if (!r.ok) throw new Error('쓰기 실패');
      seen.add(r.value);
    }
    // 두 탭이 번갈아 골라도 같은 순서 안에서는 겹치지 않는다.
    expect(seen.size).toBe(qs.length);
    const again = await a.nextQuestion(ALL_ITEMS[0]!.id, pick);
    expect(again.ok && parse(kv.getItem(STORAGE_KEY)).items[ALL_ITEMS[0]!.id]!.asked).toEqual([again.ok ? again.value : '']);
  });

  it('초기화해도 교사 번호는 남는다', async () => {
    const s = new Store(new MemKV(), serialLocker());
    await s.setPin('1234');
    await s.answer('3-01', true);
    await s.resetAll();
    expect(s.state.pin).toBe('1234');
    expect(s.state.items).toEqual({});
    expect(s.state.gen).toBe(1);
  });

  it('저장에 실패하면 화면 값도 그대로', async () => {
    const kv = new MemKV();
    const s = new Store(kv, serialLocker());
    kv.failWrites = true;
    const r = await s.answer('3-01', true);
    expect(!r.ok && r.reason).toBe('storage');
    expect(s.record('3-01').collected).toBe(false);
  });
});

describe('기록 옮기기 코드', () => {
  const state = () => {
    const s = emptyState();
    s.items['3-01'] = { collected: true, first: true, attempts: 1, asked: ['a'] };
    s.items['3-02'] = { collected: true, first: false, attempts: 3, asked: [] };
    s.items['3-03'] = { collected: false, first: false, attempts: 1, asked: [] };
    s.items['3-04'] = { collected: false, attempts: 0, asked: ['b'] };
    return s;
  };

  it('내보내고 다시 읽는다', () => {
    const code = encode(state(), IDS)!;
    expect(code).toMatch(/^HH1-301A302B303E-[0-9A-F]{4}$/);
    const d = decode(code.toLowerCase(), IDS);
    expect(d.ok && d.entries).toEqual([
      { id: '3-01', collected: true, first: true },
      { id: '3-02', collected: true, first: false },
      { id: '3-03', collected: false, first: false },
    ]);
  });

  it('기록이 없으면 코드도 없다', () => {
    expect(encode(emptyState(), IDS)).toBeNull();
  });

  it('틀린 코드는 거절한다', () => {
    const code = encode(state(), IDS)!;
    expect(decode(code.replace('301A', '301B'), IDS).ok).toBe(false); // 검사값 불일치
    expect(decode('HH1-399A-0000', IDS).ok).toBe(false);
    expect(decode('HH2-301A-0000', IDS)).toMatchObject({ ok: false });
    expect(decode('아무거나', IDS).ok).toBe(false);
    const dup = 'HH1-301A301A-';
    const body = '301A301A';
    // 같은 카드 두 번: 검사값을 맞춰도 거절
    let h = 0x811c9dc5;
    for (const ch of body) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
    const sum = h.toString(16).padStart(8, '0').slice(0, 4).toUpperCase();
    expect(decode(dup + sum, IDS)).toMatchObject({ ok: false, error: expect.stringContaining('두 번') });
  });

  it('합치기: 모은 것은 합집합, 받는 기기의 첫 답은 그대로, 여러 번 해도 같다', () => {
    const target = emptyState();
    target.items['3-02'] = { collected: false, first: true, attempts: 1, asked: ['c'] };
    const d = decode(encode(state(), IDS)!, IDS);
    if (!d.ok) throw new Error(d.error);
    const p = plan(target, d.entries);
    expect(p).toEqual({ newCollected: ['3-01', '3-02'], newFirst: ['3-01', '3-03'] });
    apply(target, d.entries);
    const once = structuredClone(target);
    apply(target, d.entries);
    expect(target).toEqual(once);
    expect(target.items['3-02']).toEqual({ collected: true, first: true, attempts: 1, asked: ['c'] });
    expect(samePlan(plan(target, d.entries), { newCollected: [], newFirst: [] })).toBe(true);
  });
});
