import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptBytes,
  decryptJson,
  deriveRoomCrypto,
  encryptBytes,
  encryptJson,
  generateEcdhKeyPair,
  generateRoomSecret,
  transformMediaFramePayload,
  unwrapRoomSecretFromPeer,
  wrapRoomSecretForPeer,
} from './e2ee.ts';

test('AES-256-GCM encrypts and decrypts chat payloads and detects wrong keys', async () => {
  const secret = generateRoomSecret();
  const wrongSecret = generateRoomSecret();

  const ctx = await deriveRoomCrypto(secret);
  const ctx2 = await deriveRoomCrypto(secret);
  const wrongCtx = await deriveRoomCrypto(wrongSecret);

  assert.equal(ctx.fingerprint, ctx2.fingerprint);
  assert.notEqual(ctx.fingerprint, wrongCtx.fingerprint);

  const message = { text: 'Hello encrypted room!', sender: 'Alice', ts: 123456 };
  const envelope = await encryptJson(ctx.aesKey, message);

  const decrypted = await decryptJson<typeof message>(ctx2.aesKey, envelope);
  assert.deepEqual(decrypted, message);

  await assert.rejects(() => decryptJson(wrongCtx.aesKey, envelope));
});

test('AES-256-GCM encrypts binary file chunks symmetrically', async () => {
  const ctx = await deriveRoomCrypto('shared-room-secret');
  const raw = new Uint8Array([1, 2, 3, 4, 255, 128, 64, 0, 99]);
  const env = await encryptBytes(ctx.aesKey, raw);
  const roundtrip = await decryptBytes(ctx.aesKey, env);
  assert.deepEqual(roundtrip, raw);
});

test('ECDH P-256 key exchange securely transfers room secret for code-only joiners', async () => {
  const hostSecret = generateRoomSecret();
  const hostPair = await generateEcdhKeyPair();
  const guestPair = await generateEcdhKeyPair();

  const wrapped = await wrapRoomSecretForPeer(hostPair.privateKey, guestPair.publicJwk, hostSecret);
  const unwrapped = await unwrapRoomSecretFromPeer(guestPair.privateKey, hostPair.publicJwk, wrapped);

  assert.equal(unwrapped, hostSecret);

  const hostCtx = await deriveRoomCrypto(hostSecret);
  const guestCtx = await deriveRoomCrypto(unwrapped);
  assert.equal(hostCtx.fingerprint, guestCtx.fingerprint);

  const env = await encryptJson(hostCtx.aesKey, { text: 'Code-only join works!' });
  const dec = await decryptJson<{ text: string }>(guestCtx.aesKey, env);
  assert.equal(dec.text, 'Code-only join works!');
});

test('transformMediaFramePayload preserves header bytes and reverses cleanly', async () => {
  const ctx = await deriveRoomCrypto('media-key');
  const frame = new Uint8Array(64);
  for (let i = 0; i < frame.length; i++) frame[i] = i;

  const encrypted = transformMediaFramePayload(frame, ctx.rawKeyBytes, 10);
  assert.deepEqual(encrypted.slice(0, 10), frame.slice(0, 10));
  assert.notDeepEqual(encrypted.slice(10), frame.slice(10));

  const decrypted = transformMediaFramePayload(encrypted, ctx.rawKeyBytes, 10);
  assert.deepEqual(decrypted, frame);
});
