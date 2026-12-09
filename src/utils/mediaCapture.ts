export interface LocalMediaResult {
  stream: MediaStream;
  isSimulatedVideo: boolean;
  hasAudioTrack: boolean;
  hasVideoTrack: boolean;
  cleanup: () => void;
}

/**
 * Creates a clean studio avatar stream via canvas.captureStream() when a device
 * has no physical webcam or denies camera permission, ensuring real WebRTC
 * peer tracks still negotiate cleanly across browsers.
 */
export function createVirtualAvatarStream(label: string): {
  stream: MediaStream;
  stop: () => void;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext('2d');

  let frame = 0;

  const initials = label
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || 'LR';

  const draw = () => {
    if (!ctx) return;
    frame += 1;

    // Deep slate studio gradient
    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    grad.addColorStop(0, '#0F172A');
    grad.addColorStop(1, '#182235');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle geometric ring animation
    const cx = canvas.width / 2;
    const cy = canvas.height / 2 - 12;
    const pulse = Math.sin(frame * 0.2) * 4;

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 66 + pulse, 0, Math.PI * 2);
    ctx.stroke();

    // Avatar circle
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.arc(cx, cy, 52, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Initials
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 32px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials, cx, cy + 2);

    // Label below
    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 15px "DM Sans", system-ui, sans-serif';
    ctx.fillText(label || 'Participant', cx, cy + 82);
  };

  draw();
  const intervalId = window.setInterval(draw, 100);

  const stream =
    typeof canvas.captureStream === 'function'
      ? canvas.captureStream(10)
      : new MediaStream();

  return {
    stream,
    stop: () => {
      window.clearInterval(intervalId);
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('Media timeout')), ms);
    promise
      .then((val) => {
        window.clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        reject(err);
      });
  });
}

export async function acquireLocalMedia(
  displayName: string,
  wantAudio = true,
  wantVideo = true,
  forceVirtual = false,
): Promise<LocalMediaResult> {
  if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
    if (!forceVirtual) {
      try {
        const stream = await withTimeout(
          navigator.mediaDevices.getUserMedia({
            audio: wantAudio ? { echoCancellation: true, noiseSuppression: true } : false,
            video: wantVideo
              ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }
              : false,
          }),
          3000,
        );
        return {
          stream,
          isSimulatedVideo: false,
          hasAudioTrack: stream.getAudioTracks().length > 0,
          hasVideoTrack: stream.getVideoTracks().length > 0,
          cleanup: () => stream.getTracks().forEach((t) => t.stop()),
        };
      } catch {
        // Fall through to audio-only + virtual avatar
      }
    }

    if (wantAudio) {
      try {
        const audioOnly = await withTimeout(
          navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
            video: false,
          }),
          2000,
        );
        const virtual = createVirtualAvatarStream(displayName);
        const combined = new MediaStream([
          ...audioOnly.getAudioTracks(),
          ...virtual.stream.getVideoTracks(),
        ]);
        return {
          stream: combined,
          isSimulatedVideo: true,
          hasAudioTrack: true,
          hasVideoTrack: combined.getVideoTracks().length > 0,
          cleanup: () => {
            audioOnly.getTracks().forEach((t) => t.stop());
            virtual.stop();
          },
        };
      } catch {
        // Fall through to full virtual stream
      }
    }
  }

  const virtual = createVirtualAvatarStream(displayName);
  return {
    stream: virtual.stream,
    isSimulatedVideo: true,
    hasAudioTrack: false,
    hasVideoTrack: virtual.stream.getVideoTracks().length > 0,
    cleanup: virtual.stop,
  };
}

/**
 * Acquires screen share via getDisplayMedia; returns null if the user cancels
 * or browser lacks display capture.
 */
export async function acquireDisplayMedia(): Promise<MediaStream | null> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
    return null;
  }
  try {
    return await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30 } },
      audio: true,
    });
  } catch {
    return null;
  }
}
