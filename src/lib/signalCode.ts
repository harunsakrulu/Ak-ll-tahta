// Offline pairing codes: a WebRTC offer/answer packed small enough to fit in a QR code.
//
// Format "z1.<base64url>" = deflate-raw compressed JSON {t,s}. Older plain base64 codes
// (JSON without compression) are still accepted so a mixed set of devices keeps working.

export interface SignalDescription {
  type: 'offer' | 'answer';
  sdp: string;
}

const COMPRESSED_PREFIX = 'z1.';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toBase64Url(base64: string): string {
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): string {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  return base64 + '='.repeat((4 - (base64.length % 4)) % 4);
}

async function pipeBytes(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const output = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(output).arrayBuffer());
}

/**
 * Drop parts of the SDP that a direct same-network data-channel link never uses,
 * so the QR code stays small and easy to scan. TCP candidates are only a fallback
 * when UDP is blocked, which doesn't happen between two devices on one Wi-Fi.
 */
export function minifySdp(sdp: string): string {
  const lines = sdp.split(/\r?\n/).filter((line) => line.length > 0);
  const kept = lines.filter((line) => {
    if (line.startsWith('a=candidate:') && / tcp /i.test(line)) return false;
    if (line.startsWith('a=extmap-allow-mixed')) return false;
    if (line.startsWith('a=msid-semantic')) return false;
    return true;
  });
  return kept.join('\r\n') + '\r\n';
}

export async function encodeSignalCode(desc: SignalDescription): Promise<string> {
  const payload = JSON.stringify({ t: desc.type === 'offer' ? 'o' : 'a', s: minifySdp(desc.sdp) });
  const bytes = new TextEncoder().encode(payload);
  if (typeof CompressionStream === 'undefined') {
    return bytesToBase64(bytes);
  }
  try {
    const compressed = await pipeBytes(bytes, new CompressionStream('deflate-raw'));
    return COMPRESSED_PREFIX + toBase64Url(bytesToBase64(compressed));
  } catch {
    return bytesToBase64(bytes);
  }
}

export class SignalCodeError extends Error {
  readonly reason: 'invalid' | 'unsupported';

  constructor(message: string, reason: 'invalid' | 'unsupported') {
    super(message);
    this.reason = reason;
  }
}

export async function decodeSignalCode(code: string): Promise<SignalDescription> {
  const cleaned = code.trim().replace(/\s+/g, '');
  let bytes: Uint8Array;
  try {
    if (cleaned.startsWith(COMPRESSED_PREFIX)) {
      if (typeof DecompressionStream === 'undefined') {
        throw new SignalCodeError('Bu tarayıcı sıkıştırılmış kodu açamıyor.', 'unsupported');
      }
      const compressed = base64ToBytes(fromBase64Url(cleaned.slice(COMPRESSED_PREFIX.length)));
      bytes = await pipeBytes(compressed, new DecompressionStream('deflate-raw'));
    } else {
      bytes = base64ToBytes(cleaned);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { t?: unknown; s?: unknown };
    if ((parsed.t !== 'o' && parsed.t !== 'a') || typeof parsed.s !== 'string' || !parsed.s) {
      throw new SignalCodeError('Kod eksik ya da hatalı.', 'invalid');
    }
    return { type: parsed.t === 'o' ? 'offer' : 'answer', sdp: parsed.s };
  } catch (error) {
    if (error instanceof SignalCodeError) throw error;
    throw new SignalCodeError('Kod eksik ya da hatalı.', 'invalid');
  }
}
