import { MAX_ROOM_PARTICIPANTS } from './types.ts';
import type { ParticipantInfo, RoomSnapshot } from './types.ts';

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(randomBytes?: Uint8Array): string {
  const bytes = randomBytes ?? crypto.getRandomValues(new Uint8Array(8));
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += ROOM_ALPHABET[bytes[i]! % ROOM_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function normalizeRoomCode(input: string): string | null {
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cleaned.length !== 8) {
    return null;
  }
  for (const ch of cleaned) {
    if (!ROOM_ALPHABET.includes(ch)) {
      return null;
    }
  }
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}`;
}

export function sanitizeDisplayName(input: string): string | null {
  const trimmed = input.trim().replace(/\s+/g, ' ');
  if (trimmed.length < 1 || trimmed.length > 36) {
    return null;
  }
  return trimmed;
}

const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000;

interface InternalRoom {
  code: string;
  participants: Map<string, ParticipantInfo>;
  screenSharerId: string | null;
  remoteControllerId: string | null;
  pendingControlRequesterId: string | null;
  createdAt: number;
  lastEmptyAt: number | null;
}

export type JoinRoomResult =
  | { ok: true; room: RoomSnapshot; participant: ParticipantInfo }
  | { ok: false; reason: 'INVALID_CODE' | 'INVALID_NAME' | 'ROOM_NOT_FOUND' | 'ROOM_FULL'; message: string };

export class RoomRegistry {
  private rooms = new Map<string, InternalRoom>();

  private pruneExpiredRooms(now = Date.now()) {
    for (const [code, room] of this.rooms.entries()) {
      if (
        room.participants.size === 0 &&
        room.lastEmptyAt !== null &&
        now - room.lastEmptyAt > EMPTY_ROOM_TTL_MS
      ) {
        this.rooms.delete(code);
      }
    }
  }

  public getRoomSnapshot(rawCode: string, now = Date.now()): RoomSnapshot | null {
    this.pruneExpiredRooms(now);
    const code = normalizeRoomCode(rawCode);
    if (!code) return null;
    const room = this.rooms.get(code);
    return room ? this.toSnapshot(room) : null;
  }

  public createRoom(preferredCode?: string): RoomSnapshot {
    this.pruneExpiredRooms();
    let code = preferredCode ? normalizeRoomCode(preferredCode) : null;
    if (!code || this.rooms.has(code)) {
      do {
        code = generateRoomCode();
      } while (this.rooms.has(code));
    }
    const now = Date.now();
    const room: InternalRoom = {
      code,
      participants: new Map(),
      screenSharerId: null,
      remoteControllerId: null,
      pendingControlRequesterId: null,
      createdAt: now,
      lastEmptyAt: now,
    };
    this.rooms.set(code, room);
    return this.toSnapshot(room);
  }

  public joinRoom(params: {
    rawCode: string;
    participantId: string;
    rawName: string;
    micOn: boolean;
    camOn: boolean;
    createIfMissing?: boolean;
    now?: number;
  }): JoinRoomResult {
    const now = params.now ?? Date.now();
    this.pruneExpiredRooms(now);
    const code = normalizeRoomCode(params.rawCode);
    if (!code) {
      return {
        ok: false,
        reason: 'INVALID_CODE',
        message: 'Enter a valid 8-character room code (example: K7M4-P9X2).',
      };
    }

    const name = sanitizeDisplayName(params.rawName);
    if (!name) {
      return {
        ok: false,
        reason: 'INVALID_NAME',
        message: 'Display name must be between 1 and 36 characters.',
      };
    }

    let room = this.rooms.get(code);
    if (!room) {
      if (!params.createIfMissing) {
        return {
          ok: false,
          reason: 'ROOM_NOT_FOUND',
          message: `No active meeting found for code ${code}.`,
        };
      }
      this.createRoom(code);
      room = this.rooms.get(code)!;
    }

    if (!room.participants.has(params.participantId) && room.participants.size >= MAX_ROOM_PARTICIPANTS) {
      return {
        ok: false,
        reason: 'ROOM_FULL',
        message: `Room ${code} is at capacity (${MAX_ROOM_PARTICIPANTS}/${MAX_ROOM_PARTICIPANTS} participants).`,
      };
    }

    const role = room.participants.size === 0 ? 'host' : 'guest';
    const participant: ParticipantInfo = {
      id: params.participantId,
      name,
      role,
      micOn: params.micOn,
      camOn: params.camOn,
      screenSharing: false,
      joinedAt: Date.now(),
    };

    room.participants.set(params.participantId, participant);
    room.lastEmptyAt = null;
    return {
      ok: true,
      room: this.toSnapshot(room),
      participant,
    };
  }

  public leaveRoom(
    rawCode: string,
    participantId: string,
    now = Date.now(),
  ): {
    room: RoomSnapshot | null;
    controlRevoked: boolean;
  } {
    const code = normalizeRoomCode(rawCode);
    if (!code) return { room: null, controlRevoked: false };
    const room = this.rooms.get(code);
    if (!room) return { room: null, controlRevoked: false };

    const existed = room.participants.delete(participantId);
    if (!existed) return { room: this.toSnapshot(room), controlRevoked: false };

    let controlRevoked = false;
    if (room.screenSharerId === participantId) {
      room.screenSharerId = null;
      if (room.remoteControllerId || room.pendingControlRequesterId) {
        controlRevoked = true;
      }
      room.remoteControllerId = null;
      room.pendingControlRequesterId = null;
    }
    if (room.remoteControllerId === participantId) {
      room.remoteControllerId = null;
      controlRevoked = true;
    }
    if (room.pendingControlRequesterId === participantId) {
      room.pendingControlRequesterId = null;
    }

    if (room.participants.size === 0) {
      room.lastEmptyAt = now;
      return { room: null, controlRevoked };
    }

    // Reassign host if host left
    const hasHost = Array.from(room.participants.values()).some((p) => p.role === 'host');
    if (!hasHost) {
      const first = room.participants.values().next().value;
      if (first) {
        first.role = 'host';
      }
    }

    return { room: this.toSnapshot(room), controlRevoked };
  }

  public updateMediaState(
    rawCode: string,
    participantId: string,
    state: { micOn: boolean; camOn: boolean; screenSharing: boolean },
  ): { room: RoomSnapshot | null; controlRevoked: boolean } {
    const code = normalizeRoomCode(rawCode);
    if (!code) return { room: null, controlRevoked: false };
    const room = this.rooms.get(code);
    if (!room) return { room: null, controlRevoked: false };

    const participant = room.participants.get(participantId);
    if (!participant) return { room: this.toSnapshot(room), controlRevoked: false };

    participant.micOn = state.micOn;
    participant.camOn = state.camOn;
    participant.screenSharing = state.screenSharing;

    let controlRevoked = false;

    if (state.screenSharing) {
      // Only one active screen sharer at a time so remote control targets unambiguously
      if (room.screenSharerId && room.screenSharerId !== participantId) {
        const previousSharer = room.participants.get(room.screenSharerId);
        if (previousSharer) {
          previousSharer.screenSharing = false;
        }
        if (room.remoteControllerId) {
          controlRevoked = true;
        }
        room.remoteControllerId = null;
        room.pendingControlRequesterId = null;
      }
      room.screenSharerId = participantId;
    } else if (room.screenSharerId === participantId) {
      room.screenSharerId = null;
      if (room.remoteControllerId) {
        controlRevoked = true;
      }
      room.remoteControllerId = null;
      room.pendingControlRequesterId = null;
    }

    return { room: this.toSnapshot(room), controlRevoked };
  }

  public requestRemoteControl(rawCode: string, requesterId: string): {
    ok: boolean;
    sharerId: string | null;
    requesterName: string | null;
    room: RoomSnapshot | null;
  } {
    const code = normalizeRoomCode(rawCode);
    if (!code) return { ok: false, sharerId: null, requesterName: null, room: null };
    const room = this.rooms.get(code);
    if (!room || !room.screenSharerId) {
      return { ok: false, sharerId: null, requesterName: null, room: room ? this.toSnapshot(room) : null };
    }
    if (room.screenSharerId === requesterId) {
      return { ok: false, sharerId: room.screenSharerId, requesterName: null, room: this.toSnapshot(room) };
    }
    const requester = room.participants.get(requesterId);
    if (!requester) {
      return { ok: false, sharerId: room.screenSharerId, requesterName: null, room: this.toSnapshot(room) };
    }

    room.pendingControlRequesterId = requesterId;
    return {
      ok: true,
      sharerId: room.screenSharerId,
      requesterName: requester.name,
      room: this.toSnapshot(room),
    };
  }

  public respondRemoteControl(
    rawCode: string,
    sharerId: string,
    requesterId: string,
    approved: boolean,
  ): { ok: boolean; room: RoomSnapshot | null } {
    const code = normalizeRoomCode(rawCode);
    if (!code) return { ok: false, room: null };
    const room = this.rooms.get(code);
    if (!room || room.screenSharerId !== sharerId) {
      return { ok: false, room: room ? this.toSnapshot(room) : null };
    }
    if (!room.participants.has(requesterId)) {
      room.pendingControlRequesterId = null;
      return { ok: false, room: this.toSnapshot(room) };
    }

    room.pendingControlRequesterId = null;
    room.remoteControllerId = approved ? requesterId : null;
    return { ok: true, room: this.toSnapshot(room) };
  }

  public revokeRemoteControl(rawCode: string, actorId: string): {
    ok: boolean;
    room: RoomSnapshot | null;
  } {
    const code = normalizeRoomCode(rawCode);
    if (!code) return { ok: false, room: null };
    const room = this.rooms.get(code);
    if (!room) return { ok: false, room: null };

    if (actorId !== room.screenSharerId && actorId !== room.remoteControllerId) {
      return { ok: false, room: this.toSnapshot(room) };
    }
    room.remoteControllerId = null;
    room.pendingControlRequesterId = null;
    return { ok: true, room: this.toSnapshot(room) };
  }

  public isAuthorizedRemoteController(rawCode: string, senderId: string, targetId: string): boolean {
    const code = normalizeRoomCode(rawCode);
    if (!code) return false;
    const room = this.rooms.get(code);
    if (!room) return false;
    return room.screenSharerId === targetId && room.remoteControllerId === senderId;
  }

  public getParticipantCount(rawCode: string): number {
    const code = normalizeRoomCode(rawCode);
    if (!code) return 0;
    return this.rooms.get(code)?.participants.size ?? 0;
  }

  private toSnapshot(room: InternalRoom): RoomSnapshot {
    return {
      code: room.code,
      participants: Array.from(room.participants.values()),
      maxParticipants: MAX_ROOM_PARTICIPANTS,
      screenSharerId: room.screenSharerId,
      remoteControllerId: room.remoteControllerId,
      pendingControlRequesterId: room.pendingControlRequesterId,
      createdAt: room.createdAt,
    };
  }
}
