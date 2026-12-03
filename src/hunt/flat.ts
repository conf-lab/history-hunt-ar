/**
 * B(카메라 + 방향 센서)·C(밀어서 둘러보기). WebGL 없이 DOM만 쓴다(설계 10.2, 10.5, 10.13).
 * 조각은 방향(단위 벡터)으로만 있고, 시선 회전으로 화면에 투영해 CSS로 놓는다.
 */
import { Quaternion, Vector3 } from 'three';
import { silhouetteUrl } from '../data';
import { el } from '../dom';
import { CAMERA_CONSTRAINTS, getCamera, media, MediaBusyError, stopStream } from '../media';
import type { Aim, Arrow, Host, Scene } from './game';
import { aimAngle, arrowAngle, deviceQuaternion, dirOfYaw, relativeTo, screenAngle, standPitch, standYaw, yawOf, yawOfQuaternion } from './logic';

const DEG = Math.PI / 180;
const FOV_SHORT = 60 * DEG;
const SENSOR_WAIT_MS = 1500;
const SENSOR_STALL_MS = 2000;
const DRAG_PX = 10;
/** 위아래로 볼 수 있는 한계(B→C로 바뀔 때 시선이 튀지 않게 넉넉히) */
const PITCH_LIMIT = 85 * DEG;
const UP = new Vector3(0, 1, 0);
const SIDE = new Vector3(1, 0, 0);

export interface FlatStart {
  /** 시작 클릭에서 이미 요청한 카메라(없으면 null) */
  camera: Promise<MediaStream> | null;
  /** 시작 클릭에서 이미 요청한 센서 권한(requestPermission이 없는 기기면 null) */
  permission: Promise<string> | null;
  /** 학생이 "카메라 없이 시작"을 골랐다 */
  noCamera: boolean;
}

interface Frag {
  id: string;
  dir: Vector3;
  el: HTMLElement;
}

/**
 * q에서 옆축으로 angle만큼 돌려도 되는가(위아래 한계 ±limit).
 * 시선의 높이 성분 y(t) = A·cos t + B·sin t (A: 지금 시선의 y, B: 지금 위쪽 축의 y)이므로
 * 양 끝과 구간 안의 극값을 정확히 계산한다(샘플 사이로 넘어가는 일이 없음).
 * 이미 한계 밖에서 시작하면(센서에서 넘겨받은 자세) 한계 쪽으로 돌아오는 움직임만 허용한다.
 */
export function withinPitch(q: Quaternion, angle: number, limit = PITCH_LIMIT): boolean {
  const A = new Vector3(0, 0, -1).applyQuaternion(q).y;
  const B = new Vector3(0, 1, 0).applyQuaternion(q).y;
  const y = (t: number) => A * Math.cos(t) + B * Math.sin(t);
  const lo = Math.min(0, angle);
  const hi = Math.max(0, angle);
  let peak = Math.max(Math.abs(y(0)), Math.abs(y(angle)));
  const t0 = Math.atan2(B, A); // y(t)의 극값 위치(+kπ)
  for (let k = -3; k <= 3; k++) {
    const t = t0 + k * Math.PI;
    if (t > lo && t < hi) peak = Math.max(peak, Math.abs(y(t)));
  }
  const max = Math.sin(limit);
  const start = Math.abs(y(0));
  if (start <= max) return peak <= max;
  // 한계 밖에서 시작: 끝이 더 안쪽이고, 도중에 더 바깥(극점 쪽)으로 가지 않을 때만
  return Math.abs(y(angle)) < start && peak <= start;
}

