export const MAX_ROOM_PARTICIPANTS = 10;

export type ParticipantRole = 'host' | 'guest';

export interface ParticipantInfo {
  id: string;
  name: string;
  role: ParticipantRole;
  micOn: boolean;
  camOn: boolean;
  screenSharing: boolean;
  joinedAt: number;
}

export interface RoomSnapshot {
  code: string;
  participants: ParticipantInfo[];
  maxParticipants: number;
  screenSharerId: string | null;
  remoteControllerId: string | null;
  pendingControlRequesterId: string | null;
  createdAt: number;
}

export interface EncryptedEnvelope {
  iv: string; // base64url 12 bytes
  ct: string; // base64url ciphertext + GCM tag
}

export interface DecryptedChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
}

export interface SharedFileItem {
  id: string;
  senderId: string;
  senderName: string;
  name: string;
  size: number;
  mimeType: string;
  timestamp: number;
  status: 'sending' | 'ready' | 'error';
  progress: number; // 0..100
  downloadUrl?: string;
}

export type RemoteControlEvent =
  | {
      kind: 'pointer';
      x: number; // normalized 0..1
      y: number; // normalized 0..1
    }
  | {
      kind: 'click';
      x: number;
      y: number;
      button: 'left' | 'right' | 'double';
    }
  | {
      kind: 'scroll';
      x: number;
      y: number;
      deltaY: number;
    }
  | {
      kind: 'key';
      key: string;
    };

// Client -> Server WebSocket messages
export type ClientSignalMessage =
  | {
      type: 'room:join';
      code: string;
      name: string;
      micOn: boolean;
      camOn: boolean;
      createIfMissing?: boolean;
    }
  | {
      type: 'room:leave';
    }
  | {
      type: 'media:state';
      micOn: boolean;
      camOn: boolean;
      screenSharing: boolean;
    }
  | {
      type: 'rtc:offer';
      targetId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'rtc:answer';
      targetId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'rtc:ice';
      targetId: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: 'chat:send';
      id: string;
      envelope: EncryptedEnvelope;
      timestamp: number;
    }
  | {
      type: 'file:announce';
      id: string;
      metaEnvelope: EncryptedEnvelope;
      totalChunks: number;
      timestamp: number;
    }
  | {
      type: 'file:chunk';
      fileId: string;
      index: number;
      envelope: EncryptedEnvelope;
    }
  | {
      type: 'control:request';
    }
  | {
      type: 'control:respond';
      requesterId: string;
      approved: boolean;
    }
  | {
      type: 'control:revoke';
    }
  | {
      type: 'control:input';
      targetId: string;
      envelope: EncryptedEnvelope;
    }
  | {
      type: 'e2ee:key-request';
      publicJwk: JsonWebKey;
    }
  | {
      type: 'e2ee:key-grant';
      targetId: string;
      senderPublicJwk: JsonWebKey;
      envelope: EncryptedEnvelope;
    };

// Server -> Client WebSocket messages
export type ServerSignalMessage =
  | {
      type: 'room:joined';
      selfId: string;
      room: RoomSnapshot;
    }
  | {
      type: 'room:error';
      code: 'ROOM_NOT_FOUND' | 'ROOM_FULL' | 'INVALID_CODE' | 'INVALID_NAME' | 'UNAUTHORIZED';
      message: string;
    }
  | {
      type: 'room:state';
      room: RoomSnapshot;
    }
  | {
      type: 'rtc:offer';
      fromId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'rtc:answer';
      fromId: string;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'rtc:ice';
      fromId: string;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: 'chat:relay';
      id: string;
      senderId: string;
      senderName: string;
      envelope: EncryptedEnvelope;
      timestamp: number;
    }
  | {
      type: 'file:announce';
      id: string;
      senderId: string;
      senderName: string;
      metaEnvelope: EncryptedEnvelope;
      totalChunks: number;
      timestamp: number;
    }
  | {
      type: 'file:chunk';
      fileId: string;
      senderId: string;
      index: number;
      envelope: EncryptedEnvelope;
    }
  | {
      type: 'control:requested';
      requesterId: string;
      requesterName: string;
    }
  | {
      type: 'control:decision';
      approved: boolean;
      controllerId: string | null;
      sharerId: string | null;
    }
  | {
      type: 'control:revoked';
      reason: string;
    }
  | {
      type: 'control:input';
      fromId: string;
      envelope: EncryptedEnvelope;
    }
  | {
      type: 'e2ee:key-request';
      fromId: string;
      publicJwk: JsonWebKey;
    }
  | {
      type: 'e2ee:key-grant';
      fromId: string;
      senderPublicJwk: JsonWebKey;
      envelope: EncryptedEnvelope;
    };
