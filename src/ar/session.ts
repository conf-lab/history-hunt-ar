/**
 * WebXR AR: 책상 위에 모델을 놓고 본다.
 * desk-dino-ar의 src/ar/session.ts(Galaxy Tab S6 Lite 실기기 검증)를 바탕으로
 * 공룡 시대·동작·소리를 빼고 놓기, 바로 앞에 놓기, 크기, 다시 놓기, 다 봤어요만 남겼다.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** 모델 파일은 가장 긴 가로 변이 30cm로 만들어져 있다. */
const MODEL_SIZE = 0.3;
export const SIZES = [
  { label: '30cm', length: 0.3 },
  { label: '60cm', length: 0.6 },
  { label: '15cm', length: 0.15 },
];

export async function webxrSupported(): Promise<boolean> {
  try {
    return (await navigator.xr?.isSessionSupported('immersive-ar')) ?? false;
  } catch {
    return false;
  }
}

export interface ARTarget {
  name: string;
  modelUrl: string;
  replica: boolean;
}

let active = false;

/** session.end()가 끝나지 않아도 ms 뒤에는 넘어간다(AR 버튼이 잠긴 채 남지 않게). */
function endWithin(session: XRSession, ms = 3000): Promise<void> {
  return Promise.race([session.end().catch(() => {}), new Promise<void>((r) => setTimeout(r, ms))]);
}

/**
 * 버튼을 누른 처리 안에서 바로 불러야 한다(브라우저가 사용자 동작을 요구).
 * 사용자가 끝내면 정상 종료하고, 세션을 시작하지 못하면 원래 오류를 던진다.
 */
export async function runAR(target: ARTarget, signal?: AbortSignal): Promise<void> {
  if (active) return;
  active = true;
  try {
    const ui = $('ar-ui');
    const session = await navigator.xr!.requestSession('immersive-ar', {
      requiredFeatures: ['dom-overlay'],
      optionalFeatures: ['hit-test', 'local-floor'],
      domOverlay: { root: ui },
    });
    // 권한을 기다리는 사이에 화면을 떠났으면 늦게 열린 세션을 바로 닫는다.
    if (signal?.aborted) {
      await endWithin(session);
      return;
    }
    let run: Run;
    try {
      run = new Run(target, session, ui);
    } catch (e) {
      ui.hidden = true;
      await endWithin(session);
      throw e;
    }
    signal?.addEventListener('abort', () => run.stop(), { once: true });
    await run.done;
  } finally {
    active = false;
  }
}

