import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Hand,
  MousePointer2,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { RemoteControlEvent } from '../shared/types.ts';
import type { RemoteCursorState } from '../hooks/useMeetingRoom.ts';

interface ScreenShareStageProps {
  sharerName: string;
  isSharer: boolean;
  isController: boolean;
  isRequestPending: boolean;
  controllerName: string | null;
  screenStream: MediaStream | null;
  isInteractiveCanvasMode: boolean;
  interactiveCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  incomingRequest: { requesterId: string; requesterName: string } | null;
  remoteCursor: RemoteCursorState | null;
  onRequestControl: () => void;
  onRespondControl: (requesterId: string, approved: boolean) => void;
  onRevokeControl: () => void;
  onSendControlEvent: (evt: RemoteControlEvent) => void;
  onStopScreenShare: () => void;
  onClearInteractiveCanvas?: () => void;
}

export const ScreenShareStage: React.FC<ScreenShareStageProps> = ({
  sharerName,
  isSharer,
  isController,
  isRequestPending,
  controllerName,
  screenStream,
  isInteractiveCanvasMode,
  interactiveCanvasRef,
  incomingRequest,
  remoteCursor,
  onRequestControl,
  onRespondControl,
  onRevokeControl,
  onSendControlEvent,
  onStopScreenShare,
  onClearInteractiveCanvas,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const lastMoveSentRef = useRef(0);
  const [clickRipples, setClickRipples] = useState<Array<{ id: number; x: number; y: number }>>([]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || isInteractiveCanvasMode) return;
    if (el.srcObject !== screenStream) {
      el.srcObject = screenStream;
      el.play().catch(() => {});
    }
  }, [screenStream, isInteractiveCanvasMode]);

  // Animate remote click ripples on screen
  useEffect(() => {
    if (!remoteCursor?.lastClick) return;
    const click = remoteCursor.lastClick;
    setClickRipples((prev) => [...prev.slice(-4), { id: click.id, x: click.x, y: click.y }]);
    const timer = setTimeout(() => {
      setClickRipples((prev) => prev.filter((r) => r.id !== click.id));
    }, 650);
    return () => clearTimeout(timer);
  }, [remoteCursor?.lastClick?.id]);

  const getNormalizedCoords = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isController) return;
    const now = performance.now();
    if (now - lastMoveSentRef.current < 32) return; // ~30Hz throttle
    lastMoveSentRef.current = now;
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    if (coords) {
      onSendControlEvent({ kind: 'pointer', x: coords.x, y: coords.y });
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isController) return;
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    if (coords) {
      onSendControlEvent({ kind: 'click', x: coords.x, y: coords.y, button: 'left' });
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isController) return;
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    if (coords) {
      onSendControlEvent({ kind: 'click', x: coords.x, y: coords.y, button: 'double' });
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isController) return;
    e.preventDefault();
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    if (coords) {
      onSendControlEvent({ kind: 'click', x: coords.x, y: coords.y, button: 'right' });
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!isController) return;
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    if (coords) {
      onSendControlEvent({ kind: 'scroll', x: coords.x, y: coords.y, deltaY: e.deltaY });
    }
  };

  return (
    <div className="flex flex-col h-full gap-3">
      {/* Stage Header & Remote Mouse Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#111827] border border-[#1E293B]">
        <div className="flex items-center gap-3 text-sm min-w-0">
          <span className="font-medium text-white truncate">
            {isSharer ? 'You are sharing your screen' : `${sharerName} is sharing`}
          </span>
          {controllerName && (
            <span className="text-xs text-emerald-300 flex items-center gap-1.5 shrink-0">
              <MousePointer2 className="w-3.5 h-3.5" />
              <span>{isController ? 'You have mouse control' : `${controllerName} has mouse control`}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isSharer && isInteractiveCanvasMode && onClearInteractiveCanvas && (
            <button
              type="button"
              onClick={onClearInteractiveCanvas}
              className="px-3 py-1.5 rounded-lg bg-[#192338] hover:bg-[#22304B] border border-[#2D3C56] text-xs font-medium text-slate-200 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Canvas</span>
            </button>
          )}

          {!isSharer && !isController && (
            <button
              type="button"
              onClick={onRequestControl}
              disabled={isRequestPending || Boolean(controllerName)}
              className="px-3.5 py-1.5 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:bg-[#1A2436] disabled:text-slate-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Hand className="w-3.5 h-3.5" />
              <span>
                {isRequestPending
                  ? 'Waiting for Sharer...'
                  : controllerName
                    ? `Controlled by ${controllerName}`
                    : 'Request Mouse Control'}
              </span>
            </button>
          )}

          {(isController || (isSharer && controllerName)) && (
            <button
              type="button"
              onClick={onRevokeControl}
              className="px-3.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span>{isController ? 'Release Mouse Control' : 'Revoke Control'}</span>
            </button>
          )}

          {isSharer && (
            <button
              type="button"
              onClick={onStopScreenShare}
              className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Stop Sharing
            </button>
          )}
        </div>
      </div>

      {/* Incoming Permission Request Banner for Sharer */}
      {isSharer && incomingRequest && (
        <div
          role="dialog"
          aria-label="Mouse control permission request"
          className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 rounded-xl bg-[#162033] border border-sky-400/50"
        >
          <div className="flex items-center gap-3 text-sm text-slate-100">
            <ShieldAlert className="w-5 h-5 text-sky-400 shrink-0" />
            <span>
              <strong className="font-semibold text-white">{incomingRequest.requesterName}</strong> is asking
              for permission to control the mouse on your shared screen.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onRespondControl(incomingRequest.requesterId, false)}
              className="px-3.5 py-1.5 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] border border-slate-700 text-xs font-medium text-slate-300 cursor-pointer"
            >
              Deny
            </button>
            <button
              type="button"
              onClick={() => onRespondControl(incomingRequest.requesterId, true)}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Allow Mouse Control</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Shared Screen Viewport */}
      <div
        ref={stageRef}
        data-testid="screen-share-stage"
        tabIndex={isController ? 0 : undefined}
        onPointerMove={handlePointerMove}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        onWheel={handleWheel}
        onKeyDown={(e) => {
          if (isController) {
            onSendControlEvent({ kind: 'key', key: e.key });
          }
        }}
        className={`relative flex-1 min-h-[320px] rounded-xl overflow-hidden bg-[#080B12] border ${
          isController
            ? 'border-emerald-400/70 cursor-crosshair select-none'
            : 'border-[#1E293B]'
        }`}
      >
        {isSharer && isInteractiveCanvasMode ? (
          <canvas
            ref={interactiveCanvasRef}
            width={1280}
            height={720}
            className="w-full h-full object-contain block"
          />
        ) : (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted={isSharer}
            className="w-full h-full object-contain"
          />
        )}

        {!screenStream && !isInteractiveCanvasMode && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-400 gap-2">
            <Sparkles className="w-6 h-6 text-sky-400" />
            <span className="text-sm">Connecting to shared screen stream...</span>
          </div>
        )}

        {/* Click Ripples */}
        {clickRipples.map((ripple) => (
          <div
            key={ripple.id}
            style={{ left: `${ripple.x * 100}%`, top: `${ripple.y * 100}%` }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full border-2 border-emerald-400 bg-emerald-400/20 animate-ping"
          />
        ))}

        {/* Live Remote Mouse Cursor Overlay */}
        {remoteCursor?.active && (
          <div
            data-testid="remote-mouse-cursor"
            style={{
              left: `${remoteCursor.x * 100}%`,
              top: `${remoteCursor.y * 100}%`,
            }}
            className="pointer-events-none absolute z-20 -translate-x-1 -translate-y-1 transition-transform duration-75"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" className="drop-shadow-md">
              <path
                d="M4 3L19 11L12 13L9 20L4 3Z"
                fill="#34D399"
                stroke="#064E3B"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </svg>
            <span className="ml-4 -mt-1 inline-block px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-[11px] font-semibold whitespace-nowrap shadow">
              {remoteCursor.controllerName}
            </span>
          </div>
        )}

        {isController && (
          <div className="pointer-events-none absolute bottom-3 left-3 px-3 py-1.5 rounded-lg bg-black/75 border border-emerald-500/40 text-xs text-emerald-200">
            Remote mouse active — move, click, scroll, or type over this screen
          </div>
        )}
      </div>
    </div>
  );
};