export class FlatScene implements Scene {
  private frags = new Map<string, Frag>();
  private mode: 'drag' | 'sensor' = 'drag';
  /** 지금 보이는 시선. 밀기 모드에서는 이 값에 회전을 더해 간다(센서→밀기 전환 때 그대로 이어짐). */
  private q = new Quaternion();
  private deviceQ = new Quaternion();
  private baseYaw = 0;
  private lastSensorAt = 0;
  /** 기한(권한 응답·리스너 등록 뒤 1.5초) 안에 유효한 센서 값이 왔다 */
  private sensorOk = false;
  /** 기한이 지났다(그 뒤 처음 오는 값으로는 조작 방식을 바꾸지 않음) */
  private sensorClosed = false;
  /** 센서가 끊겼다(이번 탐험에서는 다시 쓰지 않음) */
  private sensorFailed = false;
  private stopped = false;
  private raf = 0;
  private sensorTimer = 0;
  private sensorDeadline = Infinity;
  private stream: MediaStream | null = null;
  private videoPlaying = false;
  /** 이 화면에서 보낸 카메라 요청이 아직 답을 기다리는 중(한 번에 하나만) */
  private camPending = false;
  /** 학생이 "카메라 없이"를 골랐다 */
  private noCamera: boolean;
  /** 카메라·AR 잠금 때문에 영상 없이 시작했다(이때는 센서로 돌려 볼 수 있음, 설계 10.12) */
  private lockedNoVideo: boolean;
  private lastAim: Aim = { id: null };
  private abort = new AbortController();
  /** x·y: 누른 자리(끌기 판정), lx·ly: 마지막으로 반영한 자리(회전은 이벤트마다 조금씩 더함) */
  private drag: { x: number; y: number; lx: number; ly: number; id: string | null; moved: boolean; pointer: number } | null = null;

  constructor(
    private host: Host,
    start: FlatStart,
  ) {
    const ui = host.ui;
    this.noCamera = start.noCamera;
    this.lockedNoVideo = !start.camera && !start.noCamera;
    ui.bg.hidden = false;
    const sig = { signal: this.abort.signal };
    // 끌기와 톡 누르기
    ui.layer.addEventListener('pointerdown', (e) => this.down(e), sig);
    ui.layer.addEventListener('pointermove', (e) => this.move(e), sig);
    ui.layer.addEventListener('pointerup', (e) => this.up(e), sig);
    ui.layer.addEventListener('pointercancel', () => (this.drag = null), sig);
    ui.cameraButton.addEventListener('click', () => this.onCameraButton(), sig);
    ui.recenterButton.hidden = false;
    ui.recenterButton.addEventListener('click', () => {
      // B: 지금 보는 쪽을 정면으로 다시 잡는다. B·C 모두 조각을 지금 시선 주위에 다시 흩는다.
      if (this.mode === 'sensor') {
        this.baseYaw = yawOfQuaternion(this.deviceQ) - this.currentYaw();
      }
      host.respawn();
    }, sig);
    const offMedia = media.onChange(() => this.refreshButtons());
    this.abort.signal.addEventListener('abort', offMedia);
    host.say('화면을 손가락으로 밀어 주위를 둘러보세요. 조준점을 조각에 맞추고 "조각 열기"!');
    if (start.camera) this.takeCamera(start.camera);
    else if (this.lockedNoVideo) host.say('카메라 없이 시작했어요. "카메라 켜기"를 누르면 교실이 보여요.', 6);
    // "카메라 없이 시작"이면 센서도 쓰지 않는다(C: 밀어서 둘러보기, 설계 10.2).
    if (!this.noCamera) this.setupSensor(start.permission);
    this.refreshButtons();
    this.raf = requestAnimationFrame(this.frame);
  }

  // ---------- 카메라 ----------
  private refreshButtons() {
    if (this.stopped) return;
    const ui = this.host.ui;
    const b = ui.cameraButton;
    b.hidden = this.noCamera || !!this.stream;
    // 요청이 답을 기다리는 동안에는 같은 버튼이 "카메라 없이 계속"이 된다(요청은 한 번에 하나).
    b.textContent = this.camPending ? '카메라 없이 계속' : '📷 카메라 켜기';
    b.disabled = !this.camPending && !media.canUseCamera();
    ui.recenterButton.textContent = this.mode === 'sensor' ? '정면 다시 맞추기' : '조각 다시 놓기';
  }

