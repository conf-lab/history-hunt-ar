/**
 * 탐험 모드의 계산(화면·기기와 무관한 순수 함수). 설계 10.4, 10.5, 10.11, 10.12.
 * 좌표: three.js 관례(y 위, 앞 = -z). 방위각(yaw)은 앞(-z)이 0, 오른쪽(+x)이 +.
 */
import { Euler, Quaternion, Vector3 } from 'three';

export type Rng = () => number;
const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

// ---------- 등장 대상 ----------
/**
 * 지금 떠 있는 것(active)에 더해 새로 띄울 대상을 고른다. 동시에 최대 max개, 중복 없음.
 * review가 아니면 아직 기록하지 않은 것만, review면 범위 안 전부.
 */
export function nextTargets(pool: string[], active: string[], collected: (id: string) => boolean, review: boolean, max: number, rng: Rng = Math.random): string[] {
  const room = max - active.length;
  if (room <= 0) return [];
  const left = pool.filter((id) => !active.includes(id) && (review || !collected(id)));
  shuffle(left, rng);
  return left.slice(0, room);
}

/** 범위 안을 모두 기록했는가 */
export function allCollected(pool: string[], collected: (id: string) => boolean) {
  return pool.length > 0 && pool.every(collected);
}

function shuffle<T>(a: T[], rng: Rng) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

// ---------- 방향 ----------
export const yawOf = (dir: { x: number; z: number }) => Math.atan2(dir.x, -dir.z);
export const dirOfYaw = (yaw: number, pitch = 0) => new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
/** -π..π 로 */
export function wrap(a: number) {
  let x = (a + Math.PI) % TAU;
  if (x < 0) x += TAU;
  return x - Math.PI;
}

// ---------- 제자리 배치 ----------
/**
 * 방위를 120° 구역 3개로 나눠, 비어 있는 구역에 하나를 둔다. 지금 보는 방향 ±40°는 피한다.
 * 구역은 시작할 때 정한 기준 방위(anchor)에서 잰다. 빈 구역이 없으면 null.
 */
export function standYaw(anchor: number, viewYaw: number, occupied: number[], rng: Rng = Math.random): number | null {
  const sector = (yaw: number) => Math.floor(((wrap(yaw - anchor) + TAU) % TAU) / (TAU / 3)) % 3;
  const used = new Set(occupied.map(sector));
  const free = [0, 1, 2].filter((s) => !used.has(s));
  if (!free.length) return null;
  shuffle(free, rng);
  for (const s of free) {
    // 구역 안에서 보는 방향 ±40° 밖인 조각들 중 무작위
    const start = anchor + s * (TAU / 3);
    const options: number[] = [];
    for (let i = 0; i < 24; i++) {
      const yaw = wrap(start + ((i + 0.5) / 24) * (TAU / 3));
      if (Math.abs(wrap(yaw - viewYaw)) > 40 * DEG) options.push(yaw);
    }
    if (options.length) return options[Math.floor(rng() * options.length)]!;
  }
  return null;
}

/** B·C의 제자리 조각 높이: 수평선 아래 5~15° */
export const standPitch = (rng: Rng = Math.random) => -(5 + rng() * 10) * DEG;
/** A의 제자리 조각 높이: 눈높이 -0.3m ± 0.2m */
export const standHeight = (eyeY: number, rng: Rng = Math.random) => eyeY - 0.3 + (rng() * 2 - 1) * 0.2;
export const STAND_DISTANCE = 1.6;

// ---------- 걷기 배치 ----------
export interface P3 {
  x: number;
  y: number;
  z: number;
}
const flat = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.z - b.z);

/** 위를 향한 면 점을 후보로 모은다(가까운 점은 합치고, 개수 제한). */
export function addCandidate(list: P3[], p: P3, upY: number, max = 200): boolean {
  if (upY < 0.85) return false;
  if (list.some((q) => Math.abs(q.y - p.y) < 0.15 && flat(q, p) < 0.3)) return false;
  list.push({ x: p.x, y: p.y, z: p.z });
  if (list.length > max) list.shift();
  return true;
}

