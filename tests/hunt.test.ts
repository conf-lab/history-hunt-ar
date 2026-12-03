import { describe, expect, it } from 'vitest';
import { Euler, Quaternion, Vector3 } from 'three';
import { withinPitch } from '../src/hunt/flat';
import {
  Speed,
  Tracking,
  addCandidate,
  aimAngle,
  aimRay,
  allCollected,
  arrowAngle,
  deviceQuaternion,
  dirOfYaw,
  nextTargets,
  onScreen,
  rayHit,
  relativeTo,
  standYaw,
  walkSpot,
  wrap,
  yawOf,
  yawOfQuaternion,
  type P3,
} from '../src/hunt/logic';

const seq = (...v: number[]) => {
  let i = 0;
  return () => v[i++ % v.length]!;
};
const DEG = Math.PI / 180;
const close = (a: Vector3, b: [number, number, number], eps = 1e-6) => {
  expect(a.x).toBeCloseTo(b[0], 5);
  expect(a.y).toBeCloseTo(b[1], 5);
  expect(a.z).toBeCloseTo(b[2], 5);
  void eps;
};

describe('등장 대상', () => {
  const pool = ['3-01', '3-02', '3-03', '3-04', '3-05'];
  it('미기록만, 중복 없이, 최대 개수까지', () => {
    const got = nextTargets(pool, ['3-01'], (id) => id === '3-02', false, 3, seq(0.1, 0.5, 0.9));
    expect(got).toHaveLength(2);
    expect(new Set(got).size).toBe(2);
    expect(got).not.toContain('3-01');
    expect(got).not.toContain('3-02');
  });
  it('이미 가득이면 없음, 남은 것이 적으면 있는 만큼', () => {
    expect(nextTargets(pool, ['3-01', '3-02', '3-03'], () => false, false, 3)).toEqual([]);
    expect(nextTargets(pool, [], (id) => id !== '3-05', false, 3)).toEqual(['3-05']);
  });
  it('복습이면 기록한 것도', () => {
    expect(nextTargets(pool, [], () => true, true, 3)).toHaveLength(3);
    expect(allCollected(pool, () => true)).toBe(true);
    expect(allCollected([], () => true)).toBe(false);
  });
});

describe('제자리 배치', () => {
  it('세 구역에 하나씩, 보는 방향 ±40°는 피함', () => {
    const occupied: number[] = [];
    for (let i = 0; i < 3; i++) {
      const y = standYaw(0, 0, occupied, seq(0.3, 0.7))!;
      expect(y).not.toBeNull();
      expect(Math.abs(wrap(y - 0))).toBeGreaterThan(40 * DEG);
      occupied.push(y);
    }
    const sectors = new Set(occupied.map((y) => Math.floor(((wrap(y) + 2 * Math.PI) % (2 * Math.PI)) / ((2 * Math.PI) / 3))));
    expect(sectors.size).toBe(3);
    expect(standYaw(0, 0, occupied)).toBeNull();
  });
});

describe('걷기 배치', () => {
  const origin = { x: 0, y: 1.4, z: 0 };
  const grid: P3[] = [];
  for (let x = -4; x <= 4; x += 0.5) for (let z = -4; z <= 4; z += 0.5) grid.push({ x, y: 0, z });
  it('반드시 조건: 원점 0.8~3m, 서로 1.2m', () => {
    const placed: P3[] = [{ x: 1.5, y: 0, z: 0 }];
    for (let i = 0; i < 30; i++) {
      const p = walkSpot({ candidates: grid, origin, player: origin, view: { x: 0, z: -1 }, placed }, Math.random)!;
      const d = Math.hypot(p.x, p.z);
      expect(d).toBeGreaterThanOrEqual(0.8);
      expect(d).toBeLessThanOrEqual(3);
      expect(Math.hypot(p.x - 1.5, p.z)).toBeGreaterThanOrEqual(1.2);
    }
  });
  it('가능하면 학생에게서 1m 밖·화면 밖', () => {
    for (let i = 0; i < 30; i++) {
      const p = walkSpot({ candidates: grid, origin, player: origin, view: { x: 0, z: -1 }, placed: [] })!;
      expect(Math.hypot(p.x, p.z)).toBeGreaterThanOrEqual(1);
      expect(Math.abs(wrap(yawOf({ x: p.x, z: p.z }) - 0))).toBeGreaterThan(60 * DEG);
    }
  });
  it('완화 가능한 조건은 아래부터 푼다(화면 안이라도 고름)', () => {
    const ahead = [{ x: 0, y: 0, z: -2 }];
    expect(walkSpot({ candidates: ahead, origin, player: origin, view: { x: 0, z: -1 }, placed: [] })).toEqual(ahead[0]);
  });
  it('후보가 없으면 null(억지로 채우지 않음)', () => {
    expect(walkSpot({ candidates: [{ x: 0, y: 0, z: -5 }], origin, player: origin, view: { x: 0, z: -1 }, placed: [] })).toBeNull();
  });
  it('후보 모으기: 위를 향한 면만, 가까운 점은 합침', () => {
    const list: P3[] = [];
    expect(addCandidate(list, { x: 0, y: 0, z: 0 }, 0.5)).toBe(false);
    expect(addCandidate(list, { x: 0, y: 0, z: 0 }, 0.99)).toBe(true);
    expect(addCandidate(list, { x: 0.1, y: 0, z: 0 }, 0.99)).toBe(false);
    expect(addCandidate(list, { x: 0.1, y: 0.7, z: 0 }, 0.99)).toBe(true);
  });
});

