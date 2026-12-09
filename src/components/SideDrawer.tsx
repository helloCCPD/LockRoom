import React, { useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Lock,
  MessageSquare,
  Paperclip,
  Send,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  DecryptedChatMessage,
  ParticipantInfo,
  RoomSnapshot,
  SharedFileItem,
} from '../shared/types.ts';
import { copyTextToClipboard } from '../utils/clipboard.ts';

type DrawerTab = 'chat' | 'files' | 'people';

interface SideDrawerProps {
  open: boolean;
  activeTab: DrawerTab;
  onChangeTab: (tab: DrawerTab) => void;
  onClose: () => void;
  room: RoomSnapshot | null;
  selfId: string | null;
  fingerprint: string;
  inviteUrl: string;
  messages: DecryptedChatMessage[];
  files: SharedFileItem[];
  onSendMessage: (text: string) => Promise<void>;
  onSendFile: (file: File) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const SideDrawer: React.FC<SideDrawerProps> = ({
  open,
  activeTab,
  onChangeTab,
  onClose,
  room,
  selfId,
  fingerprint,
  inviteUrl,
  messages,
  files,
  onSendMessage,
  onSendFile,
}) => {
  const [draft, setDraft] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [showManualInvite, setShowManualInvite] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleSubmitChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    await onSendMessage(text);
  };

