/** 공개 주소. QR 카드에는 이 주소가 들어간다. */
export const OFFICIAL_BASE = 'https://conf-lab.github.io/history-hunt-ar/';

const CARD_HASH = /^#\/c\/(\d-\d\d)$/;

/** 카드 번호 입력을 정리한다: "301", "3-01", "3 01" → "3-01". 모양이 틀리면 null */
export function normalizeCard(input: string): string | null {
  const digits = input.replace(/[\s-]/g, '');
  if (!/^\d{3}$/.test(digits)) return null;
  return `${digits[0]}-${digits.slice(1)}`;
}

/** 앱 주소(해시 앞부분)를 비교용으로 정리한다. index.html은 빼고, 끝의 /는 붙인다. */
export function appBase(href: string): string {
  const u = new URL(href);
  let path = u.pathname.replace(/index\.html$/, '');
  if (!path.endsWith('/')) path += '/';
  return `${u.origin}${path}`;
}

export type CardScan = { kind: 'card'; id: string } | { kind: 'foreign' };

/**
 * QR에서 읽은 글을 해석한다. 공개 주소나 지금 열린 앱 주소의 카드 링크만 받는다.
 * (지금 앱 주소도 받는 까닭: 시험용 주소에서 인쇄한 카드도 쓸 수 있게)
 */
export function parseScan(text: string, currentHref: string): CardScan {
  let u: URL;
  try {
    u = new URL(text.trim());
  } catch {
    return { kind: 'foreign' };
  }
  if (u.search) return { kind: 'foreign' };
  const base = appBase(u.href);
  if (base !== OFFICIAL_BASE && base !== appBase(currentHref)) return { kind: 'foreign' };
  const m = CARD_HASH.exec(u.hash);
  return m ? { kind: 'card', id: m[1]! } : { kind: 'foreign' };
}

export const cardUrl = (id: string, base = OFFICIAL_BASE) => `${base}#/c/${id}`;

export type Route =
  | { name: 'home' }
  | { name: 'hunt' }
  | { name: 'scan' }
  | { name: 'number' }
  | { name: 'card'; id: string }
  | { name: 'view'; id: string }
  | { name: 'quiz'; id: string }
  | { name: 'dex' }
  | { name: 'detail'; id: string }
  | { name: 'today' }
  | { name: 'backup' }
  | { name: 'teacher' }
  | { name: 'print'; unit: number }
  | { name: 'paper'; unit: number };

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, '');
  const parts = h.split('/').filter(Boolean);
  const [a, b] = parts;
  const id = b && /^\d-\d\d$/.test(b) ? b : null;
  switch (a) {
    case 'hunt':
      return { name: 'hunt' };
    case 'scan':
      return { name: 'scan' };
    case 'number':
      return { name: 'number' };
    case 'c':
      return id ? { name: 'card', id } : { name: 'home' };
    case 'v':
      return id ? { name: 'view', id } : { name: 'home' };
    case 'quiz':
      return id ? { name: 'quiz', id } : { name: 'home' };
    case 'dex':
      return { name: 'dex' };
    case 'd':
      return id ? { name: 'detail', id } : { name: 'dex' };
    case 'today':
      return { name: 'today' };
    case 'backup':
      return { name: 'backup' };
    case 'teacher':
      return { name: 'teacher' };
    case 'print':
      return b && /^\d$/.test(b) ? { name: 'print', unit: Number(b) } : { name: 'teacher' };
    case 'paper':
      return b && /^\d$/.test(b) ? { name: 'paper', unit: Number(b) } : { name: 'teacher' };
    default:
      return { name: 'home' };
  }
}

/** 브라우저 이름(기록이 브라우저마다 따로라서 화면에 알려 준다) */
export function browserName(ua: string): string {
  if (/SamsungBrowser/i.test(ua)) return '삼성 인터넷';
  if (/Whale/i.test(ua)) return '네이버 웨일';
  if (/EdgA?\//i.test(ua)) return 'Edge';
  if (/CriOS|Chrome\//i.test(ua)) return 'Chrome';
  if (/FxiOS|Firefox/i.test(ua)) return 'Firefox';
  if (/Safari/i.test(ua)) return 'Safari';
  return '이 브라우저';
}