  /** "카메라 켜기"/"카메라 없이 계속" 클릭 처리 안에서 부른다 */
  private onCameraButton() {
    if (this.stopped || this.stream || this.noCamera) return;
    if (this.camPending) {
      // 기다리지 않고 영상 없이 계속한다. 늦게 오는 스트림은 도착하면 바로 끈다.
      this.noCamera = true;
      this.lockedNoVideo = false;
      this.updateMode();
      this.refreshButtons();
      return;
    }
    if (!media.canUseCamera()) return this.host.say('잠시 뒤에 다시 눌러 주세요.', 3);
    this.lockedNoVideo = false;
    this.takeCamera(getCamera(CAMERA_CONSTRAINTS));
  }

  private takeCamera(p: Promise<MediaStream>) {
    this.camPending = true;
    this.refreshButtons();
    p.then(
      (s) => {
        this.camPending = false;
        // 끝났거나 "카메라 없이"를 고른 뒤 늦게 온 스트림은 바로 끈다.
        if (this.stopped || this.stream || this.noCamera) {
          stopStream(s);
          this.refreshButtons();
          return;
        }
        this.attach(s);
      },
      (e) => {
        this.camPending = false;
        if (this.stopped) return;
        this.refreshButtons();
        if (this.noCamera) return;
        const name = (e as DOMException)?.name;
        if (e instanceof MediaBusyError) this.host.say('카메라가 아직 정리되는 중이에요. 잠시 뒤 "카메라 켜기"를 눌러 주세요.', 6);
        else if (name === 'NotAllowedError' || name === 'SecurityError') this.host.say('카메라를 허용하면 교실이 보여요. 지금은 그림 배경에서 밀어서 찾아요.', 6);
        else this.host.say('카메라를 켜지 못했어요. 그림 배경에서 밀어서 찾아요.', 6);
      },
    );
  }

  private attach(s: MediaStream) {
    const video = this.host.ui.video;
    this.stream = s;
    for (const t of s.getVideoTracks()) t.addEventListener('ended', () => this.detach('카메라가 꺼졌어요. 화면을 밀어서 계속 찾아요.'), { signal: this.abort.signal });
    video.addEventListener(
      'playing',
      () => {
        if (this.stopped || this.stream !== s) return;
        this.videoPlaying = true;
        this.updateMode();
      },
      { signal: this.abort.signal, once: true },
    );
    video.srcObject = s;
    video.muted = true;
    video.setAttribute('playsinline', '');
    video.hidden = false;
    this.host.ui.bg.hidden = true;
    this.refreshButtons();
    video.play().catch(() => {
      if (!this.stopped && this.stream === s) this.detach('카메라 영상을 틀지 못했어요. 화면을 밀어서 계속 찾아요.');
    });
  }

  /** 영상 없는 C로: 트랙을 모두 멈추고 srcObject를 비운다(조각·문제는 그대로). */
  private detach(message?: string) {
    const video = this.host.ui.video;
    stopStream(this.stream);
    this.stream = null;
    this.videoPlaying = false;
    video.pause();
    video.srcObject = null;
    video.hidden = true;
    this.host.ui.bg.hidden = false;
    if (!this.stopped) {
      this.updateMode();
      this.refreshButtons();
      if (message) this.host.say(message, 6);
    }
  }

  // ---------- 방향 센서 ----------
  private setupSensor(permission: Promise<string> | null) {
    const listen = () => {
      if (this.stopped) return;
      // 기한은 권한 응답(또는 리스너 등록) 뒤부터 잰다. 기한 안에 값이 없으면 이번 탐험은 밀어서 찾기.
      this.sensorDeadline = performance.now() + SENSOR_WAIT_MS;
      window.addEventListener('deviceorientation', this.onOrientation, { signal: this.abort.signal });
      this.sensorTimer = window.setTimeout(() => {
        if (!this.sensorOk) this.sensorClosed = true;
      }, SENSOR_WAIT_MS);
    };
    if (permission) permission.then((r) => r === 'granted' && listen(), () => {});
    else if ('DeviceOrientationEvent' in window) listen();
  }

