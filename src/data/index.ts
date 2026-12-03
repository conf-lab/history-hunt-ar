import type { Item, Question, Unit } from './types';
import { UNIT3 } from './unit3';

export type { Item, Question, Unit };

/** 앞으로 1·2단원을 여기에 더한다. 공개 여부는 단원의 published로 정한다. */
export const UNITS: Unit[] = [UNIT3];

export const ALL_ITEMS: Item[] = UNITS.flatMap((u) => u.items);

const byId = new Map(ALL_ITEMS.map((i) => [i.id, i]));

export type Lookup = { kind: 'ok'; item: Item; unit: Unit } | { kind: 'unpublished'; item: Item; unit: Unit } | { kind: 'missing' };

export function lookup(id: string): Lookup {
  const item = byId.get(id);
  if (!item) return { kind: 'missing' };
  const unit = UNITS.find((u) => u.id === item.unit)!;
  return unit.published ? { kind: 'ok', item, unit } : { kind: 'unpublished', item, unit };
}

export function unitOf(item: Item): Unit {
  return UNITS.find((u) => u.id === item.unit)!;
}

export const modelUrl = (id: string) => `models/${id}.glb`;
export const imageUrl = (id: string) => `images/${id}.webp`;
export const silhouetteUrl = (id: string) => `images/${id}-s.webp`;

/** "131, 137", "150~152" → 쪽 번호 집합 */
export function pageSet(text: string): Set<number> {
  const out = new Set<number>();
  for (const part of text.split(',').map((p) => p.trim())) {
    const m = /^(\d+)(?:~(\d+))?$/.exec(part);
    if (!m) return new Set();
    const a = Number(m[1]);
    const b = Number(m[2] ?? m[1]);
    for (let i = a; i <= b; i++) out.add(i);
  }
  return out;
}

/** 금지 표현: 3단원에서 쓰지 않기로 한 말 */
const FORBIDDEN = [/잡(았|기|아|을)/, /발굴/, /포획/, /사냥/, /폭죽/];

/** 데이터 규칙을 검사해 문제 목록을 돌려준다. 테스트와 개발 화면에서 쓴다. */
export function validate(units: Unit[] = UNITS): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const unit of units) {
    for (const item of unit.items) {
      const where = item.id;
      if (!/^\d-\d\d$/.test(item.id)) errors.push(`${where}: 번호 형식`);
      if (!item.id.startsWith(`${unit.id}-`) || item.unit !== unit.id) errors.push(`${where}: 단원 불일치`);
      if (ids.has(item.id)) errors.push(`${where}: 번호 중복`);
      ids.add(item.id);
      if (item.questions.length < 3 || item.questions.length > 5) errors.push(`${where}: 문항 수 ${item.questions.length}`);
      if (!item.sources.length) errors.push(`${where}: 출처 없음`);
      for (const s of item.sources) if (s.url && !s.url.startsWith('https://')) errors.push(`${where}: 출처 주소는 https만`);
      const pages = pageSet(item.pages);
      if (!pages.size) errors.push(`${where}: 쪽수 형식`);
      if (!item.summary || !item.lookFor || !item.pages) errors.push(`${where}: 설명 빠짐`);
      const qids = new Set<string>();
      for (const q of item.questions) {
        if (qids.has(q.id)) errors.push(`${where}/${q.id}: 문항 번호 중복`);
        qids.add(q.id);
        if (q.options.length !== 4) errors.push(`${where}/${q.id}: 보기 수`);
        if (new Set(q.options).size !== 4) errors.push(`${where}/${q.id}: 같은 보기`);
        if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer > 3) errors.push(`${where}/${q.id}: 정답 위치`);
        if (!q.hint || !q.explain) errors.push(`${where}/${q.id}: 힌트·해설 빠짐`);
        // 힌트가 가리키는 쪽은 카드에 표시한 쪽수 범위 안에 있어야 한다.
        // "150~152쪽" 같은 범위 표기도 모든 쪽을 검사한다.
        for (const m of q.hint.matchAll(/(\d{2,3})(?:~(\d{2,3}))?쪽/g)) {
          const from = Number(m[1]);
          const to = Number(m[2] ?? m[1]);
          for (let p = from; p <= to; p++) if (!pages.has(p)) errors.push(`${where}/${q.id}: 힌트 쪽수 ${p}가 카드 쪽수(${item.pages}) 밖`);
        }
      }
      if (unit.id === 3) {
        const text = [item.summary, item.lookFor, ...item.questions.flatMap((q) => [q.q, q.hint, q.explain, ...q.options])].join('\n');
        for (const re of FORBIDDEN) if (re.test(text)) errors.push(`${where}: 금지 표현 ${re}`);
      }
    }
    if (unit.id === 3) {
      for (const w of Object.values(unit.words)) for (const re of FORBIDDEN) if (re.test(w)) errors.push(`단원 ${unit.id}: 금지 표현 ${re}`);
    }
  }
  return errors;
}
