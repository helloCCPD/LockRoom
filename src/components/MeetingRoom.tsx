import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PanelRight,
  Paperclip,
  PenTool,
  PhoneOff,
  PictureInPicture2,
  ShieldCheck,
  Users,
  Video,
  VideoOff,
} from 'lucide-react';
import { useMeetingRoom } from '../hooks/useMeetingRoom.ts';
import type { RemoteControlEvent } from '../shared/types.ts';
import { copyTextToClipboard } from '../utils/clipboard.ts';
import { acquireDisplayMedia } from '../utils/mediaCapture.ts';
import { VideoTile } from './VideoTile.tsx';
import { ScreenShareStage } from './ScreenShareStage.tsx';
import { SideDrawer } from './SideDrawer.tsx';
import { PictureInPictureManager } from './PictureInPictureManager.tsx';

interface MeetingRoomProps {
  roomCode: string;
  roomSecret: string;
  hasExplicitSecret: boolean;
  displayName: string;
  localStream: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  createIfMissing?: boolean;
  onSecretResolved?: (secret: string) => void;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onLeave: (errorMessage?: string) => void;
}

export const MeetingRoom: React.FC<MeetingRoomProps> = ({
  roomCode,
  roomSecret,
  hasExplicitSecret,
  displayName,
  localStream,
  micOn,
  camOn,
  createIfMissing,
  onSecretResolved,
  onToggleMic,
  onToggleCam,
  onLeave,
}) => {
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null);
  const [screenSharing, setScreenSharing] = useState(false);
  const [isInteractiveCanvasMode, setIsInteractiveCanvasMode] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [drawerTab, setDrawerTab] = useState<'chat' | 'files' | 'people'>('chat');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [manualCopyText, setManualCopyText] = useState<string | null>(null);
  const [autoPipOnLeave, setAutoPipOnLeave] = useState(true);
  const [miniPlayerOpen, setMiniPlayerOpen] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);

  const interactiveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pipTriggerRef = useRef<(() => Promise<void>) | null>(null);

  const drawInteractiveCanvasWelcome = useCallback(() => {
    const canvas = interactiveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#0B111E';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle coordinate grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < canvas.width; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    for (let y = 0; y < canvas.height; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 28px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText('Shared Interactive Workspace', 56, 76);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '400 16px "DM Sans", system-ui, sans-serif';
    ctx.fillText(
      'Grant mouse control to let a participant click, draw markers, and annotate live on your screen.',
      56,
      110,
    );
  }, []);

  const handleRemoteControlInput = useCallback(
    (evt: RemoteControlEvent, senderName: string) => {
      if (!isInteractiveCanvasMode) return;
      const canvas = interactiveCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      if (evt.kind === 'click') {
        const px = evt.x * canvas.width;
        const py = evt.y * canvas.height;
        // Draw a visible marker + label at the remote click point
        ctx.fillStyle = evt.button === 'right' ? '#38BDF8' : '#34D399';
        ctx.beginPath();
        ctx.arc(px, py, evt.button === 'double' ? 14 : 9, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#064E3B';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = '#E2E8F0';
        ctx.font = '500 13px "DM Sans", system-ui, sans-serif';
        ctx.fillText(`${senderName} clicked`, px + 14, py + 4);
      } else if (evt.kind === 'pointer') {
        const px = evt.x * canvas.width;
        const py = evt.y * canvas.height;
        // Subtle trail dot when dragging/moving
        ctx.fillStyle = 'rgba(52, 211, 153, 0.28)';
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    [isInteractiveCanvasMode],
  );

  const {
    connected,
    selfId,
    room,
    cryptoCtx,
    remoteStreams,
    messages,
    files,
    incomingControlRequest,
    remoteCursor,
    sendChatMessage,
    sendFile,
    requestRemoteControl,
    respondRemoteControl,
    revokeRemoteControl,
    sendRemoteControlEvent,
  } = useMeetingRoom({
    roomCode,
    roomSecret,
    hasExplicitSecret,
    displayName,
    localStream,
    screenStream,
    micOn,
    camOn,
    screenSharing,
    createIfMissing,
    onSecretResolved,
    onJoinError: (message) => {
      onLeave(message);
    },
    onRemoteControlInput: handleRemoteControlInput,
  });

  const stopScreenShare = useCallback(() => {
    if (screenStream) {
      screenStream.getTracks().forEach((t) => t.stop());
    }
    setScreenStream(null);
    setScreenSharing(false);
    setIsInteractiveCanvasMode(false);
    setShareMenuOpen(false);
  }, [screenStream]);

  const startDisplayShare = async () => {
    setShareMenuOpen(false);
    setShareError(null);
    const stream = await acquireDisplayMedia();
    if (!stream) {
      setShareError(
        'Screen capture was cancelled or unavailable here. Try "Share Interactive Canvas" for browser-stage control.',
      );
      return;
    }
    stream.getVideoTracks().forEach((track) => {
      track.onended = () => {
        setScreenStream(null);
        setScreenSharing(false);
      };
    });
    setIsInteractiveCanvasMode(false);
    setScreenStream(stream);
    setScreenSharing(true);
  };

  const startInteractiveCanvasShare = () => {
    setShareMenuOpen(false);
    setShareError(null);
    setIsInteractiveCanvasMode(true);
    setScreenSharing(true);
  };

  const participants = room?.participants ?? [];
  const activeSharer = participants.find((p) => p.id === room?.screenSharerId) ?? null;

  // Initialize and stream the interactive canvas as soon as ScreenShareStage mounts it
  useEffect(() => {
    if (!isInteractiveCanvasMode || !screenSharing || !activeSharer) return;
    const canvas = interactiveCanvasRef.current;
    if (!canvas) return;
    drawInteractiveCanvasWelcome();
    if (typeof canvas.captureStream === 'function') {
      const stream = canvas.captureStream(10);
      setScreenStream(stream);
      // Gentle 1px heartbeat so captureStream keeps emitting frames to WebRTC peers
      const ctx = canvas.getContext('2d');
      let tick = false;
      const timer = window.setInterval(() => {
        if (ctx) {
          tick = !tick;
          ctx.fillStyle = tick ? '#0B111E' : '#0D1526';
          ctx.fillRect(0, 0, 2, 2);
        }
      }, 200);
      return () => {
        window.clearInterval(timer);
        stream.getTracks().forEach((t) => t.stop());
      };
    }
  }, [isInteractiveCanvasMode, screenSharing, activeSharer?.id, drawInteractiveCanvasWelcome]);

  const activeSecret = cryptoCtx?.secret || roomSecret;
  const inviteUrl = useMemo(() => {
    return activeSecret
      ? `${window.location.origin}/room/${roomCode}#key=${encodeURIComponent(activeSecret)}`
      : `${window.location.origin}/room/${roomCode}`;
  }, [roomCode, activeSecret]);

  const activeController = participants.find((p) => p.id === room?.remoteControllerId) ?? null;
  const isSharer = Boolean(selfId && room?.screenSharerId === selfId);
  const isController = Boolean(selfId && room?.remoteControllerId === selfId);
  const isRequestPending = Boolean(selfId && room?.pendingControlRequesterId === selfId);

  const remoteScreenStream =
    room?.screenSharerId && room.screenSharerId !== selfId
      ? remoteStreams.get(`${room.screenSharerId}:screen`) ??
        remoteStreams.get(room.screenSharerId) ??
        null
      : screenStream;

  // Choose grid columns cleanly for 1 to 10 participants
  const gridColsClass = useMemo(() => {
    const count = Math.max(1, participants.length);
    if (count === 1) return 'grid-cols-1 max-w-4xl mx-auto';
    if (count === 2) return 'grid-cols-1 md:grid-cols-2 max-w-6xl mx-auto';
    if (count <= 4) return 'grid-cols-1 sm:grid-cols-2 max-w-6xl mx-auto';
    if (count <= 6) return 'grid-cols-2 lg:grid-cols-3';
    return 'grid-cols-2 md:grid-cols-3 xl:grid-cols-4';
  }, [participants.length]);

  const pipStream =
    (activeSharer ? remoteScreenStream : null) ??
    Array.from(remoteStreams.values())[0] ??
    localStream;
  const pipLabel = activeSharer
    ? `${activeSharer.name}'s screen`
    : participants.find((p) => p.id !== selfId)?.name ?? displayName;

  return (
    <div className="h-screen bg-[#0B0F17] text-slate-100 flex flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="h-14 shrink-0 px-3 sm:px-4 lg:px-6 border-b border-[#1E293B] bg-[#0D121D] flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          <div className="flex items-center gap-2 font-display font-bold text-white whitespace-nowrap shrink-0">
            <span className="w-6 h-6 rounded bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-400">
              <Lock className="w-3.5 h-3.5" />
            </span>
            <span className="hidden sm:inline">LockRoom</span>
          </div>

          <div className="h-4 w-px bg-[#232D3F] hidden sm:block" />

          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs text-slate-400 hidden sm:inline">Room</span>
            <button
              type="button"
              data-testid="copy-room-code"
              onClick={async () => {
                const ok = await copyTextToClipboard(roomCode);
                if (ok) {
                  setManualCopyText(null);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 1800);
                } else {
                  setManualCopyText(roomCode);
                }
              }}
              className="px-2.5 py-1 rounded-md bg-[#131B2B] hover:bg-[#1B263B] border border-[#243047] font-mono text-xs text-sky-300 flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>{roomCode}</span>
              {copiedCode ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>

            <button
              type="button"
              data-testid="copy-invite-link"
              onClick={async () => {
                const ok = await copyTextToClipboard(inviteUrl);
                if (ok) {
                  setManualCopyText(null);
                  setCopiedInvite(true);
                  setTimeout(() => setCopiedInvite(false), 1800);
                } else {
                  setManualCopyText(inviteUrl);
                }
              }}
              className="hidden md:flex px-2.5 py-1 rounded-md bg-[#131B2B] hover:bg-[#1B263B] border border-[#243047] text-xs text-slate-200 items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedInvite ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-400" />
              )}
              <span>{copiedInvite ? 'Copied Link' : 'Copy Invite Link'}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-4 shrink-0 text-xs">
          <div className="hidden md:flex items-center gap-2 text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>E2EE</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-300">
              {cryptoCtx?.fingerprint.slice(0, 11) ?? '...'}
            </span>
          </div>

          <div
            data-testid="participant-counter"
            className="flex items-center gap-1.5 text-slate-300 tabular-nums"
          >
            <Users className="w-4 h-4 text-slate-400" />
            <span>{participants.length} / 10</span>
          </div>

          <button
            type="button"
            onClick={() => onLeave()}
            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Leave
          </button>
        </div>
      </header>

      {/* Main Content + Side Drawer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <main className="flex-1 flex flex-col min-w-0 p-4 lg:p-5 overflow-y-auto">
          {manualCopyText && (
            <div className="mb-3 px-3 py-2 rounded-lg bg-[#131B2B] border border-sky-400/40 text-xs text-slate-200 flex items-center gap-3">
              <span className="text-slate-400 shrink-0">Copy manually:</span>
              <input
                type="text"
                readOnly
                value={manualCopyText}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="Copy room code or link"
                className="flex-1 min-w-0 px-2.5 py-1 rounded bg-[#090D14] border border-[#243047] font-mono text-xs text-sky-300 select-all"
              />
              <button
                type="button"
                onClick={() => setManualCopyText(null)}
                className="text-slate-400 hover:text-white underline cursor-pointer shrink-0"
              >
                Close
              </button>
            </div>
          )}

          {shareError && (
            <div className="mb-3 px-4 py-2.5 rounded-lg bg-amber-950/50 border border-amber-500/40 text-amber-200 text-xs flex items-center justify-between gap-3">
              <span>{shareError}</span>
              <button
                type="button"
                onClick={() => setShareError(null)}
                className="text-amber-300 hover:text-white underline cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {!connected && (
            <div className="mb-3 px-4 py-2 rounded-lg bg-[#131B2B] border border-[#243047] text-xs text-slate-300">
              Connecting to encrypted signaling relay...
            </div>
          )}

          {activeSharer ? (
            <div className="flex-1 flex flex-col gap-4 min-h-0">
              <div className="flex-1 min-h-0">
                <ScreenShareStage
                  sharerName={activeSharer.name}
                  isSharer={isSharer}
                  isController={isController}
                  isRequestPending={isRequestPending}
                  controllerName={activeController?.name ?? null}
                  screenStream={remoteScreenStream}
                  isInteractiveCanvasMode={isInteractiveCanvasMode}
                  interactiveCanvasRef={interactiveCanvasRef}
                  incomingRequest={incomingControlRequest}
                  remoteCursor={remoteCursor}
                  onRequestControl={requestRemoteControl}
                  onRespondControl={respondRemoteControl}
                  onRevokeControl={revokeRemoteControl}
                  onSendControlEvent={sendRemoteControlEvent}
                  onStopScreenShare={stopScreenShare}
                  onClearInteractiveCanvas={drawInteractiveCanvasWelcome}
                />
              </div>

              {/* Participant Strip below Screen Share */}
              <div className="h-28 shrink-0 flex items-stretch gap-3 overflow-x-auto pb-1">
                {participants.map((p) => {
                  const isSelf = p.id === selfId;
                  const stream = isSelf ? localStream : remoteStreams.get(p.id) ?? null;
                  return (
                    <div key={p.id} className="w-56 shrink-0">
                      <VideoTile
                        participant={p}
                        stream={stream}
                        isSelf={isSelf}
                        isController={room?.remoteControllerId === p.id}
                        compact
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className={`w-full my-auto grid gap-4 ${gridColsClass}`}>
              {participants.map((p) => {
                const isSelf = p.id === selfId;
                const stream = isSelf ? localStream : remoteStreams.get(p.id) ?? null;
                return (
                  <VideoTile
                    key={p.id}
                    participant={p}
                    stream={stream}
                    isSelf={isSelf}
                    isController={room?.remoteControllerId === p.id}
                  />
                );
              })}
            </div>
          )}
        </main>

        <SideDrawer
          open={drawerOpen}
          activeTab={drawerTab}
          onChangeTab={setDrawerTab}
          onClose={() => setDrawerOpen(false)}
          room={room}
          selfId={selfId}
          fingerprint={cryptoCtx?.fingerprint ?? ''}
          inviteUrl={inviteUrl}
          messages={messages}
          files={files}
          onSendMessage={sendChatMessage}
          onSendFile={sendFile}
        />
      </div>

      {/* Bottom Control Dock */}
      <footer className="h-16 sm:h-18 shrink-0 px-3 sm:px-4 lg:px-6 border-t border-[#1E293B] bg-[#0D121D] flex items-center justify-between gap-2 sm:gap-4">
        <div className="hidden sm:flex items-center gap-3 text-xs text-slate-400">
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoPipOnLeave}
              onChange={(e) => setAutoPipOnLeave(e.target.checked)}
              className="rounded border-slate-600 bg-[#131B2B] text-sky-400 focus:ring-sky-400"
            />
            <span>Auto PiP on tab switch</span>
          </label>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2.5">
          <button
            type="button"
            onClick={onToggleMic}
            aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
            className={`h-10 px-3 sm:h-11 sm:px-4 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              micOn
                ? 'bg-[#151E30] border-[#26334D] text-slate-100 hover:bg-[#1C2840]'
                : 'bg-rose-500/20 border-rose-500/40 text-rose-200 hover:bg-rose-500/30'
            }`}
          >
            {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            <span className="hidden md:inline">{micOn ? 'Mute' : 'Unmute'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleCam}
            aria-label={camOn ? 'Turn off camera' : 'Turn on camera'}
            className={`h-10 px-3 sm:h-11 sm:px-4 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              camOn
                ? 'bg-[#151E30] border-[#26334D] text-slate-100 hover:bg-[#1C2840]'
                : 'bg-rose-500/20 border-rose-500/40 text-rose-200 hover:bg-rose-500/30'
            }`}
          >
            {camOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
            <span className="hidden md:inline">{camOn ? 'Stop Video' : 'Start Video'}</span>
          </button>

          {/* Screen Share Trigger with Display vs Interactive Canvas choice */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                if (screenSharing) {
                  stopScreenShare();
                } else {
                  setShareMenuOpen((v) => !v);
                }
              }}
              aria-label={screenSharing ? 'Stop sharing screen' : 'Share screen'}
              className={`h-10 px-3 sm:h-11 sm:px-4 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                screenSharing
                  ? 'bg-sky-400 border-sky-300 text-slate-950 font-semibold'
                  : 'bg-[#151E30] border-[#26334D] text-slate-100 hover:bg-[#1C2840]'
              }`}
            >
              {screenSharing ? <MonitorOff className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
              <span className="hidden md:inline">{screenSharing ? 'Stop Share' : 'Share Screen'}</span>
            </button>

            {shareMenuOpen && !screenSharing && (
              <div
                role="menu"
                className="absolute bottom-13 left-1/2 -translate-x-1/2 w-64 p-1.5 rounded-xl bg-[#131B2B] border border-[#2A3752] shadow-2xl z-50 space-y-1"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={startDisplayShare}
                  className="w-full px-3 py-2.5 rounded-lg hover:bg-[#1D283E] text-left flex items-start gap-2.5 cursor-pointer"
                >
                  <Monitor className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-white">Share Screen or Window</div>
                    <div className="text-[11px] text-slate-400">Native browser display capture</div>
                  </div>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={startInteractiveCanvasShare}
                  className="w-full px-3 py-2.5 rounded-lg hover:bg-[#1D283E] text-left flex items-start gap-2.5 cursor-pointer"
                >
                  <PenTool className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-white">Share Interactive Canvas</div>
                    <div className="text-[11px] text-slate-400">Live board with remote clicks</div>
                  </div>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setMiniPlayerOpen((prev) => !prev);
              pipTriggerRef.current?.().catch(() => {});
            }}
            aria-label="Toggle Picture-in-Picture"
            className={`h-10 px-3 sm:h-11 sm:px-4 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              miniPlayerOpen
                ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                : 'bg-[#151E30] border-[#26334D] text-slate-100 hover:bg-[#1C2840]'
            }`}
          >
            <PictureInPicture2 className="w-4 h-4" />
            <span className="hidden md:inline">PiP</span>
          </button>

          <button
            type="button"
            onClick={() => onLeave()}
            aria-label="Leave meeting"
            className="h-10 px-3 sm:h-11 sm:px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <PhoneOff className="w-4 h-4" />
            <span className="hidden md:inline">Leave</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (drawerOpen && drawerTab === 'chat') {
                setDrawerOpen(false);
              } else {
                setDrawerTab('chat');
                setDrawerOpen(true);
              }
            }}
            aria-label="Toggle chat drawer"
            className="h-10 px-2.5 sm:px-3 rounded-lg bg-[#151E30] hover:bg-[#1C2840] border border-[#26334D] text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <MessageSquare className="w-4 h-4" />
            <span className="hidden lg:inline">Chat</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (drawerOpen && drawerTab === 'files') {
                setDrawerOpen(false);
              } else {
                setDrawerTab('files');
                setDrawerOpen(true);
              }
            }}
            aria-label="Toggle files drawer"
            className="hidden sm:flex h-10 px-3 rounded-lg bg-[#151E30] hover:bg-[#1C2840] border border-[#26334D] text-xs font-medium text-slate-200 items-center gap-1.5 cursor-pointer"
          >
            <Paperclip className="w-4 h-4" />
            <span className="hidden lg:inline">Files</span>
          </button>
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-label="Toggle side panel"
            className="hidden sm:flex h-10 w-10 rounded-lg bg-[#151E30] hover:bg-[#1C2840] border border-[#26334D] text-slate-200 items-center justify-center cursor-pointer"
          >
            <PanelRight className="w-4 h-4" />
          </button>
        </div>
      </footer>

      <PictureInPictureManager
        roomCode={roomCode}
        activeStream={pipStream}
        activeLabel={pipLabel}
        participantCount={participants.length}
        autoPipOnLeave={autoPipOnLeave}
        micOn={micOn}
        miniPlayerOpen={miniPlayerOpen}
        onCloseMiniPlayer={() => setMiniPlayerOpen(false)}
        onToggleMic={onToggleMic}
        onLeaveRoom={() => onLeave()}
        exposeTrigger={(fn) => {
          pipTriggerRef.current = fn;
        }}
      />
    </div>
  );
};
