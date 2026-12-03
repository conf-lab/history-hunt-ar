/**
 * 기록 옮기기 코드(백업).
 * 형식: HH1-<항목들>-<검사값>
 *   항목: 대상 번호의 숫자 3자리 + 상태 글자. 예) 301A
 *   A = 모음, 첫 답 맞음 / B = 모음, 첫 답 틀림 / E = 아직 못 모음, 첫 답 틀림
 *   검사값: 항목 글자의 FNV-1a 해시 앞 4자리(16진수)
 * 시도 수와 문항 순서는 옮기지 않는다(같은 코드를 여러 번 가져와도 결과가 같아야 하므로).
 */
import { emptyRecord, type State } from './store';

const PREFIX = 'HH1';
type Flag = 'A' | 'B' | 'E';

export interface Entry {
  id: string;
  collected: boolean;
  first: boolean;
}

function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0').slice(0, 4).toUpperCase();
}

const toDigits = (id: string) => id.replace('-', '');
const fromDigits = (d: string) => `${d[0]}-${d.slice(1)}`;

/** 내보낼 것이 없으면 null */
export function encode(state: State, ids: string[]): string | null {
  let body = '';
  for (const id of [...ids].sort()) {
    const r = state.items[id];
    if (!r || r.first === undefined) continue;
    const flag: Flag | null = r.collected ? (r.first ? 'A' : 'B') : r.first ? null : 'E';
    // 첫 답이 맞았는데 못 모은 경우는 생길 수 없으므로 내보내지 않는다.
    if (flag) body += toDigits(id) + flag;
  }
  if (!body) return null;
  return `${PREFIX}-${body}-${fnv(body)}`;
}

export type Decoded = { ok: true; entries: Entry[] } | { ok: false; error: string };

export function decode(code: string, ids: string[]): Decoded {
  const text = code.trim().toUpperCase().replace(/\s+/g, '');
  const m = /^HH(\d+)-((?:\d{3}[ABE])+)-([0-9A-F]{4})$/.exec(text);
  if (!m) return { ok: false, error: '코드 모양이 올바르지 않아요.' };
  if (m[1] !== '1') return { ok: false, error: '이 앱보다 새 버전에서 만든 코드예요. 앱을 새로 고친 뒤 다시 해 보세요.' };
  const body = m[2]!;
  if (body.length > 4 * 200) return { ok: false, error: '코드가 너무 길어요.' };
  if (fnv(body) !== m[3]) return { ok: false, error: '코드 글자가 하나 이상 틀렸어요. 다시 확인해 주세요.' };
  const known = new Set(ids);
  const seen = new Set<string>();
  const entries: Entry[] = [];
  for (let i = 0; i < body.length; i += 4) {
    const id = fromDigits(body.slice(i, i + 3));
    const flag = body[i + 3] as Flag;
    if (!known.has(id)) return { ok: false, error: `이 앱에 없는 카드(${id})가 들어 있어요.` };
    if (seen.has(id)) return { ok: false, error: '같은 카드가 두 번 들어 있어요.' };
    seen.add(id);
    entries.push({ id, collected: flag !== 'E', first: flag === 'A' });
  }
  return { ok: true, entries };
}

export interface MergePlan {
  /** 새로 도감에 들어갈 대상 */
  newCollected: string[];
  /** 첫 답 기록이 새로 생길 대상 */
  newFirst: string[];
}

/** 받는 기기(state)에 코드를 합치면 무엇이 바뀌는지 계산한다. state는 바꾸지 않는다. */
export function plan(state: State, entries: Entry[]): MergePlan {
  const newCollected: string[] = [];
  const newFirst: string[] = [];
  for (const e of entries) {
    const r = state.items[e.id];
    if (e.collected && !r?.collected) newCollected.push(e.id);
    if (r?.first === undefined) newFirst.push(e.id);
  }
  return { newCollected, newFirst };
}

export const samePlan = (a: MergePlan, b: MergePlan) =>
  a.newCollected.join() === b.newCollected.join() && a.newFirst.join() === b.newFirst.join();

/** 합치기: 모은 것은 합집합, 첫 답은 받는 기기에 이미 있으면 그대로 둔다. */
export function apply(state: State, entries: Entry[]) {
  for (const e of entries) {
    const r = (state.items[e.id] ??= emptyRecord());
    if (e.collected) r.collected = true;
    if (r.first === undefined) r.first = e.first;
  }
}
