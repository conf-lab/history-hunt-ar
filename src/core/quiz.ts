import type { Question } from '../data/types';

export type Rng = () => number;

/**
 * 다음에 낼 문항을 고른다: 이번 순서에서 아직 안 낸 것 중에서 무작위.
 * 모두 냈으면 순서를 새로 시작하되, 바로 앞에 낸 문항은 피한다.
 */
export function pickQuestion(questions: Question[], asked: string[], rng: Rng = Math.random): { question: Question; restart: boolean } {
  if (!questions.length) throw new Error('문항이 없습니다.');
  const left = questions.filter((q) => !asked.includes(q.id));
  if (left.length) return { question: left[Math.floor(rng() * left.length)]!, restart: false };
  const last = asked[asked.length - 1];
  const pool = questions.length > 1 ? questions.filter((q) => q.id !== last) : questions;
  return { question: pool[Math.floor(rng() * pool.length)]!, restart: true };
}

/** 보기를 섞는다. 화면 순서 → 원래 위치 */
export function shuffleOrder(n: number, rng: Rng = Math.random): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}
