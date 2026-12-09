import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { RoomRegistry, normalizeRoomCode } from './src/shared/roomLogic.ts';
import type { ClientSignalMessage, ServerSignalMessage } from './src/shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const registry = new RoomRegistry();

interface ClientSession {
  id: string;
  ws: WebSocket;
  roomCode: string | null;
}

const clientsById = new Map<string, ClientSession>();
const sessionsByWs = new Map<WebSocket, ClientSession>();

function sendToClient(clientId: string, payload: ServerSignalMessage) {
  const session = clientsById.get(clientId);
  if (session && session.ws.readyState === WebSocket.OPEN) {
    session.ws.send(JSON.stringify(payload));
  }
}

function sendToWs(ws: WebSocket, payload: ServerSignalMessage) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToRoom(roomCode: string, payload: ServerSignalMessage, excludeId?: string) {
  const snapshot = registry.getRoomSnapshot(roomCode);
  if (!snapshot) return;
  for (const participant of snapshot.participants) {
    if (excludeId && participant.id === excludeId) continue;
    sendToClient(participant.id, payload);
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/rooms', (_req, res) => {
    const snapshot = registry.createRoom();
    res.status(201).json({
      code: snapshot.code,
      maxParticipants: snapshot.maxParticipants,
    });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const normalized = normalizeRoomCode(req.params.code || '');
    if (!normalized) {
      res.status(400).json({ error: 'Invalid room code format' });
      return;
    }
    const snapshot = registry.getRoomSnapshot(normalized);
    if (!snapshot) {
      res.json({ exists: false, code: normalized, participantCount: 0, maxParticipants: 10 });
      return;
    }
    res.json({
      exists: true,
      code: snapshot.code,
      participantCount: snapshot.participants.length,
      maxParticipants: snapshot.maxParticipants,
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 1024 * 1024, // 1MB ceiling per encrypted frame/chunk
  });

  wss.on('connection', (ws) => {
    const clientId = crypto.randomUUID();
    const session: ClientSession = {
      id: clientId,
      ws,
      roomCode: null,
    };
    clientsById.set(clientId, session);
    sessionsByWs.set(ws, session);

    ws.on('message', (raw) => {
      let msg: ClientSignalMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientSignalMessage;
      } catch {
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'room:join') {
        // Leave any prior room first
        if (session.roomCode) {
          const prevCode = session.roomCode;
          const prevLeave = registry.leaveRoom(prevCode, session.id);
          session.roomCode = null;
          if (prevLeave.room) {
            broadcastToRoom(prevCode, { type: 'room:state', room: prevLeave.room });
            if (prevLeave.controlRevoked) {
              broadcastToRoom(prevCode, {
                type: 'control:revoked',
                reason: 'Participant left the room.',
              });
            }
          }
        }

        const joined = registry.joinRoom({
          rawCode: msg.code,
          participantId: session.id,
          rawName: msg.name,
          micOn: Boolean(msg.micOn),
          camOn: Boolean(msg.camOn),
          createIfMissing: Boolean(msg.createIfMissing),
        });

        if (!joined.ok) {
          sendToWs(ws, {
            type: 'room:error',
            code: joined.reason,
            message: joined.message,
          });
          return;
        }

        session.roomCode = joined.room.code;
        sendToWs(ws, {
          type: 'room:joined',
          selfId: session.id,
          room: joined.room,
        });
        broadcastToRoom(joined.room.code, { type: 'room:state', room: joined.room }, session.id);
        return;
      }

      const roomCode = session.roomCode;
      if (!roomCode) {
        sendToWs(ws, {
          type: 'room:error',
          code: 'UNAUTHORIZED',
          message: 'Join a room first.',
        });
        return;
      }

      if (msg.type === 'room:leave') {
        const res = registry.leaveRoom(roomCode, session.id);
        session.roomCode = null;
        if (res.room) {
          broadcastToRoom(roomCode, { type: 'room:state', room: res.room });
          if (res.controlRevoked) {
            broadcastToRoom(roomCode, {
              type: 'control:revoked',
              reason: 'Participant left the room.',
            });
          }
        }
        return;
      }

      const snapshot = registry.getRoomSnapshot(roomCode);
      if (!snapshot) return;
      const sender = snapshot.participants.find((p) => p.id === session.id);
      if (!sender) return;

      switch (msg.type) {
        case 'media:state': {
          const updated = registry.updateMediaState(roomCode, session.id, {
            micOn: Boolean(msg.micOn),
            camOn: Boolean(msg.camOn),
            screenSharing: Boolean(msg.screenSharing),
          });
          if (updated.room) {
            broadcastToRoom(roomCode, { type: 'room:state', room: updated.room });
            if (updated.controlRevoked) {
              broadcastToRoom(roomCode, {
                type: 'control:revoked',
                reason: 'Screen sharing ended.',
              });
            }
          }
          break;
        }

        case 'rtc:offer': {
          const targetExists = snapshot.participants.some((p) => p.id === msg.targetId);
          if (targetExists && msg.targetId !== session.id) {
            sendToClient(msg.targetId, {
              type: 'rtc:offer',
              fromId: session.id,
              sdp: msg.sdp,
            });
          }
          break;
        }

        case 'rtc:answer': {
          const targetExists = snapshot.participants.some((p) => p.id === msg.targetId);
          if (targetExists && msg.targetId !== session.id) {
            sendToClient(msg.targetId, {
              type: 'rtc:answer',
              fromId: session.id,
              sdp: msg.sdp,
            });
          }
          break;
        }

        case 'rtc:ice': {
          const targetExists = snapshot.participants.some((p) => p.id === msg.targetId);
          if (targetExists && msg.targetId !== session.id) {
            sendToClient(msg.targetId, {
              type: 'rtc:ice',
              fromId: session.id,
              candidate: msg.candidate,
            });
          }
          break;
        }

        case 'chat:send': {
          if (!msg.envelope?.iv || !msg.envelope?.ct) return;
          broadcastToRoom(roomCode, {
            type: 'chat:relay',
            id: typeof msg.id === 'string' ? msg.id : crypto.randomUUID(),
            senderId: session.id,
            senderName: sender.name,
            envelope: msg.envelope,
            timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : Date.now(),
          });
          break;
        }

        case 'file:announce': {
          if (!msg.metaEnvelope?.iv || !msg.metaEnvelope?.ct) return;
          broadcastToRoom(
            roomCode,
            {
              type: 'file:announce',
              id: msg.id,
              senderId: session.id,
              senderName: sender.name,
              metaEnvelope: msg.metaEnvelope,
              totalChunks: Math.max(1, Math.min(2000, Number(msg.totalChunks) || 1)),
              timestamp: typeof msg.timestamp === 'number' ? msg.timestamp : Date.now(),
            },
            session.id,
          );
          break;
        }

        case 'file:chunk': {
          if (!msg.envelope?.iv || !msg.envelope?.ct) return;
          broadcastToRoom(
            roomCode,
            {
              type: 'file:chunk',
              fileId: msg.fileId,
              senderId: session.id,
              index: Number(msg.index) || 0,
              envelope: msg.envelope,
            },
            session.id,
          );
          break;
        }

        case 'control:request': {
          const reqRes = registry.requestRemoteControl(roomCode, session.id);
          if (reqRes.ok && reqRes.sharerId && reqRes.requesterName && reqRes.room) {
            sendToClient(reqRes.sharerId, {
              type: 'control:requested',
              requesterId: session.id,
              requesterName: reqRes.requesterName,
            });
            broadcastToRoom(roomCode, { type: 'room:state', room: reqRes.room });
          }
          break;
        }

        case 'control:respond': {
          const respRes = registry.respondRemoteControl(
            roomCode,
            session.id,
            msg.requesterId,
            Boolean(msg.approved),
          );
          if (respRes.ok && respRes.room) {
            broadcastToRoom(roomCode, {
              type: 'control:decision',
              approved: Boolean(msg.approved),
              controllerId: respRes.room.remoteControllerId,
              sharerId: respRes.room.screenSharerId,
            });
            broadcastToRoom(roomCode, { type: 'room:state', room: respRes.room });
          }
          break;
        }

        case 'control:revoke': {
          const revRes = registry.revokeRemoteControl(roomCode, session.id);
          if (revRes.ok && revRes.room) {
            broadcastToRoom(roomCode, {
              type: 'control:revoked',
              reason: 'Remote mouse control was revoked.',
            });
            broadcastToRoom(roomCode, { type: 'room:state', room: revRes.room });
          }
          break;
        }

        case 'control:input': {
          if (!msg.envelope?.iv || !msg.envelope?.ct) return;
          if (!registry.isAuthorizedRemoteController(roomCode, session.id, msg.targetId)) {
            return;
          }
          sendToClient(msg.targetId, {
            type: 'control:input',
            fromId: session.id,
            envelope: msg.envelope,
          });
          break;
        }

        case 'e2ee:key-request': {
          if (!msg.publicJwk) return;
          broadcastToRoom(
            roomCode,
            {
              type: 'e2ee:key-request',
              fromId: session.id,
              publicJwk: msg.publicJwk,
            },
            session.id,
          );
          break;
        }

        case 'e2ee:key-grant': {
          if (!msg.targetId || !msg.senderPublicJwk || !msg.envelope?.iv || !msg.envelope?.ct) {
            return;
          }
          const targetExists = snapshot.participants.some((p) => p.id === msg.targetId);
          if (targetExists && msg.targetId !== session.id) {
            sendToClient(msg.targetId, {
              type: 'e2ee:key-grant',
              fromId: session.id,
              senderPublicJwk: msg.senderPublicJwk,
              envelope: msg.envelope,
            });
          }
          break;
        }
      }
    });

    const handleDisconnect = () => {
      sessionsByWs.delete(ws);
      clientsById.delete(session.id);
      if (session.roomCode) {
        const code = session.roomCode;
        session.roomCode = null;
        const left = registry.leaveRoom(code, session.id);
        if (left.room) {
          broadcastToRoom(code, { type: 'room:state', room: left.room });
          if (left.controlRevoked) {
            broadcastToRoom(code, {
              type: 'control:revoked',
              reason: 'Participant disconnected.',
            });
          }
        }
      }
    };

    ws.on('close', handleDisconnect);
    ws.on('error', handleDisconnect);
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`LockRoom server listening on http://localhost:${PORT}`);
  });
}

startServer();