  private onOrientation = (e: DeviceOrientationEvent) => {
    if (this.stopped || this.sensorFailed) return;
    if (e.alpha === null || e.beta === null || e.gamma === null) return; // 0은 유효
    if (!this.sensorOk) {
      // 타이머 순서와 상관없이 실제 마감 시각으로 판단한다.
      if (this.sensorClosed || performance.now() > this.sensorDeadline) {
        this.sensorClosed = true;
        return;
      }
      this.sensorOk = true;
    }
    this.lastSensorAt = performance.now();
    deviceQuaternion(e.alpha, e.beta, e.gamma, screenAngle(), this.deviceQ);
    if (this.mode === 'drag') this.updateMode();
  };

  /**
   * B(센서로 돌려 보기)는 기한 안에 센서 값이 왔고, 카메라 영상이 재생 중이거나 잠금 때문에 영상 없이 시작했을 때만.
   * 아니면 C(밀기). 바꿀 때 지금 시선을 그대로 이어 간다.
   */
  private updateMode() {
    const want = this.sensorOk && !this.sensorFailed && !this.noCamera && (this.videoPlaying || this.lockedNoVideo);
    if (want && this.mode === 'drag') {
      this.mode = 'sensor';
      this.baseYaw = yawOfQuaternion(this.deviceQ) - this.currentYaw();
      this.host.say('태블릿을 들고 몸을 돌려 주위를 둘러보세요. 조준점을 조각에 맞추고 "조각 열기"!');
    } else if (!want && this.mode === 'sensor') {
      this.toDrag();
      this.host.say('화면을 손가락으로 밀어 주위를 둘러보세요.');
    }
    this.refreshButtons();
  }

  /** 마지막으로 보인 시선(기울기 포함)을 그대로 두고 밀기로 바꾼다. */
  private toDrag() {
    this.mode = 'drag';
    // 진행 중이던 손가락 움직임은 끝낸다(다음 누름부터 지금 시선에서 이어 밂).
    this.drag = null;
  }

  private currentYaw() {
    return yawOfQuaternion(this.q);
  }

