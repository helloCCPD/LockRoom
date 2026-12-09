import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RoomRegistry,
  generateRoomCode,
  normalizeRoomCode,
  sanitizeDisplayName,
} from './roomLogic.ts';
import { MAX_ROOM_PARTICIPANTS } from './types.ts';

test('generateRoomCode produces valid normalized XXXX-XXXX codes', () => {
  for (let i = 0; i < 20; i++) {
    const code = generateRoomCode();
    assert.match(code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.equal(normalizeRoomCode(code.toLowerCase().replace('-', '')), code);
  }
});

test('normalizeRoomCode rejects ambiguous or wrong-length codes', () => {
  assert.equal(normalizeRoomCode('abc'), null);
  assert.equal(normalizeRoomCode('ABCD-01IL'), null); // contains 0, 1, I, L
  assert.equal(normalizeRoomCode('k7m4 p9x2'), 'K7M4-P9X2');
});

test('sanitizeDisplayName trims whitespace and rejects empty/oversized names', () => {
  assert.equal(sanitizeDisplayName('   '), null);
  assert.equal(sanitizeDisplayName('  Ada   Lovelace '), 'Ada Lovelace');
  assert.equal(sanitizeDisplayName('A'.repeat(37)), null);
});

test('RoomRegistry enforces maximum of 10 participants per room', () => {
  const registry = new RoomRegistry();
  const created = registry.createRoom('K7M4-P9X2');

  for (let i = 1; i <= MAX_ROOM_PARTICIPANTS; i++) {
    const res = registry.joinRoom({
      rawCode: created.code,
      participantId: `user-${i}`,
      rawName: `Participant ${i}`,
      micOn: true,
      camOn: true,
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.room.participants.length, i);
      assert.equal(res.participant.role, i === 1 ? 'host' : 'guest');
    }
  }

  const eleventh = registry.joinRoom({
    rawCode: created.code,
    participantId: 'user-11',
    rawName: 'Participant 11',
    micOn: true,
    camOn: true,
  });

  assert.equal(eleventh.ok, false);
  if (!eleventh.ok) {
    assert.equal(eleventh.reason, 'ROOM_FULL');
  }
});

test('RoomRegistry handles screen sharing and remote mouse control permissions cleanly', () => {
  const registry = new RoomRegistry();
  const created = registry.createRoom('M8N2-Q4R7');

  registry.joinRoom({
    rawCode: created.code,
    participantId: 'p1',
    rawName: 'Alice',
    micOn: true,
    camOn: true,
  });
  registry.joinRoom({
    rawCode: created.code,
    participantId: 'p2',
    rawName: 'Bob',
    micOn: true,
    camOn: true,
  });

  // Cannot request control when nobody is sharing screen
  const earlyReq = registry.requestRemoteControl(created.code, 'p2');
  assert.equal(earlyReq.ok, false);

  // Alice starts screen sharing
  const shareRes = registry.updateMediaState(created.code, 'p1', {
    micOn: true,
    camOn: true,
    screenSharing: true,
  });
  assert.equal(shareRes.room?.screenSharerId, 'p1');

  // Bob requests remote control
  const req = registry.requestRemoteControl(created.code, 'p2');
  assert.equal(req.ok, true);
  assert.equal(req.sharerId, 'p1');
  assert.equal(req.room?.pendingControlRequesterId, 'p2');

  // Alice approves Bob
  const approve = registry.respondRemoteControl(created.code, 'p1', 'p2', true);
  assert.equal(approve.ok, true);
  assert.equal(approve.room?.remoteControllerId, 'p2');
  assert.equal(registry.isAuthorizedRemoteController(created.code, 'p2', 'p1'), true);
  assert.equal(registry.isAuthorizedRemoteController(created.code, 'p1', 'p2'), false);

  // Stopping screen share auto-revokes control
  const stopShare = registry.updateMediaState(created.code, 'p1', {
    micOn: true,
    camOn: true,
    screenSharing: false,
  });
  assert.equal(stopShare.controlRevoked, true);
  assert.equal(stopShare.room?.remoteControllerId, null);
  assert.equal(registry.isAuthorizedRemoteController(created.code, 'p2', 'p1'), false);
});

test('RoomRegistry keeps empty rooms alive for 10-minute grace period and expires them afterward', () => {
  const registry = new RoomRegistry();
  const created = registry.createRoom('N7P3-Q8W4');

  const joinRes = registry.joinRoom({
    rawCode: created.code,
    participantId: 'p1',
    rawName: 'Host',
    micOn: true,
    camOn: true,
  });
  assert.equal(joinRes.ok, true);

  const t0 = 1_700_000_000_000;
  registry.leaveRoom(created.code, 'p1', t0);

  // Within grace TTL (5 minutes later), room stays joinable so tab reload works
  assert.notEqual(registry.getRoomSnapshot(created.code, t0 + 5 * 60 * 1000), null);
  const rejoin = registry.joinRoom({
    rawCode: created.code,
    participantId: 'p2',
    rawName: 'Guest',
    micOn: true,
    camOn: true,
    now: t0 + 5 * 60 * 1000,
  });
  assert.equal(rejoin.ok, true);

  // Leave again and advance past 10 minutes
  registry.leaveRoom(created.code, 'p2', t0 + 6 * 60 * 1000);
  assert.equal(registry.getRoomSnapshot(created.code, t0 + 16 * 60 * 1000 + 1), null);
});