  const handleFilePick = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setFileError(null);
    for (const file of Array.from(fileList)) {
      try {
        await onSendFile(file);
      } catch (err) {
        setFileError(err instanceof Error ? err.message : 'Failed to encrypt and send file.');
      }
    }
  };

  const participants: ParticipantInfo[] = room?.participants ?? [];

  return (
    <aside
      aria-label="Meeting sidebar"
      className="fixed inset-y-0 right-0 z-30 w-full sm:w-[360px] lg:static lg:w-[360px] shrink-0 bg-[#111827] border-l border-[#1E293B] flex flex-col"
    >
      {/* Tab Header */}
      <div className="px-4 h-14 border-b border-[#1E293B] flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 p-1 bg-[#0B0F17] rounded-lg border border-[#1E293B]">
          <button
            type="button"
            onClick={() => onChangeTab('chat')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'chat'
                ? 'bg-[#1D283A] text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Chat</span>
            {messages.length > 0 && (
              <span className="tabular-nums text-[11px] text-slate-300">({messages.length})</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('files')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'files'
                ? 'bg-[#1D283A] text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Paperclip className="w-3.5 h-3.5" />
            <span>Files</span>
            {files.length > 0 && (
              <span className="tabular-nums text-[11px] text-slate-300">({files.length})</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onChangeTab('people')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'people'
                ? 'bg-[#1D283A] text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span className="tabular-nums">{participants.length}/10</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close sidebar"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B] lg:hidden cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Chat Tab */}
      {activeTab === 'chat' && (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-4 py-2.5 border-b border-[#1E293B] bg-[#0E1420] flex items-center gap-2 text-xs text-slate-400">
            <Lock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Messages are encrypted end-to-end with AES-256-GCM</span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 px-6">
                <MessageSquare className="w-7 h-7 mb-2 text-slate-600" />
                <p className="text-sm font-medium text-slate-300">No messages yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  Send a message or link—only participants with this room key can read it.
                </p>
              </div>
            ) : (
              messages.map((m) => {
                const isMine = m.senderId === selfId;
                return (
                  <div key={m.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                    <div className="flex items-center gap-2 text-[11px] text-slate-400 mb-1">
                      <span className="font-medium text-slate-300">
                        {isMine ? 'You' : m.senderName}
                      </span>
                      <span className="tabular-nums">{formatTime(m.timestamp)}</span>
                    </div>
                    <div
                      className={`max-w-[85%] px-3.5 py-2 rounded-xl text-sm break-words ${
                        isMine
                          ? 'bg-sky-500/20 border border-sky-400/30 text-slate-100'
                          : 'bg-[#172033] border border-[#243047] text-slate-100'
                      }`}
                    >
                      {m.text}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <form onSubmit={handleSubmitChat} className="p-3 border-t border-[#1E293B] flex items-center gap-2">
            <input
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Write an encrypted message..."
              aria-label="Write an encrypted message"
              className="flex-1 h-10 px-3 rounded-lg bg-[#0B0F17] border border-[#243047] text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
            <button
              type="submit"
              aria-label="Send message"
              disabled={!draft.trim()}
              className="h-10 w-10 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-40 text-slate-950 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Files Tab */}
      {activeTab === 'files' && (
        <div className="flex-1 flex flex-col min-h-0 p-4 gap-4">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFilePick(e.target.files);
              e.target.value = '';
            }}
          />

          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFilePick(e.dataTransfer.files);
            }}
            className="p-4 rounded-xl border border-dashed border-[#2C3A54] bg-[#0D131F] text-center"
          >
            <Upload className="w-5 h-5 text-sky-400 mx-auto mb-2" />
            <p className="text-xs text-slate-300 font-medium">
              Drop files here or browse to encrypt &amp; share
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 mb-3">
              Max 10 MB per file · Encrypted chunk-by-chunk
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3.5 py-1.5 rounded-lg bg-[#1A2436] hover:bg-[#222F47] border border-[#2D3C56] text-xs font-medium text-white cursor-pointer"
            >
              Choose File
            </button>
          </div>

          {fileError && (
            <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs">
              {fileError}
            </div>
          )}

          <div className="flex-1 overflow-y-auto space-y-2.5">
            {files.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Shared files appear here for everyone in the room.
              </div>
            ) : (
              files.map((f) => (
                <div
                  key={f.id}
                  className="p-3 rounded-lg bg-[#172033] border border-[#243047] flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{f.name}</div>
                      <div className="text-[11px] text-slate-400 tabular-nums">
                        {formatBytes(f.size)} · {f.senderId === selfId ? 'You' : f.senderName}
                        {f.status === 'sending' ? ` · ${f.progress}%` : ''}
                      </div>
                    </div>
                  </div>
                  {f.status === 'ready' && f.downloadUrl && (
                    <a
                      href={f.downloadUrl}
                      download={f.name}
                      aria-label={`Download ${f.name}`}
                      className="p-2 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] border border-[#2D3C56] text-sky-300 shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* People & Security Tab */}
      {activeTab === 'people' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          <div className="p-3.5 rounded-xl bg-[#0D131F] border border-[#1E293B] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Room Key Verification</span>
              </span>
              <span className="text-[11px] text-emerald-300">AES-256-GCM</span>
            </div>
            <div className="font-mono text-xs text-slate-200 tracking-wider bg-[#080B12] px-3 py-2 rounded-lg border border-[#1E293B]">
              {fingerprint || 'Deriving key...'}
            </div>
            <button
              type="button"
              onClick={async () => {
                const ok = await copyTextToClipboard(inviteUrl);
                if (ok) {
                  setShowManualInvite(false);
                  setCopiedInvite(true);
                  setTimeout(() => setCopiedInvite(false), 1800);
                } else {
                  setShowManualInvite(true);
                }
              }}
              className="w-full py-2 px-3 rounded-lg bg-[#1A2436] hover:bg-[#222F47] border border-[#2D3C56] text-xs font-medium text-white flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedInvite ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedInvite ? 'Copied Invite Link' : 'Copy Invite Link with Key'}</span>
            </button>
            {showManualInvite && (
              <input
                type="text"
                readOnly
                value={inviteUrl}
                onFocus={(e) => e.currentTarget.select()}
                aria-label="Manual invite link"
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#080B12] border border-sky-400/40 font-mono text-[11px] text-sky-300 select-all"
              />
            )}
            <a
              href="/"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2 px-3 rounded-lg bg-[#131B2B] hover:bg-[#1B263B] border border-[#243047] text-xs font-medium text-slate-200 flex items-center justify-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5 text-sky-400" />
              <span>Open 2nd Tab on This Computer</span>
            </a>
          </div>

          <div>
            <div className="text-xs font-medium text-slate-400 mb-2.5 flex items-center justify-between">
              <span>Participants</span>
              <span className="tabular-nums">{participants.length} of 10</span>
            </div>
            <div className="divide-y divide-[#1E293B] border border-[#1E293B] rounded-xl overflow-hidden bg-[#0D131F]">
              {participants.map((p) => (
                <div key={p.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-100 truncate">
                      {p.name} {p.id === selfId ? '(You)' : ''}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {p.role === 'host' ? 'Host' : 'Participant'}
                      {p.screenSharing ? ' · Sharing screen' : ''}
                      {room?.remoteControllerId === p.id ? ' · Controlling mouse' : ''}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-400 shrink-0">
                    {p.micOn ? 'Mic on' : 'Muted'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
