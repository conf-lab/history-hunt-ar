/**
 * A: WebXR 탐험. 카메라에 비친 교실에 조각을 띄우고, 화면 가운데 조준점 + "조각 열기" 버튼으로 연다.
 * XR select는 쓰지 않는다(오버레이 전체에서 beforexrselect를 막음, 설계 10.3).
 * 좌표: 얻은 기준 공간 하나(local-floor, 안 되면 local)로 렌더·hit-test·광선·거리를 모두 계산(설계 10.4).
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelUrl, silhouetteUrl } from '../data';
import { endWithin } from '../media';
import type { Aim, Arrow, Host, Scene } from './game';
import { Speed, Tracking, addCandidate, aimRay, arrowAngle, dirOfYaw, flatDistance, standHeight, standYaw, walkSpot, yawOf, STAND_DISTANCE, type P3 } from './logic';

const SCAN_SECONDS = 8;
const SCAN_ENOUGH = 6;
const REACH = 1.5;
const MAX_SPEED = 0.4;
const FRAG_SIZE = 0.36;

interface Frag {
  id: string;
  base: THREE.Vector3;
  center: THREE.Vector3;
  group: THREE.Group;
  ring: THREE.Mesh;
  phase: number;
}

function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    mesh.geometry?.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
      m.dispose();
    }
  });
}

function cancel(source: { cancel(): void } | null) {
  try {
    source?.cancel();
  } catch {
    // 이미 정리됨
  }
}

/** 금색 빛 원 + 실루엣을 그린 조각 그림 */
function fragmentTexture(id: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const draw = (img?: HTMLImageElement) => {
    g.clearRect(0, 0, 256, 256);
    const grad = g.createRadialGradient(128, 128, 20, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,244,200,0.95)');
    grad.addColorStop(0.65, 'rgba(255,205,80,0.85)');
    grad.addColorStop(1, 'rgba(255,190,40,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(128, 128, 128, 0, Math.PI * 2);
    g.fill();
    if (img) g.drawImage(img, 48, 48, 160, 160);
    else {
      g.fillStyle = '#24304f';
      g.font = 'bold 120px sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('?', 128, 136);
    }
  };
  draw();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const img = new Image();
  img.onload = () => {
    draw(img);
    tex.needsUpdate = true;
  };
  img.src = silhouetteUrl(id);
  return tex;
}

export class XRScene implements Scene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(60, 1, 0.03, 50);
  private frags = new Map<string, Frag>();
  private removed = new Map<string, THREE.Vector3>();
  private hitSources: XRHitTestSource[] = [];
  private tracking = new Tracking();
  private speed = new Speed();
  private candidates: P3[] = [];
  private camPos = new THREE.Vector3();
  private camQuat = new THREE.Quaternion();
  private forward = new THREE.Vector3(0, 0, -1);
  private origin: THREE.Vector3 | null = null;
  private anchorYaw = 0;
  private judging = false;
  private scanTime = 0;
  private last = 0;
  private lastAim: Aim = { id: null, block: '잠깐 멈춰서 둘러보세요' };
  private stopped = false;
  private finished = false;
  private abort = new AbortController();
  private reward: THREE.Object3D | null = null;
  private rewardToken = 0;
  private lowestFloor = Infinity;
  private floorKnown = false;
  private scanSaid = false;
  private respawning = false;
  /** reset 이벤트가 왔고 아직 재배치하지 않음: 조각 열기 금지 */
  private resetPending = false;
  /** 정답 모델이 보이거나 불러오는 중 */
  private rewardActive = false;
  private rewardAt = new THREE.Vector3();

  constructor(
    private session: XRSession,
    private host: Host,
    private walk: boolean,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(1);
    this.renderer.xr.enabled = true;
    this.renderer.xr.setFramebufferScaleFactor(1);
    const sun = new THREE.DirectionalLight('#fff3dc', 1.6);
    sun.position.set(-3, 6, 2);
    this.scene.add(new THREE.HemisphereLight('#e9f3ff', '#8d8a6a', 1.4), sun);
    this.renderer.domElement.addEventListener('webglcontextlost', () => this.host.fail('gl'), { signal: this.abort.signal });
    session.addEventListener('end', () => this.onEnd(), { once: true });
    session.addEventListener('visibilitychange', () => session.visibilityState === 'hidden' && !this.stopped && this.host.fail('hidden'), { signal: this.abort.signal });
    host.ui.bg.hidden = true;
    host.ui.video.hidden = true;
    host.say(walk ? '주위를 천천히 둘러보세요. 바닥과 책상을 찾는 중이에요.' : '주위를 천천히 둘러보세요.');
    this.start().catch((e) => {
      console.warn(e);
      if (!this.stopped) this.host.fail('gl');
    });
  }

  private async start() {
    let type: XRReferenceSpaceType = 'local';
    try {
      await this.session.requestReferenceSpace('local-floor');
      type = 'local-floor';
    } catch {
      // local-floor를 못 얻으면 local 하나로 통일한다.
    }
    if (this.stopped) return;
    this.floorKnown = type === 'local-floor';
    this.renderer.xr.setReferenceSpaceType(type);
    this.renderer.setAnimationLoop(this.frame);
    await this.renderer.xr.setSession(this.session);
    if (this.stopped) return;
    this.renderer.xr.getReferenceSpace()?.addEventListener(
      'reset',
      () => {
        // 다음 유효 프레임에서 재배치할 때까지 예전 조준으로 열지 못하게 한다.
        this.tracking.reset();
        this.speed.clear();
        this.resetPending = true;
        this.lastAim = { id: null, block: '잠깐 멈춰서 둘러보세요' };
      },
      { signal: this.abort.signal },
    );
    // 면 찾기(걷기 배치 후보, 바닥 높이). 안 되는 기기에서도 제자리 배치로 계속한다.
    try {
      const viewer = await this.session.requestReferenceSpace('viewer');
      const down = (deg: number) => new XRRay(new DOMPointReadOnly(0, 0, 0, 1), { x: 0, y: -Math.tan((deg * Math.PI) / 180), z: -1, w: 0 });
      for (const offsetRay of [undefined, down(25)]) {
        const source = await this.session.requestHitTestSource?.({ space: viewer, offsetRay });
        if (!source) continue;
        if (this.stopped) cancel(source);
        else this.hitSources.push(source);
      }
    } catch (e) {
      console.warn('면 찾기 기능을 쓸 수 없습니다.', e);
    }
  }

  private frame = (time: number, frame?: XRFrame) => {
    if (!frame || this.stopped) return;
    const rawDt = this.last ? Math.max(0, (time - this.last) / 1000) : 0;
    const dt = Math.min(0.5, rawDt);
    this.last = time;
    const space = this.renderer.xr.getReferenceSpace();
    const pose = space ? frame.getViewerPose(space) : undefined;
    const valid = !!pose && !pose.emulatedPosition;
    if (pose) {
      const p = pose.transform.position;
      const o = pose.transform.orientation;
      this.camPos.set(p.x, p.y, p.z);
      this.camQuat.set(o.x, o.y, o.z, o.w);
      this.forward.set(0, 0, -1).applyQuaternion(this.camQuat);
    }
    const step = this.tracking.frame(valid, rawDt, this.walk);
    if (step.walkOff) this.walkOff();
    this.judging = step.judge;
    let arrow: Arrow | null = null;
    if (!step.judge) {
      this.speed.clear();
      this.lastAim = { id: null, block: '잠깐 멈춰서 둘러보세요' };
    } else {
      if (!this.origin) {
        this.origin = this.camPos.clone();
        this.anchorYaw = yawOf(this.forward);
      }
      if (step.respawn) {
        this.speed.clear();
        this.resetPending = false;
        // 예전 기준 공간에서 모은 것은 모두 버리고 지금 자리를 새 원점으로(정답 모델은 학생 앞에)
        this.candidates = [];
        this.lowestFloor = Infinity;
        this.origin = this.camPos.clone();
        this.anchorYaw = yawOf(this.forward);
        this.scanTime = 0;
        // 걷기 중 위치를 잃었다가 돌아오면 안전하게 제자리로 바꾼다(면 후보를 다시 모을 때까지 둘 곳이 없으므로).
        this.walkOff();
        // 보이거나 불러오는 중인 정답 모델도 새 기준의 학생 앞으로
        if (this.rewardActive) {
          this.rewardAt.copy(this.front());
          this.reward?.position.copy(this.rewardAt);
        }
        this.respawning = true;
        try {
          this.host.respawn();
        } finally {
          this.respawning = false;
          this.removed.clear();
        }
      }
      this.speed.push(time / 1000, this.camPos);
      this.scanTime += dt;
      if (space) this.collect(frame, space);
      arrow = this.updateFrags(time / 1000);
      this.lastAim = this.computeAim();
    }
    if (!step.judge) this.bob(time / 1000);
    if (this.reward) this.reward.rotation.y += dt * 0.5;
    this.host.frame(this.lastAim, arrow);
    this.renderer.render(this.scene, this.camera);
  };

  private walkOff() {
    if (!this.walk) return;
    this.walk = false;
    this.host.walkOff();
  }

  private collect(frame: XRFrame, space: XRReferenceSpace) {
    for (const source of this.hitSources) {
      for (const hit of frame.getHitTestResults(source)) {
        const t = hit.getPose(space)?.transform;
        if (!t) continue;
        const up = t.matrix[5] ?? 0; // 자세 +Y 축의 y성분(같은 기준 공간)
        const p = { x: t.position.x, y: t.position.y, z: t.position.z };
        if (up >= 0.85 && p.y < this.camPos.y - 0.3) this.lowestFloor = Math.min(this.lowestFloor, p.y);
        if (this.walk) addCandidate(this.candidates, p, up);
      }
    }
  }

  private floorY() {
    if (this.floorKnown) return 0;
    if (Number.isFinite(this.lowestFloor)) return this.lowestFloor;
    return (this.origin?.y ?? this.camPos.y) - 1.2;
  }

  private bob(t: number) {
    for (const f of this.frags.values()) {
      f.center.copy(f.base).setY(f.base.y + Math.sin(t * 2 + f.phase) * 0.04);
      f.group.position.copy(f.center);
    }
  }

  /** 조각 움직임·바라보기, 화면 밖 화살표 */
  private updateFrags(t: number): Arrow | null {
    this.bob(t);
    const xrCam = this.renderer.xr.getCamera();
    const eye = xrCam.cameras[0] ?? xrCam;
    let best: Arrow | null = null;
    let bestD = Infinity;
    let anyOnScreen = false;
    const inv = this.camQuat.clone().invert();
    for (const f of this.frags.values()) {
      f.group.lookAt(this.camPos);
      const ndc = f.center.clone().project(eye);
      const v = f.center.clone().sub(this.camPos).applyQuaternion(inv);
      const visible = v.z < 0 && Math.abs(ndc.x) <= 0.9 && Math.abs(ndc.y) <= 0.9;
      if (visible) anyOnScreen = true;
      const d = flatDistance(f.center, this.camPos);
      if (!visible && d < bestD) {
        bestD = d;
        best = { angle: arrowAngle(v), distance: d };
      }
    }
    return anyOnScreen ? null : best;
  }

  private computeAim(): Aim {
    const hit = aimRay(this.camPos, this.forward, [...this.frags.values()]);
    for (const f of this.frags.values()) ((f.ring.material as THREE.MeshBasicMaterial).color as THREE.Color).set(f === hit ? '#ffffff' : '#ffc94a');
    if (!hit) return { id: null };
    if (this.walk) {
      if (!this.speed.ready()) return { id: hit.id, block: '잠깐 멈춰서 둘러보세요' };
      if (this.speed.value() > MAX_SPEED) return { id: hit.id, block: '멈춘 뒤 열어요' };
      const d = flatDistance(hit.center, this.camPos);
      if (d > REACH) return { id: hit.id, block: `조금 더 가까이 (${d.toFixed(1)}m)` };
    }
    return { id: hit.id };
  }

  // ---------- Scene ----------
  spawn(id: string): boolean {
    if (this.stopped || this.frags.has(id) || !this.judging || !this.origin) return false;
    let base: THREE.Vector3 | null = null;
    if (this.walk) {
      if (this.scanTime < SCAN_SECONDS && this.candidates.length < SCAN_ENOUGH) return false;
      const spot = walkSpot({ candidates: this.candidates, origin: this.origin, player: this.camPos, view: this.forward, placed: [...this.frags.values()].map((f) => f.base) });
      if (spot) base = new THREE.Vector3(spot.x, spot.y + 0.25, spot.z);
      // 탐색이 끝났는데 둘 곳이 하나도 없고 떠 있는 조각도 없으면 제자리로(설계 10.4). 조각이 이미 있으면 억지로 채우지 않는다.
      else if (!this.frags.size && this.scanTime >= SCAN_SECONDS) this.walkOff();
      else return false;
    }
    if (!base) {
      const occupied = [...this.frags.values()].map((f) => yawOf({ x: f.base.x - this.camPos.x, z: f.base.z - this.camPos.z }));
      const yaw = standYaw(this.anchorYaw, yawOf(this.forward), occupied);
      if (yaw === null) return false;
      base = this.camPos.clone().addScaledVector(dirOfYaw(yaw), STAND_DISTANCE);
      base.y = Math.max(this.floorY() + 0.5, standHeight(this.camPos.y));
    }
    if (!this.scanSaid) {
      this.scanSaid = true;
      this.host.say('조각을 찾아 가운데 조준점을 맞추고 "조각 열기"를 눌러요.');
    }
    const group = new THREE.Group();
    const card = new THREE.Mesh(new THREE.PlaneGeometry(FRAG_SIZE, FRAG_SIZE), new THREE.MeshBasicMaterial({ map: fragmentTexture(id), transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    const ring = new THREE.Mesh(new THREE.TorusGeometry(FRAG_SIZE * 0.55, 0.008, 6, 48), new THREE.MeshBasicMaterial({ color: '#ffc94a' }));
    group.add(card, ring);
    group.position.copy(base);
    this.scene.add(group);
    this.frags.set(id, { id, base, center: base.clone(), group, ring, phase: Math.random() * Math.PI * 2 });
    return true;
  }

  remove(id: string) {
    const f = this.frags.get(id);
    if (!f) return;
    if (!this.respawning) this.removed.set(id, f.base.clone());
    this.scene.remove(f.group);
    disposeTree(f.group);
    this.frags.delete(id);
  }

  aim(): Aim {
    if (this.resetPending || !this.judging) return { id: null, block: '잠깐 멈춰서 둘러보세요' };
    return this.lastAim;
  }

  showReward(id: string) {
    this.clearReward();
    const token = ++this.rewardToken;
    // 조각 자리가 아직 유효하면 그 자리에, 아니면 학생 앞 0.8m에
    const at = this.removed.get(id);
    this.rewardAt.copy(at ? at.clone().setY(at.y - 0.15) : this.front());
    this.rewardActive = true;
    new GLTFLoader().loadAsync(modelUrl(id)).then(
      (gltf) => {
        if (this.stopped || token !== this.rewardToken) return disposeTree(gltf.scene);
        // 불러오는 사이 위치를 다시 잡았을 수 있으므로 지금의 rewardAt을 쓴다.
        gltf.scene.position.copy(this.rewardAt);
        this.scene.add(gltf.scene);
        this.reward = gltf.scene;
      },
      (e) => console.warn('모델을 불러오지 못함', e), // 설명·버튼은 그대로(설계 10.3-8)
    );
  }

  /** 학생 앞 0.8m, 눈높이보다 조금 아래 */
  private front() {
    const dir = new THREE.Vector3(this.forward.x, 0, this.forward.z);
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
    return this.camPos.clone().addScaledVector(dir.normalize(), 0.8).setY(this.camPos.y - 0.55);
  }

  clearReward() {
    this.rewardActive = false;
    this.rewardToken += 1;
    if (this.reward) {
      this.scene.remove(this.reward);
      disposeTree(this.reward);
      this.reward = null;
    }
  }

  private onEnd() {
    // 브라우저가 세션을 끝냄(뒤로 가기, 화면 잠금 등) → 탐험 끝
    if (!this.stopped) this.host.fail('xr-end');
    this.finish();
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    void endWithin(this.session).finally(() => this.finish());
  }

  private finish() {
    if (this.finished) return;
    this.finished = true;
    this.stopped = true;
    this.abort.abort();
    this.renderer.setAnimationLoop(null);
    for (const s of this.hitSources) cancel(s);
    this.clearReward();
    for (const f of this.frags.values()) disposeTree(f.group);
    this.frags.clear();
    this.renderer.dispose();
  }
}