function cancel(source: { cancel(): void }) {
  try {
    source.cancel();
  } catch {
    // 이미 정리된 소스
  }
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

class Run {
  readonly done: Promise<void>;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private holder = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private environment: THREE.WebGLRenderTarget;
  private camera = new THREE.PerspectiveCamera(60, 1, 0.03, 50);
  private reticle: THREE.Mesh;
  private hitSources: XRHitTestSource[] = [];
  private tapSource: XRTransientInputHitTestSource | null = null;
  private forward = new THREE.Vector3(0, 0, -1);
  private cameraPos = new THREE.Vector3();
  private tapPoint = new THREE.Vector3();
  private tapAt = -Infinity;
  private searching = 0;
  private abort = new AbortController();
  private last = 0;
  private ending = false;
  private ended = false;
  private hasPose = false;
  private placed = false;
  private sizeIndex = 0;
  private messageTimer = 0;
  private modelReady = false;
  private modelFailed = false;
  private failure: unknown = null;
  private settled = false;
  private endTimer = 0;
  private settle: () => void = () => {};

  constructor(
    private target: ARTarget,
    private session: XRSession,
    private ui: HTMLElement,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(1);
    this.renderer.xr.enabled = true;
    this.renderer.xr.setFramebufferScaleFactor(1);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = pmrem.fromScene(room, 0.04);
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.6;
    const sun = new THREE.DirectionalLight('#fff3dc', 1.6);
    sun.position.set(-3, 6, 2);
    this.scene.add(new THREE.HemisphereLight('#e9f3ff', '#8d8a6a', 1.0), sun, this.holder);
    this.holder.visible = false;

    this.reticle = new THREE.Mesh(
      new THREE.RingGeometry(0.06, 0.08, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffd24a', depthTest: false, side: THREE.DoubleSide }),
    );
    this.reticle.renderOrder = 10;
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), this.reticle.material);
    dot.renderOrder = 10;
    this.reticle.add(dot);
    this.reticle.visible = false;
    this.scene.add(this.reticle);

    this.done = new Promise((resolve, reject) => {
      this.settle = () => {
        if (this.settled) return;
        this.settled = true;
        clearTimeout(this.endTimer);
        try {
          this.finish();
        } catch (e) {
          console.warn(e); // 정리하다 난 오류 때문에 다시 못 여는 일이 없게
        }
        if (this.failure) reject(this.failure);
        else resolve();
      };
      session.addEventListener('end', () => this.settle(), { once: true });
    });
    this.setupUI();
    this.start().catch((e) => {
      if (!this.ending && !this.ended) this.failure = e;
      this.end();
    });
    new GLTFLoader().loadAsync(target.modelUrl).then(
      (gltf) => {
        if (this.ended) return disposeTree(gltf.scene);
        this.model = gltf.scene;
        this.holder.add(gltf.scene);
        this.modelReady = true;
        this.applySize();
        this.refresh();
      },
      () => {
        this.modelFailed = true;
        if (!this.ended) this.refresh();
      },
    );
  }

  private async start() {
    this.renderer.xr.setReferenceSpaceType('local');
    this.renderer.setAnimationLoop(this.frame);
    await this.renderer.xr.setSession(this.session);
    this.renderer.xr.getReferenceSpace()?.addEventListener('reset', this.onReset, { signal: this.abort.signal });
    this.session.addEventListener('select', this.onSelect);
    this.session.addEventListener('selectstart', () => (this.tapAt = -Infinity), { signal: this.abort.signal });
    // 평면 찾기가 안 되는 기기에서도 "바로 앞에 놓기"로 쓸 수 있어야 하므로 실패해도 계속한다.
    const viewer = await this.session.requestReferenceSpace('viewer');
    const down = (angle: number) => {
      const y = -Math.tan((angle * Math.PI) / 180);
      return new XRRay(new DOMPointReadOnly(0, 0, 0, 1), { x: 0, y, z: -1, w: 0 });
    };
    const requests: (() => Promise<XRHitTestSource> | undefined)[] = [
      () => this.session.requestHitTestSource?.({ space: viewer }),
      () => this.session.requestHitTestSource?.({ space: viewer, offsetRay: down(20) }),
      () => this.session.requestHitTestSource?.({ space: viewer, entityTypes: ['plane', 'point'] }),
    ];
    for (const request of requests) {
      const source = await this.attempt(request);
      if (source) this.keep(source);
    }
    const tap = await this.attempt(() => this.session.requestHitTestSourceForTransientInput?.({ profile: 'generic-touchscreen' }));
    if (tap && this.ended) cancel(tap);
    else if (tap) this.tapSource = tap;
  }

  private async attempt<T>(request: () => Promise<T> | undefined): Promise<T | null> {
    try {
      return (await request()) ?? null;
    } catch (e) {
      console.warn('평면 찾기 기능 일부를 쓸 수 없습니다.', e);
      return null;
    }
  }

  private keep(source: XRHitTestSource) {
    if (this.ended) cancel(source);
    else this.hitSources.push(source);
  }

  private end() {
    if (this.ending) return;
    this.ending = true;
    // end가 거절되거나 end 이벤트가 오지 않아도 3초 뒤에는 정리하고 관찰 화면으로 돌아간다.
    this.endTimer = window.setTimeout(() => this.settle(), 3000);
    void this.session.end().catch(() => this.settle());
  }

  /** 바깥(화면 이동)에서 멈출 때 */
  stop() {
    if (!this.ended) this.end();
  }

  private on(el: HTMLElement, fn: () => void) {
    el.addEventListener('click', () => !this.ending && fn(), { signal: this.abort.signal });
  }

  private setupUI() {
    this.ui.hidden = false;
    $('ar-name').textContent = this.target.name;
    $('ar-replica').hidden = !this.target.replica;
    // 버튼을 누른 것이 "그 자리에 놓기"로도 처리되지 않게 막는다.
    for (const bar of this.ui.querySelectorAll('.ar-bar')) {
      bar.addEventListener('beforexrselect', (e) => e.preventDefault(), { signal: this.abort.signal });
    }
    this.on($('ar-exit'), () => this.end());
    this.on($('ar-here'), () => this.placeAhead());
    // 일부 기기는 덮개 위를 눌러도 select를 보내지 않으므로 화면 누르기도 함께 받는다.
    this.ui.addEventListener(
      'click',
      (e) => {
        if (!(e.target as Element).closest('.ar-bar')) this.onSelect();
      },
      { signal: this.abort.signal },
    );
    this.on($('ar-size'), () => {
      this.sizeIndex = (this.sizeIndex + 1) % SIZES.length;
      this.applySize();
      this.refresh();
    });
    this.on($('ar-again'), () => {
      this.placed = false;
      this.holder.visible = false;
      this.refresh();
    });
    this.refresh();
  }

  private applySize() {
    const s = SIZES[this.sizeIndex]!.length / MODEL_SIZE;
    this.holder.scale.setScalar(s);
  }

  private refresh() {
    $('ar-tools').hidden = !this.placed;
    $('ar-here').hidden = this.placed || !this.modelReady;
    $('ar-size').textContent = `크기: ${SIZES[this.sizeIndex]!.label}`;
    if (this.modelFailed) this.say('모델을 불러오지 못했어요. "다 봤어요"를 누르고 3D 화면에서 보세요.');
    else if (!this.modelReady) this.say('불러오는 중…');
    else if (!this.placed) this.say('책상을 천천히 비추고, 동그라미가 보이면 화면을 톡 누르세요. 안 보이면 "바로 앞에 놓기"를 누르세요.');
    else this.say('');
  }

  private say(text: string, seconds = 0) {
    clearTimeout(this.messageTimer);
    $('ar-message').textContent = text;
    if (seconds) this.messageTimer = window.setTimeout(() => !this.ended && this.refresh(), seconds * 1000);
  }

  /** 기기가 좌표 기준을 다시 잡으면 놓은 자리를 믿을 수 없다. */
  private onReset = () => {
    if (this.ended) return;
    this.hasPose = false;
    this.reticle.visible = false;
    this.tapAt = -Infinity;
    this.placed = false;
    this.holder.visible = false;
    this.refresh();
    this.say('위치를 다시 잡았어요. 다시 놓아 주세요.', 5);
  };

  private onSelect = () => {
    if (this.ending || !this.modelReady || this.placed) return;
    const tapped = this.last - this.tapAt < 400;
    if (tapped) this.put(this.tapPoint);
    else if (this.reticle.visible) this.put(this.reticle.position);
    else this.say('아직 책상을 못 찾았어요. 천천히 비추거나 "바로 앞에 놓기"를 누르세요.', 4);
  };

  private put(point: THREE.Vector3) {
    this.holder.position.copy(point);
    // 보는 사람을 향하게 돌린다(모델의 앞면은 +Z 쪽).
    const dx = this.cameraPos.x - point.x;
    const dz = this.cameraPos.z - point.z;
    this.holder.rotation.set(0, Math.atan2(dx, dz), 0);
    this.holder.visible = true;
    this.placed = true;
    this.reticle.visible = false;
    this.tapAt = -Infinity;
    this.refresh();
  }

  /** 평면을 못 찾아도 보고 있는 쪽 앞에 놓는다. */
  private placeAhead() {
    if (this.placed || !this.modelReady) return;
    if (this.reticle.visible) {
      this.put(this.reticle.position);
      return;
    }
    if (!this.hasPose) {
      this.say('위치를 찾는 중이에요. 기기를 천천히 움직인 뒤 다시 눌러 주세요.', 4);
      return;
    }
    const dir = new THREE.Vector3(this.forward.x, 0, this.forward.z);
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
    dir.normalize();
    const drop = Math.min(0.6, Math.max(0.25, 0.7 * Math.max(0, -this.forward.y)));
    this.put(this.cameraPos.clone().addScaledVector(dir, 0.6).add(new THREE.Vector3(0, -drop, 0)));
  }

  private frame = (time: number, frame?: XRFrame) => {
    if (!frame || this.ended) return;
    const elapsed = this.last ? Math.max(0, (time - this.last) / 1000) : 0;
    this.last = time;
    const space = this.renderer.xr.getReferenceSpace();
    const pose = space ? frame.getViewerPose(space) : undefined;
    this.hasPose = !!pose;
    if (pose) {
      const p = pose.transform.position;
      this.cameraPos.set(p.x, p.y, p.z);
      const o = pose.transform.orientation;
      this.forward.set(0, 0, -1).applyQuaternion(new THREE.Quaternion(o.x, o.y, o.z, o.w));
    }
    this.reticle.visible = false;
    if (!this.placed && space && this.hasPose) {
      this.searching += elapsed;
      this.aim(frame, space);
    }
    if (this.placed) this.searching = 0;
    this.renderer.render(this.scene, this.camera);
  };

  /** 위쪽 축이 하늘을 향하는 면(책상, 바닥)을 고른다. 오래 못 찾으면 눈보다 아래의 점도 받는다. */
  private surface(results: readonly XRHitTestResult[], space: XRReferenceSpace): THREE.Vector3 | null {
    let loose: THREE.Vector3 | null = null;
    for (const hit of results) {
      const t = hit.getPose(space)?.transform;
      if (!t) continue;
      const p = new THREE.Vector3(t.position.x, t.position.y, t.position.z);
      const up = t.matrix[5] ?? 0;
      if (up >= 0.85) return p;
      if (!loose && up >= 0.4 && this.searching > 3 && p.y < this.cameraPos.y - 0.2 && p.distanceTo(this.cameraPos) < 3) loose = p;
    }
    return loose;
  }

  private aim(frame: XRFrame, space: XRReferenceSpace) {
    if (this.tapSource) {
      for (const tap of frame.getHitTestResultsForTransientInput(this.tapSource)) {
        const p = this.surface(tap.results, space);
        if (!p) continue;
        this.tapPoint.copy(p);
        this.tapAt = this.last;
      }
    }
    for (const source of this.hitSources) {
      const p = this.surface(frame.getHitTestResults(source), space);
      if (!p) continue;
      this.reticle.position.copy(p);
      this.reticle.scale.setScalar(Math.max(1, p.distanceTo(this.cameraPos)));
      this.reticle.visible = true;
      return;
    }
  }

  private finish() {
    this.ended = true;
    clearTimeout(this.messageTimer);
    this.abort.abort();
    this.ui.hidden = true;
    this.session.removeEventListener('select', this.onSelect);
    this.renderer.setAnimationLoop(null);
    for (const source of this.hitSources) cancel(source);
    if (this.tapSource) cancel(this.tapSource);
    if (this.model) disposeTree(this.model);
    for (const o of [this.reticle, ...this.reticle.children]) (o as THREE.Mesh).geometry.dispose();
    (this.reticle.material as THREE.Material).dispose();
    this.environment.dispose();
    this.renderer.dispose();
  }
}
