import React, { useEffect, useRef } from 'react';
import { Mic, MicOff, Monitor, MousePointer2, VideoOff } from 'lucide-react';
import type { ParticipantInfo } from '../shared/types.ts';

interface VideoTileProps {
  participant: ParticipantInfo;
  stream: MediaStream | null;
  isSelf: boolean;
  isController: boolean;
  compact?: boolean;
}

export const VideoTile: React.FC<VideoTileProps> = ({
  participant,
  stream,
  isSelf,
  isController,
  compact = false,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoReady, setVideoReady] = React.useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      setVideoReady(false);
      el.srcObject = stream;
      if (stream) {
        el.play().catch(() => {});
      }
    }
  }, [stream]);

  const initials =
    participant.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? '')
      .join('') || 'U';

  const hasVideo = Boolean(stream && stream.getVideoTracks().length > 0 && participant.camOn);

  return (
    <div
      data-testid={`video-tile-${participant.id}`}
      className={`relative w-full h-full overflow-hidden rounded-xl bg-[#111827] border transition-colors ${
        participant.screenSharing
          ? 'border-sky-400/60'
          : isController
            ? 'border-emerald-400/60'
            : 'border-[#1E293B]'
      } ${compact ? 'min-h-[108px]' : 'aspect-video'}`}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isSelf}
        onLoadedData={() => setVideoReady(true)}
        className={`w-full h-full object-cover ${hasVideo && videoReady ? 'opacity-100' : 'opacity-0'}`}
      />

      {(!hasVideo || !videoReady) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0F1624] gap-2">
          <div className="w-14 h-14 rounded-full bg-[#1C273C] border border-[#2D3C56] flex items-center justify-center text-base font-semibold text-slate-100 font-display">
            {initials}
          </div>
          {!participant.camOn && (
            <span className="text-xs text-slate-400 flex items-center gap-1">
              <VideoOff className="w-3.5 h-3.5" />
              Camera off
            </span>
          )}
        </div>
      )}

      {/* Bottom Scrim Metadata */}
      <div className="absolute inset-x-0 bottom-0 px-3 py-2.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-1.5 text-xs font-medium text-white">
          <span className="truncate">{participant.name}</span>
          {isSelf && <span className="text-slate-300 shrink-0">(You)</span>}
          {!compact && participant.role === 'host' && (
            <span className="text-sky-300 shrink-0">· Host</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {participant.screenSharing && (
            <span
              title="Sharing screen"
              className="w-6 h-6 rounded-md bg-sky-500/20 border border-sky-400/40 text-sky-300 flex items-center justify-center"
            >
              <Monitor className="w-3.5 h-3.5" />
            </span>
          )}
          {isController && (
            <span
              title="Controlling mouse"
              className="w-6 h-6 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 flex items-center justify-center"
            >
              <MousePointer2 className="w-3.5 h-3.5" />
            </span>
          )}
          <span
            title={participant.micOn ? 'Microphone on' : 'Microphone muted'}
            className={`w-6 h-6 rounded-md flex items-center justify-center border ${
              participant.micOn
                ? 'bg-black/40 border-white/10 text-slate-200'
                : 'bg-rose-500/20 border-rose-500/40 text-rose-300'
            }`}
          >
            {participant.micOn ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
          </span>
        </div>
      </div>
    </div>
  );
};