  // ---------- 끌기·누르기 ----------
  private down(e: PointerEvent) {
    const frag = (e.target as Element).closest<HTMLElement>('.frag');
    this.drag = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, id: frag?.dataset.id ?? null, moved: false, pointer: e.pointerId };
    this.host.ui.layer.setPointerCapture?.(e.pointerId);
  }

  private move(e: PointerEvent) {
    const d = this.drag;
    if (!d || d.pointer !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_PX) d.moved = true;
    if (!d.moved || this.mode !== 'drag') return;
    // 지난 이벤트 뒤 움직인 만큼만, 지금 보이는 시선에 더한다.
    const dx = e.clientX - d.lx;
    const dy = e.clientY - d.ly;
    d.lx = e.clientX;
    d.ly = e.clientY;
    const perPx = FOV_SHORT / this.shortSide();
    // 좌우: 세계 위축으로(손가락을 왼쪽으로 밀면 오른쪽을 봄), 위아래: 시선의 옆축으로(아래로 밀면 위를 봄)
    const turn = new Quaternion().setFromAxisAngle(UP, dx * perPx).multiply(this.q);
    // 위아래 회전이 도중에라도 한계(±85°)를 지나면 이번 움직임의 위아래 성분 전체를 버린다
    // (회전 도중의 극값까지 정확히 계산, withinPitch). 직전 높이·기울기는 그대로.
    this.q.copy(withinPitch(turn, dy * perPx) ? turn.multiply(new Quaternion().setFromAxisAngle(SIDE, dy * perPx)) : turn);
  }

  private up(e: PointerEvent) {
    const d = this.drag;
    this.drag = null;
    if (!d || d.pointer !== e.pointerId) return;
    // 손가락이 10px 넘게 움직였으면 끌기다(열지 않음).
    if (!d.moved && d.id) this.host.openTap(d.id);
  }

  private shortSide() {
    const r = this.host.ui.root.getBoundingClientRect();
    return Math.max(1, Math.min(r.width, r.height));
  }

  // ---------- 그리기 ----------
  private frame = () => {
    if (this.stopped) return;
    this.raf = requestAnimationFrame(this.frame);
    const now = performance.now();
    if (this.mode === 'sensor' && now - this.lastSensorAt > SENSOR_STALL_MS) {
      // 센서가 끊김: 지금 시선에서 이어서 밀기(설계 10.5)
      this.sensorFailed = true;
      this.toDrag();
      this.refreshButtons();
      this.host.say('방향 센서가 멈췄어요. 화면을 손가락으로 밀어 둘러보세요.');
    }
    if (this.mode === 'sensor') relativeTo(this.deviceQ, this.baseYaw, this.q);

    const r = this.host.ui.root.getBoundingClientRect();
    const cx = r.width / 2;
    const cy = r.height / 2;
    const f = Math.min(r.width, r.height) / 2 / Math.tan(FOV_SHORT / 2);
    const inv = this.q.clone().invert();
    const forward = new Vector3(0, 0, -1).applyQuaternion(this.q);
    const list = [...this.frags.values()];
    const aimed = aimAngle(forward, list);
    let arrow: Arrow | null = null;
    let nearest = Infinity;
    for (const frag of list) {
      const v = frag.dir.clone().applyQuaternion(inv);
      let visible = false;
      if (v.z < 0) {
        const sx = cx + (f * v.x) / -v.z;
        const sy = cy - (f * v.y) / -v.z;
        visible = sx > -80 && sx < r.width + 80 && sy > -80 && sy < r.height + 80;
        if (visible) frag.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
        const inside = sx > 0 && sx < r.width && sy > 0 && sy < r.height;
        if (inside) nearest = -1;
      }
      frag.el.hidden = !visible;
      frag.el.classList.toggle('aimed', frag === aimed);
      if (nearest >= 0) {
        const angle = forward.angleTo(frag.dir);
        if (angle < nearest) {
          nearest = angle;
          arrow = { angle: arrowAngle(v) };
        }
      }
    }
    if (nearest < 0) arrow = null; // 화면 안에 조각이 하나라도 있으면 화살표를 숨긴다
    this.lastAim = { id: aimed?.id ?? null };
    this.host.frame(this.lastAim, arrow);
  };

  // ---------- Scene ----------
  spawn(id: string): boolean {
    if (this.stopped || this.frags.has(id)) return false;
    const view = this.currentYaw();
    const yaw = standYaw(0, view, [...this.frags.values()].map((x) => yawOf(x.dir)));
    if (yaw === null) return false;
    const dir = dirOfYaw(yaw, standPitch());
    const node = el('button', { type: 'button', class: 'frag', 'data-id': id, 'aria-label': '역사 조각', hidden: true }, el('img', { src: silhouetteUrl(id), alt: '', draggable: 'false' }));
    this.host.ui.layer.append(node);
    this.frags.set(id, { id, dir, el: node });
    return true;
  }

  remove(id: string) {
    this.frags.get(id)?.el.remove();
    this.frags.delete(id);
  }

  aim(): Aim {
    return this.lastAim;
  }

  showReward() {
    // B·C는 문제 패널의 그림으로 보여 준다.
  }

  clearReward() {}

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.sensorTimer);
    this.abort.abort();
    this.detach();
    for (const f of this.frags.values()) f.el.remove();
    this.frags.clear();
  }
}
