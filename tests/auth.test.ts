import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AttemptLimiter, MAX_TRUSTED_DEVICES, RoomAuth } from '../server/auth.ts';

describe('RoomAuth', () => {
  it('keeps only a hash of the owner key and device secrets', () => {
    const { auth, ownerKey } = RoomAuth.create();
    const { device, secret } = auth.addDevice('tablet', 'iPad', false);
    const saved = JSON.stringify(auth.toPersisted());
    assert.equal(saved.includes(ownerKey), false);
    assert.equal(saved.includes(secret), false);
    assert.equal(auth.checkOwnerKey(ownerKey), true);
    assert.equal(auth.checkOwnerKey(ownerKey + 'x'), false);
    assert.equal(auth.verifyDevice(device.id, secret)?.id, device.id);
    assert.equal(auth.verifyDevice(device.id, 'yanlis'), null);
  });

  it('survives a save and reload', () => {
    const { auth, ownerKey } = RoomAuth.create();
    const { device, secret } = auth.addDevice('board', 'Tahta', true);
    const restored = RoomAuth.fromPersisted(JSON.parse(JSON.stringify(auth.toPersisted())));
    assert.equal(restored.checkOwnerKey(ownerKey), true);
    assert.equal(restored.checkSnapKey(auth.snapKey), true);
    const back = restored.verifyDevice(device.id, secret);
    assert.equal(back?.role, 'board');
    assert.equal(back?.owner, true);
  });

  it('locks rooms saved before access control with a key nobody knows', () => {
    const restored = RoomAuth.fromPersisted(undefined);
    assert.equal(restored.checkOwnerKey(''), false);
    assert.equal(restored.devices.size, 0);
  });

  it('uses each QR token once', () => {
    const { auth } = RoomAuth.create();
    const token = auth.pairToken;
    assert.equal(auth.consumePairToken(token), true);
    assert.equal(auth.consumePairToken(token), false);
    assert.notEqual(auth.pairToken, token);
  });

  it('forgets the oldest non-owner device when the list is full', () => {
    const { auth } = RoomAuth.create();
    const owner = auth.addDevice('board', 'Tahta', true, 0).device;
    const oldest = auth.addDevice('tablet', 'Eski', false, 1).device;
    for (let i = 0; i < MAX_TRUSTED_DEVICES - 2; i += 1) auth.addDevice('tablet', `t${i}`, false, 10 + i);
    assert.equal(auth.devices.size, MAX_TRUSTED_DEVICES);
    auth.addDevice('tablet', 'Yeni', false, 1000);
    assert.equal(auth.devices.size, MAX_TRUSTED_DEVICES);
    assert.equal(auth.devices.has(owner.id), true);
    assert.equal(auth.devices.has(oldest.id), false);
  });
});

describe('AttemptLimiter', () => {
  it('blocks after the limit and forgets old attempts', () => {
    const limiter = new AttemptLimiter(3, 1000);
    for (let i = 0; i < 3; i += 1) limiter.hit('ip', i);
    assert.equal(limiter.isBlocked('ip', 10), true);
    assert.equal(limiter.isBlocked('other', 10), false);
    assert.equal(limiter.isBlocked('ip', 2000), false);
  });
});
