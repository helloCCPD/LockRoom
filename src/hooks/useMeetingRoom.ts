import { useCallback, useEffect, useRef, useState } from 'react';
import {
  decryptBytes,
  decryptJson,
  deriveRoomCrypto,
  encryptBytes,
  encryptJson,
  generateEcdhKeyPair,
  unwrapRoomSecretFromPeer,
  wrapRoomSecretForPeer,
  type EphemeralEcdhPair,
  type RoomCryptoContext,
} from '../utils/e2ee.ts';
import type {
  ClientSignalMessage,
  DecryptedChatMessage,
  EncryptedEnvelope,
  RemoteControlEvent,
  RoomSnapshot,
  ServerSignalMessage,
  SharedFileItem,
} from '../shared/types.ts';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const FILE_CHUNK_BYTES = 48 * 1024; // 48KB per encrypted chunk
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10MB cap

export interface RemoteCursorState {
  controllerId: string;
  controllerName: string;
  x: number;
  y: number;
  active: boolean;
  lastClick?: { x: number; y: number; button: 'left' | 'right' | 'double'; id: number };
}

export interface IncomingFileBuffer {
  id: string;
  senderId: string;
  senderName: string;
  name: string;
  size: number;
  mimeType: string;
  totalChunks: number;
  receivedChunks: Map<number, Uint8Array>;
  timestamp: number;
}

export interface UseMeetingRoomOptions {
  roomCode: string;
  roomSecret: string;
  hasExplicitSecret: boolean;
  displayName: string;
  localStream: MediaStream | null;
  screenStream: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  screenSharing: boolean;
  createIfMissing?: boolean;
  onSecretResolved?: (secret: string) => void;
  onJoinError?: (message: string, code: string) => void;
  onRemoteControlInput?: (event: RemoteControlEvent, senderName: string) => void;
}

