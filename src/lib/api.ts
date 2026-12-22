/** fetch() that gives up after `timeoutMs`, so a dead or captive Wi-Fi never leaves the UI stuck. */
export async function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Asks the server whether a room code is in use.
 * Returns null when the server cannot be reached, so callers can still try to connect.
 */
export async function checkRoomExists(roomCode: string): Promise<boolean | null> {
  try {
    const response = await fetchWithTimeout(`/api/rooms/${encodeURIComponent(roomCode)}`, {}, 5000);
    if (!response.ok) return null;
    const data = (await response.json()) as { exists?: boolean };
    return typeof data.exists === 'boolean' ? data.exists : null;
  } catch {
    return null;
  }
}

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function isLocalHostname(hostname: string): boolean {
  return LOCAL_HOSTNAMES.has(hostname);
}

export function isLocalOrigin(origin: string): boolean {
  try {
    return isLocalHostname(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/**
 * Address that other devices can use to reach this server. When the board PC opens the app
 * as http://localhost, a QR code with "localhost" would point the tablet at itself, so ask
 * the server for its address on the classroom network instead.
 * Returns null when the server does not answer, so callers keep the address they already had.
 */
export async function resolvePublicOrigin(): Promise<string | null> {
  const { origin, hostname } = window.location;
  if (!isLocalHostname(hostname)) return origin;
  try {
    const response = await fetchWithTimeout('/api/lan-info', {}, 4000);
    if (!response.ok) return null;
    const data = (await response.json()) as { lanUrls?: string[] };
    const lanUrl = Array.isArray(data.lanUrls) ? data.lanUrls.find((u) => typeof u === 'string') : undefined;
    return lanUrl || origin;
  } catch {
    return null;
  }
}

export interface LanInfo {
  /** Plain HTTP addresses of this server on the classroom network, best first. */
  lanUrls: string[];
  /** HTTPS addresses (self-signed) when the desktop app runs them; needed for the tablet's live camera. */
  httpsUrls: string[];
}

/** Network addresses of this server, or null when the page is not opened on the server itself. */
export async function fetchLanInfo(): Promise<LanInfo | null> {
  if (!isLocalHostname(window.location.hostname)) return null;
  try {
    const response = await fetchWithTimeout('/api/lan-info', {}, 4000);
    if (!response.ok) return null;
    const data = (await response.json()) as { lanUrls?: unknown; httpsUrls?: unknown };
    const strings = (value: unknown) =>
      Array.isArray(value) ? value.filter((u): u is string => typeof u === 'string') : [];
    return { lanUrls: strings(data.lanUrls), httpsUrls: strings(data.httpsUrls) };
  } catch {
    return null;
  }
}
