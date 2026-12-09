import type { EncryptedEnvelope } from '../shared/types.ts';

function getSubtle(): SubtleCrypto {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    return globalThis.crypto.subtle;
  }
  throw new Error('Web Crypto API is unavailable in this environment');
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function generateRoomSecret(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

export interface RoomCryptoContext {
  secret: string;
  aesKey: CryptoKey;
  rawKeyBytes: Uint8Array;
  fingerprint: string;
}

export async function deriveRoomCrypto(secret: string): Promise<RoomCryptoContext> {
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const secretBytes = encoder.encode(secret.trim());

  const hashBuffer = await subtle.digest('SHA-256', secretBytes);
  const rawKeyBytes = new Uint8Array(hashBuffer);

  const aesKey = await subtle.importKey(
    'raw',
    rawKeyBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

  const fpBuffer = await subtle.digest(
    'SHA-256',
    encoder.encode(`lockroom-fp:${secret.trim()}`),
  );
  const fpBytes = new Uint8Array(fpBuffer);
  const hex = Array.from(fpBytes.slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  const fingerprint = `${hex.slice(0, 4)} · ${hex.slice(4, 8)} · ${hex.slice(8, 12)} · ${hex.slice(12, 16)}`;

  return {
    secret: secret.trim(),
    aesKey,
    rawKeyBytes,
    fingerprint,
  };
}

export async function encryptBytes(aesKey: CryptoKey, plaintext: Uint8Array): Promise<EncryptedEnvelope> {
  const subtle = getSubtle();
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);

  const copy = new Uint8Array(plaintext.byteLength);
  copy.set(plaintext);

  const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, copy);
  return {
    iv: toBase64Url(iv),
    ct: toBase64Url(new Uint8Array(ciphertext)),
  };
}

export async function decryptBytes(aesKey: CryptoKey, envelope: EncryptedEnvelope): Promise<Uint8Array> {
  const subtle = getSubtle();
  const iv = new Uint8Array(fromBase64Url(envelope.iv));
  const ct = new Uint8Array(fromBase64Url(envelope.ct));
  const plaintext = await subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct);
  return new Uint8Array(plaintext);
}

export async function encryptJson<T>(aesKey: CryptoKey, payload: T): Promise<EncryptedEnvelope> {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return encryptBytes(aesKey, bytes);
}

export async function decryptJson<T>(aesKey: CryptoKey, envelope: EncryptedEnvelope): Promise<T> {
  const bytes = await decryptBytes(aesKey, envelope);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json) as T;
}

export interface EphemeralEcdhPair {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicJwk: JsonWebKey;
}

export async function generateEcdhKeyPair(): Promise<EphemeralEcdhPair> {
  const subtle = getSubtle();
  const pair = await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey'],
  );
  const publicJwk = await subtle.exportKey('jwk', pair.publicKey);
  return {
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
    publicJwk,
  };
}

async function deriveEcdhWrappingKey(
  myPrivateKey: CryptoKey,
  peerPublicJwk: JsonWebKey,
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const peerPublicKey = await subtle.importKey(
    'jwk',
    peerPublicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  return subtle.deriveKey(
    { name: 'ECDH', public: peerPublicKey },
    myPrivateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function wrapRoomSecretForPeer(
  myPrivateKey: CryptoKey,
  peerPublicJwk: JsonWebKey,
  roomSecret: string,
): Promise<EncryptedEnvelope> {
  const wrappingKey = await deriveEcdhWrappingKey(myPrivateKey, peerPublicJwk);
  return encryptJson(wrappingKey, { secret: roomSecret });
}

export async function unwrapRoomSecretFromPeer(
  myPrivateKey: CryptoKey,
  senderPublicJwk: JsonWebKey,
  envelope: EncryptedEnvelope,
): Promise<string> {
  const wrappingKey = await deriveEcdhWrappingKey(myPrivateKey, senderPublicJwk);
  const decoded = await decryptJson<{ secret: string }>(wrappingKey, envelope);
  return decoded.secret;
}

export function transformMediaFramePayload(
  frameData: Uint8Array,
  rawKeyBytes: Uint8Array,
  unencryptedHeaderBytes = 10,
): Uint8Array {
  const out = new Uint8Array(frameData.length);
  const headerLen = Math.min(unencryptedHeaderBytes, frameData.length);
  for (let i = 0; i < headerLen; i++) {
    out[i] = frameData[i]!;
  }
  for (let i = headerLen; i < frameData.length; i++) {
    out[i] = frameData[i]! ^ rawKeyBytes[(i - headerLen) % rawKeyBytes.length]!;
  }
  return out;
}