export interface WalkInput {
  candidates: P3[];
  origin: P3;
  player: P3;
  /** 지금 보는 방향(수평 성분만 씀) */
  view: { x: number; z: number };
  placed: P3[];
}

/**
 * 걷기 배치(설계 10.4 우선순위). 반드시: 원점에서 수평 0.8~3.0m, 다른 조각과 1.2m 이상.
 * 완화 가능(아래부터 완화): 학생에게서 1.0m 이상, 지금 화면 밖.
 */
export function walkSpot(input: WalkInput, rng: Rng = Math.random): P3 | null {
  const hard = input.candidates.filter((c) => {
    const d = flat(c, input.origin);
    return d >= 0.8 && d <= 3.0 && input.placed.every((p) => flat(p, c) >= 1.2);
  });
  const far = (c: P3) => flat(c, input.player) >= 1.0;
  const viewYaw = yawOf(input.view);
  const outOfView = (c: P3) => Math.abs(wrap(yawOf({ x: c.x - input.player.x, z: c.z - input.player.z }) - viewYaw)) > 60 * DEG;
  for (const keep of [(c: P3) => far(c) && outOfView(c), far, () => true]) {
    const ok = hard.filter(keep);
    if (ok.length) return ok[Math.floor(rng() * ok.length)]!;
  }
  return null;
}

// ---------- 추적 상태와 재배치(10.12) ----------
export interface TrackStep {
  /** 거리·속도·조준을 판정해도 되는가 */
  judge: boolean;
  /** 이 프레임에서 한 번 다시 흩는다 */
  respawn: boolean;
  /** 이 프레임에서 걷기를 끈다 */
  walkOff: boolean;
}

export class Tracking {
  private invalidFor = 0;
  private pending = false;
  private walkDisabled = false;
  private counted = false;

  get walkOff() {
    return this.walkDisabled;
  }

  /** XRReferenceSpace reset 이벤트 */
  reset() {
    this.pending = true;
  }

  /** valid = 자세 있음 && emulatedPosition 거짓 */
  frame(valid: boolean, dt: number, walking: boolean): TrackStep {
    if (!valid) {
      this.invalidFor += dt;
      let walkOff = false;
      if (this.invalidFor > 2 && !this.counted) {
        this.counted = true;
        this.pending = true;
        if (walking && !this.walkDisabled) {
          this.walkDisabled = true;
          walkOff = true;
        }
      }
      return { judge: false, respawn: false, walkOff };
    }
    this.invalidFor = 0;
    this.counted = false;
    const respawn = this.pending;
    this.pending = false;
    return { judge: true, respawn, walkOff: false };
  }
}

// ---------- 이동 속도 ----------
export class Speed {
  private samples: { t: number; x: number; z: number }[] = [];

  clear() {
    this.samples = [];
  }

  push(t: number, p: { x: number; z: number }) {
    this.samples.push({ t, x: p.x, z: p.z });
    while (this.samples.length > 2 && t - this.samples[0]!.t > 1) this.samples.shift();
  }

  /** 0.5초 넘게 쌓였는가 */
  ready() {
    const s = this.samples;
    return s.length >= 2 && s[s.length - 1]!.t - s[0]!.t >= 0.5;
  }

  /** 최근 0.5초 평균 속도(m/s). 표본이 모자라면 Infinity */
  value() {
    const s = this.samples;
    if (!this.ready()) return Infinity;
    const last = s[s.length - 1]!;
    let first = s[0]!;
    for (const x of s) {
      if (last.t - x.t <= 0.5) {
        first = x;
        break;
      }
    }
    const dt = last.t - first.t;
    return dt > 0 ? Math.hypot(last.x - first.x, last.z - first.z) / dt : 0;
  }
}

// ---------- 조준 ----------
/** 광선(원점 o, 단위 방향 d)과 구의 가장 가까운 교점 거리. 안 닿으면 null */
export function rayHit(o: P3, d: P3, c: P3, r: number): number | null {
  const ox = o.x - c.x;
  const oy = o.y - c.y;
  const oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - cc;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t = -b - s >= 0 ? -b - s : -b + s;
  return t >= 0 ? t : null;
}

