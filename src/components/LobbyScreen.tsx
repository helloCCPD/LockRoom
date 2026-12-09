import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Copy,
  Check,
  KeyRound,
  Lock,
  Mic,
  MicOff,
  Plus,
  ShieldCheck,
  Sparkles,
  Video,
  VideoOff,
} from 'lucide-react';
import { normalizeRoomCode, sanitizeDisplayName } from '../shared/roomLogic.ts';
import { copyTextToClipboard } from '../utils/clipboard.ts';

interface LobbyScreenProps {
  initialCode?: string;
  initialSecret?: string;
  initialName?: string;
  localStream: MediaStream | null;
  isSimulatedVideo: boolean;
  useVirtualCam: boolean;
  micOn: boolean;
  camOn: boolean;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onToggleVirtualCam: () => void;
  onCreateRoom: (name: string) => Promise<void>;
  onJoinRoom: (params: { code: string; secret: string; name: string }) => Promise<void>;
  externalError?: string | null;
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  initialCode = '',
  initialSecret = '',
  initialName = '',
  localStream,
  isSimulatedVideo,
  useVirtualCam,
  micOn,
  camOn,
  onToggleMic,
  onToggleCam,
  onToggleVirtualCam,
  onCreateRoom,
  onJoinRoom,
  externalError,
}) => {
  const [name, setName] = useState(initialName);
  const [joinCode, setJoinCode] = useState(initialCode);
  const [joinSecret, setJoinSecret] = useState(initialSecret);
  const [showKeyInput, setShowKeyInput] = useState(Boolean(initialSecret));
  const [submitting, setSubmitting] = useState<'create' | 'join' | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [copiedHelp, setCopiedHelp] = useState(false);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (previewVideoRef.current && localStream) {
      previewVideoRef.current.srcObject = localStream;
    }
  }, [localStream]);

  useEffect(() => {
    if (initialCode) setJoinCode(initialCode);
  }, [initialCode]);

  useEffect(() => {
    if (initialSecret) {
      setJoinSecret(initialSecret);
      setShowKeyInput(true);
    }
  }, [initialSecret]);

  const activeError = localError || externalError;

  const handlePasteOrTypeCode = (raw: string) => {
    setLocalError(null);
    // Support pasting full invite URL containing /room/CODE#key=SECRET
    try {
      if (raw.includes('http://') || raw.includes('https://') || raw.includes('/room/')) {
        const url = new URL(raw.startsWith('http') ? raw : `https://lockroom.local${raw.startsWith('/') ? '' : '/'}${raw}`);
        const match = url.pathname.match(/\/room\/([A-Za-z0-9-]+)/);
        const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
        const extractedSecret = hashParams.get('key');
        if (match?.[1]) {
          setJoinCode(match[1].toUpperCase());
        }
        if (extractedSecret) {
          setJoinSecret(extractedSecret);
          setShowKeyInput(true);
        }
        return;
      }
    } catch {
      // Treat as raw code
    }
    setJoinCode(raw.toUpperCase());
  };

  const handleCreate = async () => {
    setLocalError(null);
    const validName = sanitizeDisplayName(name);
    if (!validName) {
      setLocalError('Enter your display name (1–36 characters) before creating a room.');
      return;
    }
    setSubmitting('create');
    try {
      await onCreateRoom(validName);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to create room.');
    } finally {
      setSubmitting(null);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const validName = sanitizeDisplayName(name);
    if (!validName) {
      setLocalError('Enter your display name (1–36 characters) to join.');
      return;
    }
    const normalized = normalizeRoomCode(joinCode);
    if (!normalized) {
      setLocalError('Enter a valid 8-character room code (example: K7M4-P9X2).');
      return;
    }
    const secretToUse = joinSecret.trim();
    setSubmitting('join');
    try {
      await onJoinRoom({
        code: normalized,
        secret: secretToUse,
        name: validName,
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to join room.');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 clean zones */}
      <header className="border-b border-[#1E293B] bg-[#0B0F17]/95 backdrop-blur-sm">
        <div className="max-w-[1240px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            className="text-lg font-bold tracking-tight text-white font-display whitespace-nowrap shrink-0 flex items-center gap-2.5"
          >
            <span className="w-7 h-7 rounded-md bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-400">
              <Lock className="w-4 h-4" />
            </span>
            <span>LockRoom</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-400">
            <a href="#preview" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Device Check
            </a>
            <a href="#security" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Encryption
            </a>
            <a href="#capabilities" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
              Capabilities
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleCreate}
              disabled={submitting !== null}
              className="px-4 py-2 text-sm font-semibold text-slate-950 bg-sky-400 hover:bg-sky-300 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {submitting === 'create' ? 'Creating...' : 'Start Room'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1240px] w-full mx-auto px-6 py-10 lg:py-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Column: Camera Pre-flight Preview */}
          <section id="preview" className="lg:col-span-7 flex flex-col justify-between bg-[#111827] border border-[#1E293B] rounded-xl p-6">
            <div>
              <div className="flex items-center justify-between gap-4 mb-4">
                <div>
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white text-balance">
                    Instant encrypted rooms, shared by code.
                  </h1>
                  <p className="text-sm text-slate-400 mt-1.5">
                    Up to 10 participants · AES-256-GCM chat &amp; files · Screen share with mouse handoff
                  </p>
                </div>
              </div>

              <div className="relative aspect-video w-full rounded-lg overflow-hidden bg-[#090D14] border border-[#1E293B]">
                <video
                  ref={previewVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover transition-opacity duration-200 ${
                    camOn ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                {!camOn && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0D131F] text-slate-400 gap-3">
                    <div className="w-16 h-16 rounded-full bg-[#182235] border border-slate-700 flex items-center justify-center text-slate-300">
                      <VideoOff className="w-7 h-7" />
                    </div>
                    <span className="text-sm font-medium text-slate-300">Camera muted</span>
                  </div>
                )}

                <div className="absolute inset-x-0 bottom-0 p-3 sm:p-4 bg-gradient-to-t from-black/85 via-black/40 to-transparent flex flex-wrap items-center justify-between gap-2 sm:gap-4">
                  <div className="text-xs text-slate-300 truncate min-w-0">
                    {useVirtualCam || isSimulatedVideo
                      ? 'Virtual studio feed active'
                      : 'Local camera ready'}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={onToggleMic}
                      aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
                      className={`h-9 sm:h-10 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                        micOn
                          ? 'bg-[#172033] border-slate-700 text-slate-100 hover:bg-[#1E293B]'
                          : 'bg-rose-500/15 border-rose-500/40 text-rose-300 hover:bg-rose-500/25'
                      }`}
                    >
                      {micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                      <span>{micOn ? 'Mic On' : 'Mic Off'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onToggleCam}
                      aria-label={camOn ? 'Turn camera off' : 'Turn camera on'}
                      className={`h-9 sm:h-10 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                        camOn
                          ? 'bg-[#172033] border-slate-700 text-slate-100 hover:bg-[#1E293B]'
                          : 'bg-rose-500/15 border-rose-500/40 text-rose-300 hover:bg-rose-500/25'
                      }`}
                    >
                      {camOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                      <span>{camOn ? 'Cam On' : 'Cam Off'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={onToggleVirtualCam}
                      aria-label={useVirtualCam ? 'Switch to hardware camera' : 'Switch to virtual studio camera'}
                      className={`h-9 sm:h-10 px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                        useVirtualCam
                          ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                          : 'bg-[#172033] border-slate-700 text-slate-200 hover:bg-[#1E293B]'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{useVirtualCam ? 'Virtual On' : 'Virtual Cam'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div id="capabilities" className="grid grid-cols-3 gap-4 pt-5 mt-5 border-t border-[#1E293B] text-xs text-slate-400">
              <div>
                <div className="font-semibold text-slate-200 mb-0.5 tabular-nums">10 Participants</div>
                <div>Peer-to-peer WebRTC mesh per room</div>
              </div>
              <div>
                <div className="font-semibold text-slate-200 mb-0.5">Mouse Control</div>
                <div>Request &amp; approve remote pointer access</div>
              </div>
              <div>
                <div className="font-semibold text-slate-200 mb-0.5">Auto PiP</div>
                <div>Floating view when leaving the tab</div>
              </div>
            </div>
          </section>

          {/* Right Column: Create or Join by Code */}
          <section className="lg:col-span-5 bg-[#111827] border border-[#1E293B] rounded-xl p-6 flex flex-col justify-between">
            <div className="space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-white">Enter Meeting</h2>
                <p className="text-sm text-slate-400 mt-1">
                  Start a new room and share the code, or enter a code from someone else.
                </p>
              </div>

              {activeError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-lg bg-rose-950/50 border border-rose-500/40 text-rose-200 text-sm"
                >
                  {activeError}
                </div>
              )}

              <div>
                <label htmlFor="display-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Your Display Name
                </label>
                <input
                  id="display-name"
                  type="text"
                  maxLength={36}
                  value={name}
                  onChange={(e) => {
                    setLocalError(null);
                    setName(e.target.value);
                  }}
                  placeholder="Alex Rivera"
                  className="w-full h-11 px-3.5 rounded-lg bg-[#090D14] border border-[#263246] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400 text-sm"
                />
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleCreate}
                  disabled={submitting !== null}
                  className="w-full h-11 px-4 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-60 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{submitting === 'create' ? 'Generating Room Code...' : 'Create New Room'}</span>
                </button>
              </div>

              <div className="relative flex items-center py-1">
                <div className="flex-grow border-t border-[#1E293B]" />
                <span className="shrink mx-3 text-xs text-slate-500">or join with a room code</span>
                <div className="flex-grow border-t border-[#1E293B]" />
              </div>

              <form onSubmit={handleJoin} className="space-y-4">
                <div>
                  <label htmlFor="room-code-input" className="block text-xs font-medium text-slate-300 mb-1.5">
                    Room Code or Invite Link
                  </label>
                  <input
                    id="room-code-input"
                    type="text"
                    value={joinCode}
                    onChange={(e) => handlePasteOrTypeCode(e.target.value)}
                    placeholder="K7M4-P9X2"
                    className="w-full h-11 px-3.5 rounded-lg bg-[#090D14] border border-[#263246] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400 font-mono text-sm tracking-wider uppercase"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="e2ee-key-input" className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                      <span>Encryption Key (auto-synced with room code)</span>
                    </label>
                    {!showKeyInput && (
                      <button
                        type="button"
                        onClick={() => setShowKeyInput(true)}
                        className="text-xs text-sky-400 hover:text-sky-300 cursor-pointer"
                      >
                        Enter key
                      </button>
                    )}
                  </div>
                  {showKeyInput && (
                    <input
                      id="e2ee-key-input"
                      type="text"
                      value={joinSecret}
                      onChange={(e) => setJoinSecret(e.target.value)}
                      placeholder="Optional — auto-exchanged via ECDH when joining by code"
                      className="w-full h-10 px-3.5 rounded-lg bg-[#090D14] border border-[#263246] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-sky-400 font-mono text-xs"
                    />
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting !== null}
                  className="w-full h-11 px-4 rounded-lg bg-[#1A2436] hover:bg-[#222F47] border border-[#2D3C56] disabled:opacity-60 text-white font-medium text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>{submitting === 'join' ? 'Joining Room...' : 'Join Room'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </div>

            <div id="security" className="mt-6 pt-5 border-t border-[#1E293B] flex items-start gap-3 text-xs text-slate-400">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="flex-1">
                <span className="text-slate-200 font-medium">Zero-knowledge room relay.</span>{' '}
                The encryption key stays in the URL hash fragment and never touches the signaling server.
              </div>
              <button
                type="button"
                aria-label="Copy sample room link format"
                onClick={async () => {
                  const ok = await copyTextToClipboard(`${window.location.origin}/room/K7M4-P9X2#key=secret`);
                  if (ok) {
                    setCopiedHelp(true);
                    setTimeout(() => setCopiedHelp(false), 1800);
                  }
                }}
                className="text-slate-400 hover:text-white p-1 rounded cursor-pointer"
              >
                {copiedHelp ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
