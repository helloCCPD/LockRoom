import { useCallback, useEffect, useRef, useState } from 'react';
import { LobbyScreen } from './components/LobbyScreen.tsx';
import { MeetingRoom } from './components/MeetingRoom.tsx';
import { normalizeRoomCode } from './shared/roomLogic.ts';
import { generateRoomSecret } from './utils/e2ee.ts';
import { acquireLocalMedia } from './utils/mediaCapture.ts';

interface ActiveSession {
  code: string;
  secret: string;
  hasExplicitSecret: boolean;
  name: string;
  createIfMissing: boolean;
}

function parseRouteFromLocation(): { code: string; secret: string; autostart: boolean } {
  const pathMatch = window.location.pathname.match(/^\/room\/([A-Za-z0-9-]+)/);
  const code = pathMatch?.[1] ? normalizeRoomCode(pathMatch[1]) ?? '' : '';
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const secret = hashParams.get('key') ?? '';
  const queryParams = new URLSearchParams(window.location.search);
  const autostart = queryParams.get('autostart') === '1';
  return { code, secret, autostart };
}

export default function App() {
  const initialRoute = parseRouteFromLocation();

  const [session, setSession] = useState<ActiveSession | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [isSimulatedVideo, setIsSimulatedVideo] = useState(false);
  const [useVirtualCam, setUseVirtualCam] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [lobbyError, setLobbyError] = useState<string | null>(null);

  const cleanupMediaRef = useRef<(() => void) | null>(null);
  const mediaInitPromiseRef = useRef<Promise<void> | null>(null);
  const autostartRanRef = useRef(false);

  const loadLocalMedia = useCallback(
    async (displayName: string, wantMic: boolean, wantCam: boolean, forceVirtual: boolean) => {
      cleanupMediaRef.current?.();
      cleanupMediaRef.current = null;
      const res = await acquireLocalMedia(displayName, wantMic, wantCam, forceVirtual);
      res.stream.getAudioTracks().forEach((t) => {
        t.enabled = wantMic;
      });
      res.stream.getVideoTracks().forEach((t) => {
        t.enabled = wantCam;
      });
      cleanupMediaRef.current = res.cleanup;
      setLocalStream(res.stream);
      setIsSimulatedVideo(res.isSimulatedVideo);
      return res;
    },
    [],
  );

  // Acquire local media once on mount
  useEffect(() => {
    let mounted = true;
    const p = (async () => {
      const res = await acquireLocalMedia('Host', true, true, false);
      if (!mounted) {
        res.cleanup();
        return;
      }
      cleanupMediaRef.current = res.cleanup;
      setLocalStream(res.stream);
      setIsSimulatedVideo(res.isSimulatedVideo);
    })();
    mediaInitPromiseRef.current = p;
    return () => {
      mounted = false;
      cleanupMediaRef.current?.();
    };
  }, []);

  const toggleMic = useCallback(() => {
    setMicOn((prev) => {
      const next = !prev;
      localStream?.getAudioTracks().forEach((t) => {
        t.enabled = next;
      });
      return next;
    });
  }, [localStream]);

  const toggleCam = useCallback(() => {
    setCamOn((prev) => {
      const next = !prev;
      localStream?.getVideoTracks().forEach((t) => {
        t.enabled = next;
      });
      return next;
    });
  }, [localStream]);

  const toggleVirtualCam = useCallback(async () => {
    const nextForceVirtual = !useVirtualCam;
    setUseVirtualCam(nextForceVirtual);
    await loadLocalMedia('You', micOn, camOn, nextForceVirtual);
  }, [useVirtualCam, loadLocalMedia, micOn, camOn]);

  const refreshVirtualAvatarIfNeeded = useCallback(
    async (displayName: string) => {
      if (mediaInitPromiseRef.current) {
        await mediaInitPromiseRef.current.catch(() => {});
      }
      if (!localStream || isSimulatedVideo || useVirtualCam) {
        await loadLocalMedia(displayName, micOn, camOn, useVirtualCam);
      }
    },
    [camOn, isSimulatedVideo, loadLocalMedia, localStream, micOn, useVirtualCam],
  );

  const handleCreateRoom = useCallback(
    async (displayName: string) => {
      setLobbyError(null);
      await refreshVirtualAvatarIfNeeded(displayName);
      const res = await fetch('/api/rooms', { method: 'POST' });
      if (!res.ok) {
        throw new Error('Could not reach meeting server to create room.');
      }
      const data = (await res.json()) as { code: string };
      const secret = generateRoomSecret();
      window.history.replaceState(
        null,
        '',
        `/room/${data.code}#key=${encodeURIComponent(secret)}`,
      );
      setSession({
        code: data.code,
        secret,
        hasExplicitSecret: true,
        name: displayName,
        createIfMissing: true,
      });
    },
    [refreshVirtualAvatarIfNeeded],
  );

  const handleJoinRoom = useCallback(
    async (params: { code: string; secret: string; name: string }) => {
      setLobbyError(null);
      await refreshVirtualAvatarIfNeeded(params.name);
      const checkRes = await fetch(`/api/rooms/${encodeURIComponent(params.code)}`, {
        cache: 'no-store',
      });
      if (checkRes.ok) {
        const info = (await checkRes.json()) as {
          exists: boolean;
          participantCount: number;
          maxParticipants: number;
        };
        if (!info.exists) {
          throw new Error(`No active meeting found for code ${params.code}.`);
        }
        if (info.participantCount >= info.maxParticipants) {
          throw new Error(
            `Room ${params.code} is full (${info.participantCount}/${info.maxParticipants} participants).`,
          );
        }
      }

      const explicit = Boolean(params.secret.trim());
      window.history.replaceState(
        null,
        '',
        explicit
          ? `/room/${params.code}#key=${encodeURIComponent(params.secret)}`
          : `/room/${params.code}`,
      );
      setSession({
        code: params.code,
        secret: params.secret,
        hasExplicitSecret: explicit,
        name: params.name,
        createIfMissing: false,
      });
    },
    [refreshVirtualAvatarIfNeeded],
  );

  // Support ?autostart=1 for automated testing / quick room launch
  useEffect(() => {
    if (autostartRanRef.current || !initialRoute.autostart || session) return;
    autostartRanRef.current = true;
    handleCreateRoom('Host User').catch(() => {});
  }, [handleCreateRoom, initialRoute.autostart, session]);

  const handleLeaveRoom = useCallback((errorMessage?: string) => {
    setSession(null);
    window.history.replaceState(null, '', '/');
    if (errorMessage) {
      setLobbyError(errorMessage);
    }
  }, []);

  if (session) {
    return (
      <MeetingRoom
        roomCode={session.code}
        roomSecret={session.secret}
        hasExplicitSecret={session.hasExplicitSecret}
        displayName={session.name}
        localStream={localStream}
        micOn={micOn}
        camOn={camOn}
        createIfMissing={session.createIfMissing}
        onSecretResolved={(resolvedSecret) => {
          window.history.replaceState(
            null,
            '',
            `/room/${session.code}#key=${encodeURIComponent(resolvedSecret)}`,
          );
        }}
        onToggleMic={toggleMic}
        onToggleCam={toggleCam}
        onLeave={handleLeaveRoom}
      />
    );
  }

  return (
    <LobbyScreen
      initialCode={initialRoute.code}
      initialSecret={initialRoute.secret}
      localStream={localStream}
      isSimulatedVideo={isSimulatedVideo}
      useVirtualCam={useVirtualCam}
      micOn={micOn}
      camOn={camOn}
      onToggleMic={toggleMic}
      onToggleCam={toggleCam}
      onToggleVirtualCam={toggleVirtualCam}
      onCreateRoom={handleCreateRoom}
      onJoinRoom={handleJoinRoom}
      externalError={lobbyError}
    />
  );
}