export function useMeetingRoom(options: UseMeetingRoomOptions) {
  const {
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
    onJoinError,
    onRemoteControlInput,
  } = options;

  const [connected, setConnected] = useState(false);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [cryptoCtx, setCryptoCtx] = useState<RoomCryptoContext | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Map<string, MediaStream>>(new Map());
  const [messages, setMessages] = useState<DecryptedChatMessage[]>([]);
  const [files, setFiles] = useState<SharedFileItem[]>([]);
  const [incomingControlRequest, setIncomingControlRequest] = useState<{
    requesterId: string;
    requesterName: string;
  } | null>(null);
  const [remoteCursor, setRemoteCursor] = useState<RemoteCursorState | null>(null);
  const [e2eeMediaSupported, setE2eeMediaSupported] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const selfIdRef = useRef<string | null>(null);
  const roomRef = useRef<RoomSnapshot | null>(null);
  const cryptoRef = useRef<RoomCryptoContext | null>(null);
  const hasVerifiedKeyRef = useRef<boolean>(hasExplicitSecret);
  const ecdhPairRef = useRef<EphemeralEcdhPair | null>(null);
  const initialSecretRef = useRef<string>(roomSecret);
  const initialHasExplicitRef = useRef<boolean>(hasExplicitSecret);
  const pendingChatRef = useRef<
    Array<Extract<ServerSignalMessage, { type: 'chat:relay' }>>
  >([]);
  const pendingFilesRef = useRef<
    Array<
      | Extract<ServerSignalMessage, { type: 'file:announce' }>
      | Extract<ServerSignalMessage, { type: 'file:chunk' }>
    >
  >([]);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const dataChannelsRef = useRef<Map<string, RTCDataChannel>>(new Map());
  const incomingFilesRef = useRef<Map<string, IncomingFileBuffer>>(new Map());
  const micOnRef = useRef<boolean>(micOn);
  const camOnRef = useRef<boolean>(camOn);
  const screenSharingRef = useRef<boolean>(screenSharing);
  const createIfMissingRef = useRef<boolean>(Boolean(createIfMissing));
  const localStreamRef = useRef<MediaStream | null>(localStream);
  const screenStreamRef = useRef<MediaStream | null>(screenStream);
  const activeScreenTracksRef = useRef<Map<string, RTCRtpSender[]>>(new Map());
  const onSecretResolvedRef = useRef(onSecretResolved);
  const onJoinErrorRef = useRef(onJoinError);
  const onRemoteControlInputRef = useRef(onRemoteControlInput);
  const clickSeqRef = useRef(0);

  micOnRef.current = micOn;
  camOnRef.current = camOn;
  screenSharingRef.current = screenSharing;
  createIfMissingRef.current = Boolean(createIfMissing);
  localStreamRef.current = localStream;
  screenStreamRef.current = screenStream;
  onSecretResolvedRef.current = onSecretResolved;
  onJoinErrorRef.current = onJoinError;
  onRemoteControlInputRef.current = onRemoteControlInput;

  // Detect WebRTC Insertable Streams support once
  useEffect(() => {
    const supported =
      typeof RTCRtpSender !== 'undefined' &&
      'createEncodedStreams' in RTCRtpSender.prototype;
    setE2eeMediaSupported(Boolean(supported));
  }, []);

  const sendWs = useCallback((msg: ClientSignalMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  const attachEncodedSenderTransform = useCallback(
    (_sender: RTCRtpSender) => {
      // Standard WebRTC DTLS-SRTP protects media streams across peers cleanly
    },
    [],
  );

  const attachEncodedReceiverTransform = useCallback(
    (_receiver: RTCRtpReceiver) => {
      // Standard WebRTC DTLS-SRTP protects media streams across peers cleanly
    },
    [],
  );

  const wireDataChannel = useCallback((peerId: string, dc: RTCDataChannel) => {
    dataChannelsRef.current.set(peerId, dc);
    dc.onmessage = async (event) => {
      const ctx = cryptoRef.current;
      if (!ctx) return;
      try {
        const parsed = JSON.parse(event.data as string) as {
          kind: 'control:input';
          envelope: EncryptedEnvelope;
        };
        if (parsed.kind === 'control:input') {
          const snapshot = roomRef.current;
          if (!snapshot || snapshot.remoteControllerId !== peerId) return;
          const evt = await decryptJson<RemoteControlEvent>(ctx.aesKey, parsed.envelope);
          const controller = snapshot.participants.find((p) => p.id === peerId);
          handleDecryptedControlInput(peerId, controller?.name ?? 'Participant', evt);
        }
      } catch {
        // Ignore malformed data channel packet
      }
    };
    dc.onclose = () => {
      if (dataChannelsRef.current.get(peerId) === dc) {
        dataChannelsRef.current.delete(peerId);
      }
    };
  }, []);

  const handleDecryptedControlInput = (
    controllerId: string,
    controllerName: string,
    evt: RemoteControlEvent,
  ) => {
    if (evt.kind === 'pointer') {
      setRemoteCursor((prev) => ({
        controllerId,
        controllerName,
        x: evt.x,
        y: evt.y,
        active: true,
        lastClick: prev?.lastClick,
      }));
    } else if (evt.kind === 'click') {
      clickSeqRef.current += 1;
      const clickId = clickSeqRef.current;
      setRemoteCursor((prev) => ({
        controllerId,
        controllerName,
        x: evt.x,
        y: evt.y,
        active: true,
        lastClick: { x: evt.x, y: evt.y, button: evt.button, id: clickId },
      }));
    }
    onRemoteControlInputRef.current?.(evt, controllerName);
  };

  const getOrCreatePeer = useCallback(
    (peerId: string, initiator: boolean): RTCPeerConnection => {
      const existing = peersRef.current.get(peerId);
      if (existing) return existing;

      const pcConfig: RTCConfiguration = {
        ...ICE_SERVERS,
      };

      const pc = new RTCPeerConnection(pcConfig);
      peersRef.current.set(peerId, pc);

      // Attach local camera/mic tracks
      const camStream = localStreamRef.current;
      if (camStream) {
        for (const track of camStream.getTracks()) {
          const sender = pc.addTrack(track, camStream);
          attachEncodedSenderTransform(sender);
        }
      }

      // Attach active screen share track if sharing
      const activeScreen = screenStreamRef.current;
      if (activeScreen) {
        const addedScreen: RTCRtpSender[] = [];
        for (const track of activeScreen.getTracks()) {
          const sender = pc.addTrack(track, activeScreen);
          attachEncodedSenderTransform(sender);
          addedScreen.push(sender);
        }
        activeScreenTracksRef.current.set(peerId, addedScreen);
      }

      if (initiator) {
        const dc = pc.createDataChannel('lockroom-e2ee', { ordered: true });
        wireDataChannel(peerId, dc);
      } else {
        pc.ondatachannel = (event) => {
          wireDataChannel(peerId, event.channel);
        };
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs({
            type: 'rtc:ice',
            targetId: peerId,
            candidate: event.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (event) => {
        attachEncodedReceiverTransform(event.receiver);
        const inboundStream = event.streams[0];
        const peerIsSharingScreen = roomRef.current?.screenSharerId === peerId;
        setRemoteStreams((prev) => {
          const next = new Map(prev);
          if (inboundStream) {
            const existingCam = prev.get(peerId);
            const isScreenTrack =
              peerIsSharingScreen &&
              event.track.kind === 'video' &&
              Boolean(existingCam) &&
              existingCam?.id !== inboundStream.id;
            const streamKey = isScreenTrack ? `${peerId}:screen` : peerId;
            // Create a fresh MediaStream wrapper or preserve instance so VideoTile updates reliably
            next.set(streamKey, inboundStream);
          } else {
            const stream = new MediaStream(next.get(peerId)?.getTracks() ?? []);
            if (!stream.getTracks().some((t) => t.id === event.track.id)) {
              stream.addTrack(event.track);
            }
            next.set(peerId, stream);
          }
          return next;
        });

        event.track.onended = () => {
          setRemoteStreams((prev) => {
            const next = new Map(prev);
            const screenKey = `${peerId}:screen`;
            if (next.get(screenKey)?.getTracks().every((t) => t.readyState === 'ended')) {
              next.delete(screenKey);
            }
            return next;
          });
        };
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          peersRef.current.delete(peerId);
          setRemoteStreams((prev) => {
            const next = new Map(prev);
            next.delete(peerId);
            next.delete(`${peerId}:screen`);
            return next;
          });
        }
      };

      if (initiator) {
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            if (pc.localDescription) {
              sendWs({
                type: 'rtc:offer',
                targetId: peerId,
                sdp: pc.localDescription,
              });
            }
          })
          .catch(() => {});
      }

      return pc;
    },
    [attachEncodedReceiverTransform, attachEncodedSenderTransform, sendWs, wireDataChannel],
  );

  // Sync peer connections whenever participants list changes
  const syncPeers = useCallback(
    (snapshot: RoomSnapshot, myId: string) => {
      const activeIds = new Set(snapshot.participants.map((p) => p.id));

      // Remove departed peers
      for (const [peerId, pc] of peersRef.current.entries()) {
        if (!activeIds.has(peerId)) {
          pc.close();
          peersRef.current.delete(peerId);
          pendingIceRef.current.delete(peerId);
          dataChannelsRef.current.delete(peerId);
          setRemoteStreams((prev) => {
            const next = new Map(prev);
            next.delete(peerId);
            next.delete(`${peerId}:screen`);
            return next;
          });
        }
      }

      // Connect to new peers (lexicographically smaller ID initiates)
      for (const participant of snapshot.participants) {
        if (participant.id === myId) continue;
        if (!peersRef.current.has(participant.id)) {
          const shouldInitiate = myId < participant.id;
          getOrCreatePeer(participant.id, shouldInitiate);
        }
      }
    },
    [getOrCreatePeer],
  );

  // Derive E2EE key (or prepare ECDH key exchange) and connect WebSocket
  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    const processChatRelay = async (
      msg: Extract<ServerSignalMessage, { type: 'chat:relay' }>,
      activeCtx: RoomCryptoContext,
    ) => {
      try {
        const decrypted = await decryptJson<{ text: string }>(activeCtx.aesKey, msg.envelope);
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [
            ...prev,
            {
              id: msg.id,
              senderId: msg.senderId,
              senderName: msg.senderName,
              text: decrypted.text,
              timestamp: msg.timestamp,
            },
          ];
        });
      } catch {
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [
            ...prev,
            {
              id: msg.id,
              senderId: msg.senderId,
              senderName: msg.senderName,
              text: '[Encrypted message could not be decrypted with current key]',
              timestamp: msg.timestamp,
            },
          ];
        });
      }
    };

    const processFileAnnounce = async (
      msg: Extract<ServerSignalMessage, { type: 'file:announce' }>,
      activeCtx: RoomCryptoContext,
    ) => {
      try {
        const meta = await decryptJson<{ name: string; size: number; mimeType: string }>(
          activeCtx.aesKey,
          msg.metaEnvelope,
        );
        incomingFilesRef.current.set(msg.id, {
          id: msg.id,
          senderId: msg.senderId,
          senderName: msg.senderName,
          name: meta.name,
          size: meta.size,
          mimeType: meta.mimeType,
          totalChunks: msg.totalChunks,
          receivedChunks: new Map(),
          timestamp: msg.timestamp,
        });
        setFiles((prev) => [
          ...prev,
          {
            id: msg.id,
            senderId: msg.senderId,
            senderName: msg.senderName,
            name: meta.name,
            size: meta.size,
            mimeType: meta.mimeType,
            timestamp: msg.timestamp,
            status: 'sending',
            progress: 0,
          },
        ]);
      } catch {
        // Key mismatch
      }
    };

    const processFileChunk = async (
      msg: Extract<ServerSignalMessage, { type: 'file:chunk' }>,
      activeCtx: RoomCryptoContext,
    ) => {
      const buf = incomingFilesRef.current.get(msg.fileId);
      if (!buf) return;
      try {
        const decryptedChunk = await decryptBytes(activeCtx.aesKey, msg.envelope);
        buf.receivedChunks.set(msg.index, decryptedChunk);
        const pct = Math.round((buf.receivedChunks.size / buf.totalChunks) * 100);

        if (buf.receivedChunks.size >= buf.totalChunks) {
          const ordered = new Uint8Array(buf.size);
          let offset = 0;
          for (let i = 0; i < buf.totalChunks; i++) {
            const chunk = buf.receivedChunks.get(i);
            if (chunk) {
              ordered.set(chunk, offset);
              offset += chunk.byteLength;
            }
          }
          const blob = new Blob([ordered], {
            type: buf.mimeType || 'application/octet-stream',
          });
          const downloadUrl = URL.createObjectURL(blob);
          setFiles((prev) =>
            prev.map((f) =>
              f.id === msg.fileId ? { ...f, status: 'ready', progress: 100, downloadUrl } : f,
            ),
          );
          incomingFilesRef.current.delete(msg.fileId);
        } else {
          setFiles((prev) =>
            prev.map((f) => (f.id === msg.fileId ? { ...f, progress: pct } : f)),
          );
        }
      } catch {
        setFiles((prev) =>
          prev.map((f) => (f.id === msg.fileId ? { ...f, status: 'error' } : f)),
        );
      }
    };

    (async () => {
      ecdhPairRef.current = await generateEcdhKeyPair();
      if (cancelled) return;

      if (initialHasExplicitRef.current && initialSecretRef.current) {
        const ctx = await deriveRoomCrypto(initialSecretRef.current);
        if (cancelled) return;
        cryptoRef.current = ctx;
        hasVerifiedKeyRef.current = true;
        setCryptoCtx(ctx);
      } else {
        hasVerifiedKeyRef.current = false;
      }

      let reconnectAttempt = 0;
      let fatalJoinError = false;

      const clearAllPeers = () => {
        for (const pc of peersRef.current.values()) {
          pc.close();
        }
        peersRef.current.clear();
        pendingIceRef.current.clear();
        dataChannelsRef.current.clear();
        activeScreenTracksRef.current.clear();
        setRemoteStreams(new Map());
      };

      const flushPendingIce = async (peerId: string, pc: RTCPeerConnection) => {
        const queued = pendingIceRef.current.get(peerId);
        if (!queued || queued.length === 0) return;
        pendingIceRef.current.delete(peerId);
        for (const candidate of queued) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
          } catch {
            // Ignore stale candidate
          }
        }
      };

      const connectSocket = () => {
        if (cancelled || fatalJoinError) return;
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${proto}//${window.location.host}/ws`;
        const socket = new WebSocket(wsUrl);
        ws = socket;
        wsRef.current = socket;

        socket.onopen = () => {
          if (cancelled) {
            socket.close();
            return;
          }
          reconnectAttempt = 0;
          setConnected(true);
          sendWs({
            type: 'room:join',
            code: roomCode,
            name: displayName,
            micOn: micOnRef.current,
            camOn: camOnRef.current,
            createIfMissing: createIfMissingRef.current,
          });
        };

        socket.onmessage = async (event) => {
          let msg: ServerSignalMessage;
          try {
            msg = JSON.parse(event.data as string) as ServerSignalMessage;
          } catch {
            return;
          }

          switch (msg.type) {
            case 'room:joined': {
              selfIdRef.current = msg.selfId;
              roomRef.current = msg.room;
              setSelfId(msg.selfId);
              setRoom(msg.room);
              syncPeers(msg.room, msg.selfId);
              if (screenSharingRef.current) {
                sendWs({
                  type: 'media:state',
                  micOn: micOnRef.current,
                  camOn: camOnRef.current,
                  screenSharing: true,
                });
              }
              if (!hasVerifiedKeyRef.current && ecdhPairRef.current) {
                sendWs({
                  type: 'e2ee:key-request',
                  publicJwk: ecdhPairRef.current.publicJwk,
                });
              }
              break;
            }

            case 'room:error': {
              fatalJoinError = true;
              onJoinErrorRef.current?.(msg.message, msg.code);
              break;
            }

            case 'room:state': {
              roomRef.current = msg.room;
              setRoom(msg.room);
              if (!msg.room.remoteControllerId) {
                setRemoteCursor(null);
              }
              if (!msg.room.pendingControlRequesterId) {
                setIncomingControlRequest(null);
              }
              if (selfIdRef.current) {
                syncPeers(msg.room, selfIdRef.current);
              }
              if (!hasVerifiedKeyRef.current && ecdhPairRef.current) {
                sendWs({
                  type: 'e2ee:key-request',
                  publicJwk: ecdhPairRef.current.publicJwk,
                });
              }
              break;
            }

            case 'e2ee:key-request': {
              if (!hasVerifiedKeyRef.current || !cryptoRef.current) return;
              if (!ecdhPairRef.current) {
                ecdhPairRef.current = await generateEcdhKeyPair();
              }
              try {
                const envelope = await wrapRoomSecretForPeer(
                  ecdhPairRef.current.privateKey,
                  msg.publicJwk,
                  cryptoRef.current.secret,
                );
                sendWs({
                  type: 'e2ee:key-grant',
                  targetId: msg.fromId,
                  senderPublicJwk: ecdhPairRef.current.publicJwk,
                  envelope,
                });
              } catch {
                // Ignore malformed peer key
              }
              break;
            }

            case 'e2ee:key-grant': {
              if (hasVerifiedKeyRef.current || !ecdhPairRef.current) return;
              try {
                const resolvedSecret = await unwrapRoomSecretFromPeer(
                  ecdhPairRef.current.privateKey,
                  msg.senderPublicJwk,
                  msg.envelope,
                );
                const ctx = await deriveRoomCrypto(resolvedSecret);
                if (cancelled) return;
                cryptoRef.current = ctx;
                hasVerifiedKeyRef.current = true;
                setCryptoCtx(ctx);
                onSecretResolvedRef.current?.(resolvedSecret);

                // Flush any messages or files buffered while key exchange completed
                const queuedChat = pendingChatRef.current.splice(0);
                for (const chatMsg of queuedChat) {
                  await processChatRelay(chatMsg, ctx);
                }
                const queuedFiles = pendingFilesRef.current.splice(0);
                for (const fileMsg of queuedFiles) {
                  if (fileMsg.type === 'file:announce') {
                    await processFileAnnounce(fileMsg, ctx);
                  } else {
                    await processFileChunk(fileMsg, ctx);
                  }
                }
              } catch {
                // Ignore invalid key grant
              }
              break;
            }

            case 'rtc:offer': {
              const pc = getOrCreatePeer(msg.fromId, false);
              try {
                const isPolite = (selfIdRef.current ?? '') > msg.fromId;
                if (pc.signalingState !== 'stable') {
                  if (!isPolite) return;
                  await Promise.all([
                    pc.setLocalDescription({ type: 'rollback' }),
                    pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)),
                  ]);
                } else {
                  await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                }
                await flushPendingIce(msg.fromId, pc);
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                if (pc.localDescription) {
                  sendWs({
                    type: 'rtc:answer',
                    targetId: msg.fromId,
                    sdp: pc.localDescription,
                  });
                }
              } catch {
                // Ignore signaling race
              }
              break;
            }

            case 'rtc:answer': {
              const pc = peersRef.current.get(msg.fromId);
              if (pc) {
                try {
                  await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
                  await flushPendingIce(msg.fromId, pc);
                } catch {
                  // Ignore
                }
              }
              break;
            }

            case 'rtc:ice': {
              const pc = peersRef.current.get(msg.fromId);
              if (msg.candidate) {
                if (!pc || !pc.remoteDescription) {
                  const queue = pendingIceRef.current.get(msg.fromId) ?? [];
                  queue.push(msg.candidate);
                  pendingIceRef.current.set(msg.fromId, queue);
                } else {
                  try {
                    await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
                  } catch {
                    // Ignore
                  }
                }
              }
              break;
            }

            case 'chat:relay': {
              const activeCtx = cryptoRef.current;
              if (!activeCtx || !hasVerifiedKeyRef.current) {
                pendingChatRef.current.push(msg);
                return;
              }
              await processChatRelay(msg, activeCtx);
              break;
            }

            case 'file:announce': {
              const activeCtx = cryptoRef.current;
              if (!activeCtx || !hasVerifiedKeyRef.current) {
                pendingFilesRef.current.push(msg);
                return;
              }
              await processFileAnnounce(msg, activeCtx);
              break;
            }

            case 'file:chunk': {
              const activeCtx = cryptoRef.current;
              if (!activeCtx || !hasVerifiedKeyRef.current) {
                pendingFilesRef.current.push(msg);
                return;
              }
              await processFileChunk(msg, activeCtx);
              break;
            }

            case 'control:requested': {
              setIncomingControlRequest({
                requesterId: msg.requesterId,
                requesterName: msg.requesterName,
              });
              break;
            }

            case 'control:decision': {
              setIncomingControlRequest(null);
              if (msg.approved && msg.controllerId) {
                const controller = roomRef.current?.participants.find(
                  (p) => p.id === msg.controllerId,
                );
                setRemoteCursor({
                  controllerId: msg.controllerId,
                  controllerName: controller?.name ?? 'Participant',
                  x: 0.5,
                  y: 0.5,
                  active: true,
                });
              } else {
                setRemoteCursor(null);
              }
              break;
            }

            case 'control:revoked': {
              setIncomingControlRequest(null);
              setRemoteCursor(null);
              break;
            }

            case 'control:input': {
              const activeCtx = cryptoRef.current;
              const snapshot = roomRef.current;
              if (!activeCtx || !snapshot || snapshot.remoteControllerId !== msg.fromId) return;
              try {
                const evt = await decryptJson<RemoteControlEvent>(
                  activeCtx.aesKey,
                  msg.envelope,
                );
                const controller = snapshot.participants.find((p) => p.id === msg.fromId);
                handleDecryptedControlInput(
                  msg.fromId,
                  controller?.name ?? 'Participant',
                  evt,
                );
              } catch {
                // Ignore
              }
              break;
            }
          }
        };

        socket.onclose = () => {
          if (wsRef.current === socket) {
            wsRef.current = null;
          }
          if (!cancelled) {
            setConnected(false);
            clearAllPeers();
            if (!fatalJoinError) {
              const delay = Math.min(4000, 800 * Math.pow(1.5, reconnectAttempt));
              reconnectAttempt += 1;
              reconnectTimer = window.setTimeout(connectSocket, delay);
            }
          }
        };
      };

      connectSocket();
    })();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      const activeWs = wsRef.current ?? ws;
      if (activeWs) {
        if (activeWs.readyState === WebSocket.OPEN) {
          activeWs.send(JSON.stringify({ type: 'room:leave' }));
        }
        activeWs.close();
      }
      wsRef.current = null;
      for (const pc of peersRef.current.values()) {
        pc.close();
      }
      peersRef.current.clear();
      pendingIceRef.current.clear();
      dataChannelsRef.current.clear();
      activeScreenTracksRef.current.clear();
    };
  }, [roomCode, displayName, getOrCreatePeer, sendWs, syncPeers]);

  // Push media state changes to server
  useEffect(() => {
    if (!selfId) return;
    sendWs({
      type: 'media:state',
      micOn,
      camOn,
      screenSharing,
    });
  }, [micOn, camOn, screenSharing, selfId, sendWs]);

  // Sync local camera/mic tracks onto active PeerConnections when localStream arrives or changes
  useEffect(() => {
    if (!localStream) return;
    for (const [peerId, pc] of peersRef.current.entries()) {
      const screenSenders = new Set(activeScreenTracksRef.current.get(peerId) ?? []);
      const camSenders = pc.getSenders().filter((s) => !screenSenders.has(s));
      let needsRenegotiate = false;

      for (const track of localStream.getTracks()) {
        const matchingSender = camSenders.find(
          (s) => s.track?.kind === track.kind || (!s.track && s.dtmf !== null && track.kind === 'audio'),
        );
        if (matchingSender) {
          if (matchingSender.track !== track) {
            matchingSender.replaceTrack(track).catch(() => {});
          }
        } else {
          const added = pc.addTrack(track, localStream);
          attachEncodedSenderTransform(added);
          needsRenegotiate = true;
        }
      }

      if (needsRenegotiate && pc.signalingState === 'stable') {
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            if (pc.localDescription) {
              sendWs({ type: 'rtc:offer', targetId: peerId, sdp: pc.localDescription });
            }
          })
          .catch(() => {});
      }
    }
  }, [localStream, attachEncodedSenderTransform, sendWs]);

  // Dynamically add/remove screen share track on active PeerConnections
  useEffect(() => {
    for (const [peerId, pc] of peersRef.current.entries()) {
      const existingSenders = activeScreenTracksRef.current.get(peerId) ?? [];
      if (screenStream && screenSharing) {
        if (existingSenders.length === 0) {
          const added: RTCRtpSender[] = [];
          for (const track of screenStream.getTracks()) {
            const sender = pc.addTrack(track, screenStream);
            attachEncodedSenderTransform(sender);
            added.push(sender);
          }
          activeScreenTracksRef.current.set(peerId, added);
          pc.createOffer()
            .then((offer) => pc.setLocalDescription(offer))
            .then(() => {
              if (pc.localDescription) {
                sendWs({ type: 'rtc:offer', targetId: peerId, sdp: pc.localDescription });
              }
            })
            .catch(() => {});
        }
      } else if (existingSenders.length > 0) {
        for (const sender of existingSenders) {
          try {
            pc.removeTrack(sender);
          } catch {
            // Ignore
          }
        }
        activeScreenTracksRef.current.delete(peerId);
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => {
            if (pc.localDescription) {
              sendWs({ type: 'rtc:offer', targetId: peerId, sdp: pc.localDescription });
            }
          })
          .catch(() => {});
      }
    }
  }, [screenStream, screenSharing, attachEncodedSenderTransform, sendWs]);

  const sendChatMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      const ctx = cryptoRef.current;
      if (!trimmed || !ctx) return;

      const id = crypto.randomUUID();
      const timestamp = Date.now();
      const envelope = await encryptJson(ctx.aesKey, { text: trimmed });
      sendWs({
        type: 'chat:send',
        id,
        envelope,
        timestamp,
      });
    },
    [sendWs],
  );

  const sendFile = useCallback(
    async (file: File) => {
      const ctx = cryptoRef.current;
      const myId = selfIdRef.current;
      if (!ctx || !myId) return;
      if (file.size > MAX_FILE_BYTES) {
        throw new Error('File exceeds the 10 MB encrypted transfer limit.');
      }

      const id = crypto.randomUUID();
      const timestamp = Date.now();
      const arrayBuffer = await file.arrayBuffer();
      const rawBytes = new Uint8Array(arrayBuffer);
      const totalChunks = Math.max(1, Math.ceil(rawBytes.byteLength / FILE_CHUNK_BYTES));
      const localUrl = URL.createObjectURL(file);

      setFiles((prev) => [
        ...prev,
        {
          id,
          senderId: myId,
          senderName: displayName,
          name: file.name,
          size: file.size,
          mimeType: file.type || 'application/octet-stream',
          timestamp,
          status: 'sending',
          progress: 0,
          downloadUrl: localUrl,
        },
      ]);

      const metaEnvelope = await encryptJson(ctx.aesKey, {
        name: file.name,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
      });

      sendWs({
        type: 'file:announce',
        id,
        metaEnvelope,
        totalChunks,
        timestamp,
      });

      for (let i = 0; i < totalChunks; i++) {
        const slice = rawBytes.slice(i * FILE_CHUNK_BYTES, (i + 1) * FILE_CHUNK_BYTES);
        const envelope = await encryptBytes(ctx.aesKey, slice);
        sendWs({
          type: 'file:chunk',
          fileId: id,
          index: i,
          envelope,
        });
        const pct = Math.round(((i + 1) / totalChunks) * 100);
        setFiles((prev) =>
          prev.map((f) =>
            f.id === id
              ? { ...f, progress: pct, status: i + 1 === totalChunks ? 'ready' : 'sending' }
              : f,
          ),
        );
      }
    },
    [displayName, sendWs],
  );

  const requestRemoteControl = useCallback(() => {
    sendWs({ type: 'control:request' });
  }, [sendWs]);

  const respondRemoteControl = useCallback(
    (requesterId: string, approved: boolean) => {
      setIncomingControlRequest(null);
      sendWs({
        type: 'control:respond',
        requesterId,
        approved,
      });
    },
    [sendWs],
  );

  const revokeRemoteControl = useCallback(() => {
    setRemoteCursor(null);
    sendWs({ type: 'control:revoke' });
  }, [sendWs]);

  const sendRemoteControlEvent = useCallback(
    async (evt: RemoteControlEvent) => {
      const ctx = cryptoRef.current;
      const snapshot = roomRef.current;
      const myId = selfIdRef.current;
      if (!ctx || !snapshot || !myId) return;
      if (!snapshot.screenSharerId || snapshot.remoteControllerId !== myId) return;

      const envelope = await encryptJson(ctx.aesKey, evt);
      const dc = dataChannelsRef.current.get(snapshot.screenSharerId);
      if (dc && dc.readyState === 'open') {
        dc.send(JSON.stringify({ kind: 'control:input', envelope }));
      } else {
        sendWs({
          type: 'control:input',
          targetId: snapshot.screenSharerId,
          envelope,
        });
      }
    },
    [sendWs],
  );

  return {
    connected,
    selfId,
    room,
    cryptoCtx,
    remoteStreams,
    messages,
    files,
    incomingControlRequest,
    remoteCursor,
    e2eeMediaSupported,
    sendChatMessage,
    sendFile,
    requestRemoteControl,
    respondRemoteControl,
    revokeRemoteControl,
    sendRemoteControlEvent,
  };
}
