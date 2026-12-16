import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import QRCode from 'qrcode';
import { decodeSignalCode, encodeSignalCode, minifySdp, SignalCodeError } from '../src/lib/signalCode.ts';

// A data-channel offer as Chrome produces it on a LAN (mDNS host candidates, UDP and TCP).
const OFFER_SDP = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'a=extmap-allow-mixed',
  'a=msid-semantic: WMS',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=candidate:1467250027 1 udp 2122260223 4f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b.local 54400 typ host generation 0 network-id 1',
  'a=candidate:3016510237 1 udp 2122194687 8a9b0c1d-2e3f-4a5b-9c6d-7e8f9a0b1c2d.local 61209 typ host generation 0 network-id 2',
  'a=candidate:560532145 1 tcp 1518280447 4f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b.local 9 typ host tcptype active generation 0 network-id 1',
  'a=candidate:1863740149 1 tcp 1518214911 8a9b0c1d-2e3f-4a5b-9c6d-7e8f9a0b1c2d.local 9 typ host tcptype active generation 0 network-id 2',
  'a=ice-ufrag:Zq7d',
  'a=ice-pwd:3m2kPcd0Lr1vXy8wTq9sAbCd',
  'a=ice-options:trickle',
  'a=fingerprint:sha-256 7B:8B:F0:65:5F:78:E2:51:3B:AC:6F:F3:3F:46:1B:35:DC:B8:5F:64:1A:24:C2:43:F0:A1:58:D0:A1:2C:19:08',
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
  'a=max-message-size:262144',
  '',
].join('\r\n');

describe('offline pairing codes', () => {
  it('round-trips an offer through the compressed format', async () => {
    const code = await encodeSignalCode({ type: 'offer', sdp: OFFER_SDP });
    assert.ok(code.startsWith('z1.'));
    assert.match(code.slice(3), /^[A-Za-z0-9_-]+$/);
    const decoded = await decodeSignalCode(code);
    assert.equal(decoded.type, 'offer');
    assert.equal(decoded.sdp, minifySdp(OFFER_SDP));
  });

  it('keeps UDP candidates and drops TCP ones', () => {
    const sdp = minifySdp(OFFER_SDP);
    assert.equal((sdp.match(/ udp /g) || []).length, 2);
    assert.equal(sdp.includes(' tcp '), false);
    assert.ok(sdp.includes('a=fingerprint:sha-256'));
    assert.ok(sdp.endsWith('\r\n'));
  });

  it('is small enough for a QR code that a camera can read from a screen', async () => {
    const code = await encodeSignalCode({ type: 'answer', sdp: OFFER_SDP });
    const legacyLength = Buffer.from(JSON.stringify({ t: 'a', s: OFFER_SDP })).toString('base64').length;
    assert.ok(code.length < legacyLength * 0.7, `${code.length} vs ${legacyLength}`);
    const qr = QRCode.create(code, { errorCorrectionLevel: 'L' });
    assert.ok(qr.version <= 20, `QR version ${qr.version}`);
  });

  it('still reads codes made by the previous version', async () => {
    const legacy = Buffer.from(JSON.stringify({ t: 'a', s: 'v=0\r\n' })).toString('base64');
    const decoded = await decodeSignalCode(`  ${legacy.slice(0, 10)}\n${legacy.slice(10)}  `);
    assert.deepEqual(decoded, { type: 'answer', sdp: 'v=0\r\n' });
  });

  it('rejects broken or truncated codes', async () => {
    const code = await encodeSignalCode({ type: 'offer', sdp: OFFER_SDP });
    for (const bad of ['', 'merhaba', code.slice(0, 40), 'z1.!!!', btoa('{"t":"x","s":"v=0"}')]) {
      await assert.rejects(decodeSignalCode(bad), SignalCodeError, `accepted: ${bad.slice(0, 20)}`);
    }
  });
});
