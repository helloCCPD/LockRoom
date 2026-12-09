import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Mic, MicOff, PictureInPicture2, PhoneOff, X } from 'lucide-react';

interface PictureInPictureManagerProps {
  roomCode: string;
  activeStream: MediaStream | null;
  activeLabel: string;
  participantCount: number;
  autoPipOnLeave: boolean;
  micOn: boolean;
  miniPlayerOpen: boolean;
  onCloseMiniPlayer: () => void;
  onToggleMic: () => void;
  onLeaveRoom: () => void;
  exposeTrigger?: (trigger: () => Promise<void>) => void;
}

interface DocumentPictureInPictureApi {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
  window?: Window | null;
}

export const PictureInPictureManager: React.FC<PictureInPictureManagerProps> = ({
  roomCode,
  activeStream,
  activeLabel,
  participantCount,
  autoPipOnLeave,
  micOn,
  miniPlayerOpen,
  onCloseMiniPlayer,
  onToggleMic,
  onLeaveRoom,
  exposeTrigger,
}) => {
  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null);
  const miniVideoRef = useRef<HTMLVideoElement | null>(null);
  const pipWindowRef = useRef<Window | null>(null);
  const [nativePipActive, setNativePipActive] = useState(false);

  // Keep hidden PiP video fed with the active stage stream (or a subtle canvas fallback)
  useEffect(() => {
    const el = hiddenVideoRef.current;
    if (!el) return;
    if (activeStream) {
      el.srcObject = activeStream;
      el.play().catch(() => {});
    }
  }, [activeStream]);

  useEffect(() => {
    const el = miniVideoRef.current;
    if (!el || !miniPlayerOpen) return;
    if (el.srcObject !== activeStream) {
      el.srcObject = activeStream;
      el.play().catch(() => {});
    }
  }, [activeStream, miniPlayerOpen]);

  const closeNativePip = useCallback(() => {
    if (pipWindowRef.current && !pipWindowRef.current.closed) {
      pipWindowRef.current.close();
      pipWindowRef.current = null;
    }
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    }
    setNativePipActive(false);
  }, []);

  const openNativePip = useCallback(async () => {
    // 1. Prefer Document Picture-in-Picture (supports interactive controls + live video)
    const docPip = (
      window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi }
    ).documentPictureInPicture;

    if (docPip && typeof docPip.requestWindow === 'function') {
      try {
        if (pipWindowRef.current && !pipWindowRef.current.closed) return;
        const pipWin = await docPip.requestWindow({ width: 340, height: 230 });
        pipWindowRef.current = pipWin;
        setNativePipActive(true);

        pipWin.document.title = `LockRoom · ${roomCode}`;
        pipWin.document.body.style.cssText =
          'margin:0;background:#0B0F17;color:#F8FAFC;font-family:system-ui,sans-serif;display:flex;flex-direction:column;height:100vh;overflow:hidden;';

        const video = pipWin.document.createElement('video');
        video.autoplay = true;
        video.playsInline = true;
        video.muted = true;
        video.style.cssText = 'width:100%;flex:1;object-fit:cover;background:#080B12;';
        if (activeStream) {
          video.srcObject = activeStream;
        }

        const bar = pipWin.document.createElement('div');
        bar.style.cssText =
          'display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:#111827;border-top:1px solid #1E293B;font-size:12px;';

        const info = pipWin.document.createElement('span');
        info.textContent = `${activeLabel} · ${participantCount}/10`;
        info.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';

        const actions = pipWin.document.createElement('div');
        actions.style.cssText = 'display:flex;gap:6px;';

        const micBtn = pipWin.document.createElement('button');
        micBtn.textContent = micOn ? 'Mute' : 'Unmute';
        micBtn.style.cssText =
          'padding:4px 8px;border-radius:6px;border:1px solid #334155;background:#1E293B;color:#F8FAFC;cursor:pointer;font-size:11px;';
        micBtn.onclick = () => onToggleMic();

        const backBtn = pipWin.document.createElement('button');
        backBtn.textContent = 'Return';
        backBtn.style.cssText =
          'padding:4px 8px;border-radius:6px;border:none;background:#38BDF8;color:#082F49;font-weight:600;cursor:pointer;font-size:11px;';
        backBtn.onclick = () => {
          window.focus();
          pipWin.close();
        };

        actions.appendChild(micBtn);
        actions.appendChild(backBtn);
        bar.appendChild(info);
        bar.appendChild(actions);
        pipWin.document.body.appendChild(video);
        pipWin.document.body.appendChild(bar);

        pipWin.addEventListener('pagehide', () => {
          pipWindowRef.current = null;
          setNativePipActive(false);
        });
        return;
      } catch {
        // Fall through to standard video PiP
      }
    }

    // 2. Fallback to standard HTMLVideoElement.requestPictureInPicture()
    const videoEl = hiddenVideoRef.current;
    if (videoEl && document.pictureInPictureEnabled && typeof videoEl.requestPictureInPicture === 'function') {
      try {
        if (videoEl.readyState === 0) {
          await videoEl.play().catch(() => {});
        }
        await videoEl.requestPictureInPicture();
        setNativePipActive(true);
      } catch {
        // Browser blocked automatic PiP without direct user gesture
      }
    }
  }, [activeLabel, activeStream, micOn, onToggleMic, participantCount, roomCode]);

  useEffect(() => {
    exposeTrigger?.(openNativePip);
  }, [exposeTrigger, openNativePip]);

  // Trigger Picture-in-Picture automatically when leaving the tab
  useEffect(() => {
    const handleVisibility = () => {
      if (!autoPipOnLeave) return;
      if (document.hidden) {
        openNativePip().catch(() => {});
      } else {
        closeNativePip();
      }
    };

    const handleLeavePip = () => setNativePipActive(false);
    const videoEl = hiddenVideoRef.current;
    videoEl?.addEventListener('leavepictureinpicture', handleLeavePip);
    document.addEventListener('visibilitychange', handleVisibility);

    try {
      if ('mediaSession' in navigator && navigator.mediaSession?.setActionHandler) {
        navigator.mediaSession.setActionHandler('enterpictureinpicture' as MediaSessionAction, () => {
          if (autoPipOnLeave) {
            openNativePip().catch(() => {});
          }
        });
      }
    } catch {
      // Browser does not support enterpictureinpicture MediaSession action
    }

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      videoEl?.removeEventListener('leavepictureinpicture', handleLeavePip);
      try {
        if ('mediaSession' in navigator && navigator.mediaSession?.setActionHandler) {
          navigator.mediaSession.setActionHandler('enterpictureinpicture' as MediaSessionAction, null);
        }
      } catch {
        // Ignore cleanup
      }
    };
  }, [autoPipOnLeave, closeNativePip, openNativePip]);

  useEffect(() => {
    return () => {
      closeNativePip();
    };
  }, [closeNativePip]);

  return (
    <>
      {/* Hidden video element used for native HTML5 Video Picture-in-Picture */}
      <video
        ref={hiddenVideoRef}
        autoPlay
        playsInline
        muted
        aria-hidden="true"
        className="sr-only pointer-events-none w-px h-px opacity-0"
      />

      {/* In-app Floating Mini-Player (used on toggle or alongside PiP workflow) */}
      {miniPlayerOpen && (
        <div
          data-testid="floating-pip-window"
          role="region"
          aria-label="Floating Picture-in-Picture window"
          className="fixed bottom-24 right-6 z-40 w-[300px] rounded-xl overflow-hidden bg-[#111827] border border-[#2D3C56] shadow-2xl"
        >
          <div className="px-3 py-2 bg-[#0D131F] border-b border-[#1E293B] flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 text-slate-200 font-medium truncate">
              <PictureInPicture2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="truncate">{activeLabel}</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => openNativePip()}
                title="Pop out OS Picture-in-Picture window"
                aria-label="Pop out native Picture-in-Picture window"
                className="p-1 rounded text-slate-400 hover:text-white hover:bg-[#1E293B] cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onCloseMiniPlayer}
                aria-label="Close mini player"
                className="p-1 rounded text-slate-400 hover:text-white hover:bg-[#1E293B] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="relative aspect-video bg-[#080B12]">
            <video
              ref={miniVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
          </div>

          <div className="px-3 py-2 bg-[#111827] border-t border-[#1E293B] flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400 tabular-nums">
              {nativePipActive ? 'OS PiP active' : `${participantCount}/10 in room`}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleMic}
                aria-label={micOn ? 'Mute in mini player' : 'Unmute in mini player'}
                className={`p-1.5 rounded-md border text-xs cursor-pointer ${
                  micOn
                    ? 'bg-[#1A2436] border-[#2D3C56] text-slate-200'
                    : 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                }`}
              >
                {micOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={onLeaveRoom}
                aria-label="Leave room from mini player"
                className="p-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