export function aimRay<T extends { center: P3 }>(o: P3, d: P3, targets: T[], r = 0.25): T | null {
  let best: T | null = null;
  let bestT = Infinity;
  for (const x of targets) {
    const t = rayHit(o, d, x.center, r);
    if (t !== null && t < bestT) {
      bestT = t;
      best = x;
    }
  }
  return best;
}

/** 시선(forward)과 방향들의 각이 limit 이내인 것 중 가장 가까운 것(B·C) */
export function aimAngle<T extends { dir: Vector3 }>(forward: Vector3, targets: T[], limit = 8 * DEG): T | null {
  let best: T | null = null;
  let bestA = limit;
  for (const x of targets) {
    const a = forward.angleTo(x.dir);
    if (a <= bestA) {
      bestA = a;
      best = x;
    }
  }
  return best;
}

export const flatDistance = flat;

// ---------- 화면 밖 화살표 ----------
/**
 * 카메라 공간 방향(x 오른쪽, y 위, -z 앞)으로 화살표 각(라디안, 0 = 위, 시계 방향 +)을 구한다.
 * 옆이나 뒤에 있으면(수평 상대 방위 45° 넘음) 위아래와 상관없이 왼쪽·오른쪽을 가리킨다(정확히 뒤면 오른쪽).
 * 앞쪽에 있는데 화면 밖(위·아래)이면 x·y 방향을 가리킨다.
 */
export function arrowAngle(v: P3): number {
  const bearing = Math.atan2(v.x, -v.z);
  if (Math.abs(bearing) > Math.PI / 4) return v.x < 0 ? -Math.PI / 2 : Math.PI / 2;
  let { x, y } = v;
  if (Math.hypot(x, y) < 1e-6) x = 1;
  return Math.atan2(x, y);
}

/** 카메라 공간 방향이 화면 안인가(세로 시야각 fovY, 가로/세로 비 aspect, 가장자리 여유 margin 비율) */
export function onScreen(v: P3, fovY: number, aspect: number, margin = 0.9): boolean {
  if (v.z >= 0) return false;
  const ty = Math.tan(fovY / 2) * margin;
  const tx = ty * aspect;
  return Math.abs(v.x / -v.z) <= tx && Math.abs(v.y / -v.z) <= ty;
}

// ---------- 방향 센서 → 시선(10.5) ----------
const zee = new Vector3(0, 0, 1);
const q1 = new Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // X축 -90°: 기기 뒷면 카메라가 앞을 보게

/** alpha·beta·gamma(도), 화면각(도) → 카메라 회전 */
export function deviceQuaternion(alpha: number, beta: number, gamma: number, screenAngle: number, out = new Quaternion()): Quaternion {
  const euler = new Euler(beta * DEG, alpha * DEG, -gamma * DEG, 'YXZ');
  out.setFromEuler(euler);
  out.multiply(q1);
  out.multiply(new Quaternion().setFromAxisAngle(zee, -screenAngle * DEG));
  return out;
}

/** 회전 q의 시선 방위 */
export const yawOfQuaternion = (q: Quaternion) => yawOf(new Vector3(0, 0, -1).applyQuaternion(q));

/** 기준 방위를 0으로 돌린 회전(상대 방위) */
export function relativeTo(q: Quaternion, baseYaw: number, out = new Quaternion()): Quaternion {
  return out.setFromAxisAngle(new Vector3(0, 1, 0), baseYaw).multiply(q);
}

/** 화면각: screen.orientation.angle → window.orientation → 0 */
export function screenAngle(): number {
  const a = (globalThis.screen as Screen | undefined)?.orientation?.angle;
  if (typeof a === 'number') return a;
  const w = (globalThis as unknown as { orientation?: number }).orientation;
  return typeof w === 'number' ? (w + 360) % 360 : 0;
}