describe('추적 상태와 재배치', () => {
  it('reset과 2초 상실이 겹쳐도 복구 첫 프레임에 한 번만', () => {
    const t = new Tracking();
    expect(t.frame(true, 0.1, true)).toEqual({ judge: true, respawn: false, walkOff: false });
    let walkOffs = 0;
    for (let i = 0; i < 30; i++) {
      const s = t.frame(i % 2 === 0, i % 2 === 0 ? 0 : 0.2, true); // 짧게 돌아오는 경우는 이어서 세지 않음
      void s;
    }
    // 판정 불가가 2초 넘게 이어짐(자세 없음·추정 위치가 번갈아도 호출자는 valid=false로 넘긴다)
    for (let i = 0; i < 25; i++) {
      const s = t.frame(false, 0.1, true);
      expect(s.judge).toBe(false);
      expect(s.respawn).toBe(false);
      if (s.walkOff) walkOffs += 1;
    }
    t.reset();
    expect(walkOffs).toBe(1);
    expect(t.walkOff).toBe(true);
    expect(t.frame(true, 0.1, true).respawn).toBe(true);
    expect(t.frame(true, 0.1, true).respawn).toBe(false);
  });
  it('reset만 와도 다음 유효 프레임에 한 번', () => {
    const t = new Tracking();
    t.reset();
    t.reset();
    expect(t.frame(true, 0.016, false).respawn).toBe(true);
    expect(t.frame(true, 0.016, false).respawn).toBe(false);
  });
  it('제자리 모드에서는 걷기 해제 신호 없음', () => {
    const t = new Tracking();
    for (let i = 0; i < 30; i++) expect(t.frame(false, 0.1, false).walkOff).toBe(false);
  });
});

describe('이동 속도', () => {
  it('0.5초 쌓이기 전에는 준비 안 됨, 비우면 다시', () => {
    const s = new Speed();
    s.push(0, { x: 0, z: 0 });
    s.push(0.3, { x: 0.1, z: 0 });
    expect(s.ready()).toBe(false);
    expect(s.value()).toBe(Infinity);
    s.push(0.6, { x: 0.3, z: 0 });
    expect(s.ready()).toBe(true);
    expect(s.value()).toBeCloseTo(0.2 / 0.3, 5);
    s.clear();
    expect(s.ready()).toBe(false);
  });
});

describe('조준', () => {
  it('광선-구', () => {
    const o = { x: 0, y: 0, z: 0 };
    const d = { x: 0, y: 0, z: -1 };
    expect(rayHit(o, d, { x: 0, y: 0, z: -2 }, 0.25)).toBeCloseTo(1.75);
    expect(rayHit(o, d, { x: 0.3, y: 0, z: -2 }, 0.25)).toBeNull();
    expect(rayHit(o, d, { x: 0, y: 0, z: 2 }, 0.25)).toBeNull();
    const near = { center: { x: 0, y: 0, z: -1 } };
    const far = { center: { x: 0.1, y: 0, z: -3 } };
    expect(aimRay(o, d, [far, near])).toBe(near);
  });
  it('각도 조준(8° 이내 가장 가까운 것)', () => {
    const f = new Vector3(0, 0, -1);
    const a = { dir: dirOfYaw(5 * DEG) };
    const b = { dir: dirOfYaw(2 * DEG) };
    const c = { dir: dirOfYaw(20 * DEG) };
    expect(aimAngle(f, [a, b, c])).toBe(b);
    expect(aimAngle(f, [c])).toBeNull();
  });
});

