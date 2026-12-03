export interface Question {
  /** 대상 안에서 고유한 번호(저장에 쓰므로 바꾸지 않는다) */
  id: string;
  q: string;
  /** 보기 4개. 화면에서는 섞어서 보여 준다. */
  options: [string, string, string, string];
  /** options 안의 정답 위치(0~3) */
  answer: number;
  /** 틀렸을 때 보여 줄 힌트(어디를 보면 되는지) */
  hint: string;
  /** 맞혔을 때 덧붙이는 해설 */
  explain: string;
}

export interface Source {
  label: string;
  url?: string;
}

export interface Item {
  /** 카드 번호와 같다. 예: 3-01 */
  id: string;
  unit: number;
  /** 차시 주제 */
  lesson: string;
  /** 박기범 교과서 인쇄 쪽 */
  pages: string;
  name: string;
  year: string;
  place: string;
  /** 실제 크기 설명. 모델은 관찰용 축척이다. */
  realSize: string;
  /** 실물을 특정하지 않고 학습용으로 다시 만든 것인가 */
  replica: boolean;
  /** 도감 설명 2~3문장 */
  summary: string;
  /** 관찰할 때 생각해 볼 질문 */
  lookFor: string;
  /** 교사용 참고(학생 화면에는 접어 둠) */
  teacherNote?: string;
  sources: Source[];
  questions: Question[];
}

export interface Unit {
  id: number;
  title: string;
  /** 공개된 단원만 카드가 동작한다 */
  published: boolean;
  /** "발굴" 대신 쓰는 동사 등 단원별 표현 */
  words: { collect: string; collected: string; dex: string };
  items: Item[];
}
