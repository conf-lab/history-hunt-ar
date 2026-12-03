/**
 * 앱 안 QR 스캐너.
 * - 하나를 읽으면 곧바로 멈추고 카메라를 끈다(중복 인식 방지, 다음 화면과 카메라 충돌 방지).
 * - 권한을 기다리는 동안 화면을 떠났다가 나중에 카메라가 오면 그 카메라도 바로 끈다(세대 번호로 판별).
 * - BarcodeDetector(qr_code)가 실제로 동작하면 쓰고, 아니면 jsQR을 불러 쓴다.
 */

import { getCamera, MediaBusyError } from './media';

type Detect = (video: HTMLVideoElement) => Promise<string | null>;

let generation = 0;
let stream: MediaStream | null = null;
let timer = 0;

function stopStream(s: MediaStream | null) {
  for (const t of s?.getTracks() ?? []) t.stop();
}

async function nativeDetector(): Promise<Detect | null> {
  const BD = (globalThis as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector;
  if (!BD) return null;
  try {
    const formats = (await BD.getSupportedFormats?.()) ?? [];
    if (!formats.includes('qr_code')) return null;
    const detector = new BD({ formats: ['qr_code'] });
    // 실제로 한 번 불러 본다(일부 기기는 있다고 해 놓고 실패한다).
    const probe = document.createElement('canvas');
    probe.width = probe.height = 8;
    await detector.detect(probe);
    return async (video) => {
      const codes = await detector.detect(video);
      return codes[0]?.rawValue ?? null;
    };
  } catch {
    return null;
  }
}

async function jsqrDetector(): Promise<Detect> {
  const { default: jsQR } = await import('jsqr');
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return async (video) => {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return null;
    // 큰 화면은 줄여서 읽는다(저사양 태블릿).
    const scale = Math.min(1, 640 / Math.max(w, h));
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data ?? null;
  };
}

export type ScanError = 'denied' | 'nocamera' | 'failed';

export interface ScanHandlers {
  /** 읽은 글. true를 돌려주면 멈추고, false면 계속 읽는다(다른 QR이었을 때). */
  onText(text: string): boolean;
  onError(e: ScanError): void;
  onStarted?(): void;
}

/** 스캐너를 멈추고 카메라를 끈다. 화면을 떠날 때 반드시 부른다. */
export function stopScanner(video?: HTMLVideoElement) {
  generation += 1;
  clearTimeout(timer);
  stopStream(stream);
  stream = null;
  if (video) {
    video.pause();
    video.srcObject = null;
  }
}

export async function startScanner(video: HTMLVideoElement, handlers: ScanHandlers) {
  stopScanner(video);
  const my = generation;
  if (!navigator.mediaDevices?.getUserMedia) {
    handlers.onError('nocamera');
    return;
  }
  let s: MediaStream;
  try {
    s = await getCamera({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    if (my !== generation) return;
    if (e instanceof MediaBusyError) return handlers.onError('failed');
    const name = (e as DOMException)?.name;
    handlers.onError(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'nocamera' : 'failed');
    return;
  }
  if (my !== generation) {
    // 기다리는 사이에 화면을 떠났다.
    stopStream(s);
    return;
  }
  stream = s;
  // 카메라가 도중에 꺼지면(다른 앱이 가져감 등) 정리하고 번호 입력을 안내한다. 재생을 기다리기 전에 붙인다.
  const lost = () => {
    if (my !== generation) return;
    stopScanner(video);
    handlers.onError('failed');
  };
  const tracks = s.getVideoTracks();
  for (const t of tracks) t.addEventListener('ended', lost);
  if (!tracks.length || tracks.some((t) => t.readyState === 'ended')) {
    lost();
    return;
  }
  video.srcObject = s;
  video.setAttribute('playsinline', '');
  video.muted = true;
  try {
    await video.play();
  } catch {
    // 일부 브라우저는 play가 거절돼도 영상은 나온다.
  }
  if (my !== generation) return;
  handlers.onStarted?.();
  let detect: Detect | null = await nativeDetector();
  let usingNative = !!detect;
  if (!detect) {
    try {
      detect = await jsqrDetector();
    } catch {
      if (my !== generation) return;
      stopScanner(video);
      handlers.onError('failed');
      return;
    }
  }
  if (my !== generation) return;
  let locked = false;
  let nativeErrors = 0;
  const tick = async () => {
    if (my !== generation || locked) return;
    // 영상 프레임이 아직 없으면 기다린다.
    if (video.readyState < 2) {
      timer = window.setTimeout(() => void tick(), 200);
      return;
    }
    let text: string | null = null;
    try {
      text = await detect!(video);
      nativeErrors = 0;
    } catch {
      text = null;
      // 실제 영상에서 계속 실패하면 jsQR로 바꾼다.
      if (usingNative && ++nativeErrors >= 5) {
        usingNative = false;
        try {
          detect = await jsqrDetector();
        } catch {
          if (my !== generation) return;
          stopScanner(video);
          handlers.onError('failed');
          return;
        }
      }
    }
    if (my !== generation || locked) return;
    if (text) {
      locked = true;
      if (handlers.onText(text)) {
        stopScanner(video);
        return;
      }
      // 다른 QR이면 잠깐 쉬었다가 다시 읽는다(같은 안내가 계속 뜨지 않게).
      timer = window.setTimeout(() => {
        locked = false;
        void tick();
      }, 1500);
      return;
    }
    timer = window.setTimeout(() => void tick(), 200);
  };
  void tick();
}