describe('화살표', () => {
  it('오른쪽·왼쪽·뒤쪽', () => {
    expect(arrowAngle({ x: 1, y: 0, z: -1 })).toBeCloseTo(Math.PI / 2);
    expect(arrowAngle({ x: -1, y: 0, z: 1 })).toBeCloseTo(-Math.PI / 2); // 왼쪽 뒤 → 왼쪽
    expect(arrowAngle({ x: 0, y: 0, z: 1 })).toBeCloseTo(Math.PI / 2); // 정확히 뒤 → 오른쪽
    expect(arrowAngle({ x: -0.01, y: -0.5, z: 1 })).toBeCloseTo(-Math.PI / 2); // 거의 뒤·아래 → 왼쪽(아래가 아님)
    expect(arrowAngle({ x: 0, y: -1, z: -1 })).toBeCloseTo(Math.PI); // 앞쪽 아래 → 아래
    expect(onScreen({ x: 0, y: 0, z: -1 }, 60 * DEG, 1)).toBe(true);
    expect(onScreen({ x: 0, y: 0, z: 1 }, 60 * DEG, 1)).toBe(false);
    expect(onScreen({ x: 2, y: 0, z: -1 }, 60 * DEG, 1)).toBe(false);
  });
});

describe('방향 센서 → 시선', () => {
  const view = (q: Quaternion) => [new Vector3(0, 0, -1).applyQuaternion(q), new Vector3(0, 1, 0).applyQuaternion(q)] as const;
  // 북쪽을 보고 기기를 세워 든 자세(화면각마다 실제 센서 값)
  const upright: [number, number, number, number][] = [
    [0, 90, 0, 0], // 세로
    [90, 0, -90, 90], // 가로(왼쪽으로 돌림)
    [270, 0, 90, 270], // 가로(오른쪽으로 돌림)
    [180, -90, 0, 180], // 거꾸로 세로
  ];
  for (const [a, b, g, s] of upright) {
    it(`화면각 ${s}°: 앞은 수평, 위는 위`, () => {
      const [f, u] = view(deviceQuaternion(a, b, g, s));
      close(f, [0, 0, -1]);
      close(u, [0, 1, 0]);
    });
  }
  it('기기를 눕히면 아래를 본다', () => {
    const [f] = view(deviceQuaternion(0, 0, 0, 0));
    close(f, [0, -1, 0]);
  });
  it('상대 방위: 처음 방향을 0으로', () => {
    const q = deviceQuaternion(70, 90, 0, 0);
    const base = yawOfQuaternion(q);
    expect(Math.abs(base)).toBeGreaterThan(0.5);
    expect(yawOfQuaternion(relativeTo(q, base))).toBeCloseTo(0, 5);
  });
});

describe('밀기 위아래 한계', () => {
  const DEG2 = Math.PI / 180;
  const at = (pitchDeg: number, rollDeg = 0) => new Quaternion().setFromEuler(new Euler(pitchDeg * DEG2, 0, rollDeg * DEG2, 'YXZ'));
  it('80°에서 한 번에 20°를 더하면(끝 자세는 다시 80°) 막는다', () => {
    expect(withinPitch(at(80), 20 * DEG2)).toBe(false);
    expect(withinPitch(at(80, 15), 20 * DEG2)).toBe(false);
  });
  it('샘플 사이로 넘는 경우(롤 4.99°, 89°에서 +2°)도 막는다', () => {
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 4.99 * DEG2).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 89 * DEG2));
    expect(withinPitch(q, 2 * DEG2)).toBe(false);
  });
  it('한계 밖(89°)에서 시작하면 돌아오는 쪽만 허용', () => {
    expect(withinPitch(at(89), -1 * DEG2)).toBe(true);
    expect(withinPitch(at(89), 1 * DEG2)).toBe(false);
    expect(withinPitch(at(-89), 1 * DEG2)).toBe(true);
  });
  it('한계 안의 움직임과 되돌아오는 움직임은 허용', () => {
    expect(withinPitch(at(80), 4 * DEG2)).toBe(true);
    expect(withinPitch(at(84), -30 * DEG2)).toBe(true);
    expect(withinPitch(at(-10), 60 * DEG2)).toBe(true);
    expect(withinPitch(at(-80), -10 * DEG2)).toBe(false);
  });
});
