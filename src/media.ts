/**
 * 카메라와 WebXR 세션을 겹쳐 열지 않게 하는 페이지 공용 잠금(설계 10.13).
 * - xrBusy: requestSession 호출부터 그 세션의 end 이벤트(또는 요청 거절)까지
 * - camBusy: getUserMedia 호출부터, 요청이 확정되고 받은 모든 트랙이 멈출 때까지
 * 새 XR 세션은 둘 다 비었을 때만, 카메라는 XR이 비었을 때만 요청한다.
 * 실행 번호와 상관없이 요청·트랙 자체를 센다(늦게 온 스트림도 멈춰야 풀린다).
 */

let xrCount = 0;
/** 답을 기다리는 getUserMedia 요청 수 */
let camPending = 0;
/** 아직 멈추지 않은 카메라 트랙 수 */
let camTracks = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) {
    try {
      fn();
    } catch (e) {
      console.warn(e);
    }
  }
}

export const media = {
  get xrBusy() {
    return xrCount > 0;
  },
  get camBusy() {
    return camPending > 0 || camTracks > 0;
  },
  canStartXR() {
    return xrCount === 0 && camPending === 0 && camTracks === 0;
  },
  /** XR이 비었고, 답을 기다리는 카메라 요청도 없을 때(요청은 페이지 전체에서 한 번에 하나) */
  canUseCamera() {
    return xrCount === 0 && camPending === 0;
  },
  onChange(fn: () => void) {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
};

export class MediaBusyError extends Error {
  constructor(what: string) {
    super(`${what}을(를) 지금은 열 수 없어요(다른 카메라·AR이 정리되는 중).`);
    this.name = 'MediaBusyError';
  }
}

/**
 * 버튼 클릭 처리 안에서 바로 불러야 한다. requestSession은 첫 대기 전에 호출된다.
 */
export async function requestXRSession(init: XRSessionInit): Promise<XRSession> {
  if (!media.canStartXR()) throw new MediaBusyError('AR');
  if (!navigator.xr) throw new DOMException('WebXR 없음', 'NotSupportedError');
  xrCount += 1;
  emit();
  let session: XRSession;
  try {
    session = await navigator.xr.requestSession('immersive-ar', init);
  } catch (e) {
    xrCount -= 1;
    emit();
    throw e;
  }
  session.addEventListener(
    'end',
    () => {
      xrCount -= 1;
      emit();
    },
    { once: true },
  );
  return session;
}

/**
 * getUserMedia를 잠금 안에서 부른다. 첫 대기 전에 getUserMedia가 호출되므로 클릭 처리 안에서 불러도 된다.
 * 돌려받은 트랙은 stop()이나 ended 이벤트가 오면 잠금에서 빠진다.
 */
export async function getCamera(constraints: MediaStreamConstraints): Promise<MediaStream> {
  if (!media.canUseCamera()) throw new MediaBusyError('카메라');
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('카메라 없음', 'NotFoundError');
  camPending += 1;
  emit();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (e) {
    camPending -= 1;
    emit();
    throw e;
  }
  const tracks = stream.getTracks();
  camPending -= 1;
  camTracks += tracks.length;
  for (const t of tracks) {
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      camTracks -= 1;
      emit();
    };
    const stop = t.stop.bind(t);
    t.stop = () => {
      stop();
      release();
    };
    t.addEventListener('ended', release);
    if (t.readyState === 'ended') release();
  }
  emit();
  return stream;
}

/** 탐험 배경 카메라: 저사양 기기를 위해 낮은 해상도·프레임률(설계 10.6) */
export const CAMERA_CONSTRAINTS: MediaStreamConstraints = {
  video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
  audio: false,
};

export function stopStream(s: MediaStream | null | undefined) {
  for (const t of s?.getTracks() ?? []) t.stop();
}

/** session.end()가 끝나지 않아도 ms 뒤에는 넘어간다(화면 정리용. 잠금은 end 이벤트로만 풀린다). */
export function endWithin(session: XRSession, ms = 3000): Promise<void> {
  return Promise.race([session.end().catch(() => {}), new Promise<void>((r) => setTimeout(r, ms))]);
}
