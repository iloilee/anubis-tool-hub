const SESSION_COOKIE_NAME = "anubis_session";
const SESSION_TTL_SECONDS = 24 * 60 * 60;
const DOWNLOAD_TOKEN_TTL_SECONDS = 120;
export const RATE_LIMIT_MAX_ATTEMPTS = 5;
export const LOCKOUT_DURATIONS_SECONDS = [
  15 * 60,
  2 * 60 * 60,
  24 * 60 * 60,
] as const;
export const RATE_LIMIT_STATE_TTL_SECONDS = 48 * 60 * 60;

export interface RateLimitState {
  failCount: number;
  strikeLevel: number;
  lockedUntil: number;
  updatedAt: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
  strikeLevel: number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/");
    const padLength = (4 - (padded.length % 4)) % 4;
    const base64 = padded + "=".repeat(padLength);
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

/**
 * Constant-time string comparison using SHA-256 digest normalization so
 * length differences do not leak timing information.
 */
export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest("SHA-256", textEncoder.encode(a)),
    crypto.subtle.digest("SHA-256", textEncoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(digestA);
  const bytesB = new Uint8Array(digestB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

export async function createSessionToken(
  secret: string,
  nowMs = Date.now(),
  jti: string = crypto.randomUUID()
): Promise<string> {
  const payload = {
    sub: "admin",
    jti,
    exp: Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS,
  };
  const payloadB64 = toBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sig));
  return `${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(
  token: string | undefined | null,
  secret: string,
  nowMs = Date.now()
): Promise<boolean> {
  return (await parseSessionToken(token, secret, nowMs)) !== null;
}

/**
 * Verifies signature + expiry and returns the session claims. `jti` is empty for
 * legacy tokens issued before server-side session tracking existed.
 */
export async function parseSessionToken(
  token: string | undefined | null,
  secret: string,
  nowMs = Date.now()
): Promise<{ jti: string; exp: number } | null> {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  const sigBytes = fromBase64Url(sigB64);
  if (!sigBytes) return null;

  const key = await importHmacKey(secret);
  const validSig = await crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes,
    textEncoder.encode(payloadB64)
  );
  if (!validSig) return null;

  const payloadBytes = fromBase64Url(payloadB64);
  if (!payloadBytes) return null;

  try {
    const parsed = JSON.parse(textDecoder.decode(payloadBytes)) as {
      sub?: unknown;
      jti?: unknown;
      exp?: unknown;
    };
    if (parsed.sub !== "admin" || typeof parsed.exp !== "number") {
      return null;
    }
    if (parsed.exp <= Math.floor(nowMs / 1000)) return null;
    return {
      jti: typeof parsed.jti === "string" ? parsed.jti : "",
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

/** Records a freshly issued session so it can be revoked on logout. */
export async function storeSession(
  db: D1Database,
  token: string,
  secret: string,
  nowMs = Date.now()
): Promise<void> {
  const claims = await parseSessionToken(token, secret, nowMs);
  if (!claims?.jti) return;
  const nowSec = Math.floor(nowMs / 1000);
  await db.batch([
    db.prepare("DELETE FROM admin_sessions WHERE expires_at <= ?").bind(nowSec),
    db
      .prepare(
        "INSERT INTO admin_sessions (jti, expires_at, created_at) VALUES (?, ?, ?)"
      )
      .bind(claims.jti, claims.exp, nowSec),
  ]);
}

/** Valid signature + not expired + still present server-side (not logged out). */
export async function isSessionActive(
  db: D1Database,
  token: string | undefined | null,
  secret: string,
  nowMs = Date.now()
): Promise<boolean> {
  const claims = await parseSessionToken(token, secret, nowMs);
  if (!claims?.jti) return false;
  const row = await db
    .prepare("SELECT 1 AS ok FROM admin_sessions WHERE jti = ? AND expires_at > ?")
    .bind(claims.jti, Math.floor(nowMs / 1000))
    .first<{ ok: number }>();
  return Boolean(row);
}

export async function revokeSession(
  db: D1Database,
  token: string | undefined | null,
  secret: string
): Promise<void> {
  const claims = await parseSessionToken(token, secret);
  if (!claims?.jti) return;
  await db.prepare("DELETE FROM admin_sessions WHERE jti = ?").bind(claims.jti).run();
}

export async function createDownloadToken(
  slug: string,
  secret: string,
  nowMs = Date.now(),
  boundIp?: string
): Promise<string> {
  const payload: { sub: string; slug: string; exp: number; ip?: string } = {
    sub: "dl",
    slug,
    exp: Math.floor(nowMs / 1000) + DOWNLOAD_TOKEN_TTL_SECONDS,
  };
  if (boundIp) {
    payload.ip = boundIp;
  }
  const payloadB64 = toBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sig));
  return `${payloadB64}.${sigB64}`;
}

export async function verifyDownloadToken(
  token: string | undefined | null,
  expectedSlug: string,
  secret: string,
  nowMs = Date.now(),
  clientIp?: string
): Promise<boolean> {
  if (!token || !secret) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;

  const [payloadB64, sigB64] = parts;
  const sigBytes = fromBase64Url(sigB64);
  if (!sigBytes) return false;

  const key = await importHmacKey(secret);
  const validSig = await crypto.subtle.verify(
    "HMAC",
    key,
    sigBytes,
    textEncoder.encode(payloadB64)
  );
  if (!validSig) return false;

  const payloadBytes = fromBase64Url(payloadB64);
  if (!payloadBytes) return false;

  try {
    const parsed = JSON.parse(textDecoder.decode(payloadBytes)) as {
      sub?: unknown;
      slug?: unknown;
      exp?: unknown;
      ip?: unknown;
    };
    if (
      parsed.sub !== "dl" ||
      parsed.slug !== expectedSlug ||
      typeof parsed.exp !== "number"
    ) {
      return false;
    }
    // IP-bound tokens only work from the network that unlocked them.
    if (parsed.ip !== undefined && parsed.ip !== clientIp) {
      return false;
    }
    return parsed.exp > Math.floor(nowMs / 1000);
  } catch {
    return false;
  }
}

export function extractSessionToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(";");
  for (const part of cookies) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function buildSessionCookie(
  token: string,
  isHttps: boolean,
  clear = false
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${clear ? "" : encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    clear ? "Max-Age=0" : `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function expandIpv6(address: string): string[] | null {
  const withoutZone = address.split("%")[0].trim().toLowerCase();
  if (!withoutZone) return null;

  const halves = withoutZone.split("::");
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right =
    halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];

  if (halves.length === 1 && left.length !== 8) return null;

  const missing = 8 - (left.length + right.length);
  if (halves.length === 2 && missing < 0) return null;

  const combined =
    halves.length === 2
      ? [...left, ...Array<string>(missing).fill("0"), ...right]
      : left;

  if (combined.length !== 8) return null;
  for (const part of combined) {
    if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
  }

  return combined.map((part) => part.padStart(4, "0").toLowerCase());
}

/**
 * Normalize client IP addresses; collapses IPv6 addresses to their /64 prefix
 * so clients rotating interface identifiers cannot bypass rate limits.
 */
export function normalizeClientIp(rawIp: string): string {
  const trimmed = rawIp.trim();
  if (!trimmed) return "127.0.0.1";

  const ipv4Mapped = trimmed.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (ipv4Mapped) {
    return ipv4Mapped[1];
  }

  if (!trimmed.includes(":")) {
    return trimmed;
  }

  const groups = expandIpv6(trimmed);
  if (!groups) {
    return trimmed.toLowerCase();
  }
  return `${groups[0]}:${groups[1]}:${groups[2]}:${groups[3]}::/64`;
}

export function getClientIp(request: Request): string {
  const raw =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "127.0.0.1";
  return normalizeClientIp(raw);
}

export function isSameOriginRequest(request: Request): boolean {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return true;
  }

  const fetchSite = request.headers.get("Sec-Fetch-Site")?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false;
  }

  const expectedOrigin = new URL(request.url).origin;
  const originHeader = request.headers.get("Origin");
  if (originHeader) {
    return originHeader === expectedOrigin;
  }

  const refererHeader = request.headers.get("Referer");
  if (refererHeader) {
    try {
      return new URL(refererHeader).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  return false;
}

export function computeNextRateLimitState(
  current: RateLimitState | null,
  nowSec: number
): RateLimitState {
  if (current && current.lockedUntil > nowSec) {
    return current;
  }

  if (!current || nowSec - current.updatedAt > RATE_LIMIT_STATE_TTL_SECONDS) {
    return {
      failCount: 1,
      strikeLevel: 0,
      lockedUntil: 0,
      updatedAt: nowSec,
    };
  }

  const nextFails = current.failCount + 1;
  if (nextFails >= RATE_LIMIT_MAX_ATTEMPTS) {
    const duration =
      LOCKOUT_DURATIONS_SECONDS[
        Math.min(current.strikeLevel, LOCKOUT_DURATIONS_SECONDS.length - 1)
      ];
    return {
      failCount: 0,
      strikeLevel: Math.min(
        current.strikeLevel + 1,
        LOCKOUT_DURATIONS_SECONDS.length
      ),
      lockedUntil: nowSec + duration,
      updatedAt: nowSec,
    };
  }

  return {
    failCount: nextFails,
    strikeLevel: current.strikeLevel,
    lockedUntil: 0,
    updatedAt: nowSec,
  };
}

export function formatLockoutRemaining(seconds: number): string {
  if (seconds >= 3600) {
    const h = Math.floor(seconds / 3600);
    const m = Math.ceil((seconds % 3600) / 60);
    if (m === 60) return `${h + 1} giờ`;
    if (m > 0) return `${h} giờ ${m} phút`;
    return `${h} giờ`;
  }
  if (seconds >= 60) {
    return `${Math.ceil(seconds / 60)} phút`;
  }
  return `${Math.max(1, seconds)} giây`;
}

export async function checkLoginRateLimit(
  db: D1Database,
  rateKey: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<RateLimitCheckResult> {
  const row = await db
    .prepare(
      "SELECT fail_count, strike_level, locked_until, updated_at FROM rate_limits WHERE rate_key = ?"
    )
    .bind(rateKey)
    .first<{
      fail_count: number;
      strike_level: number;
      locked_until: number;
      updated_at: number;
    }>();

  if (!row) {
    return {
      allowed: true,
      remainingAttempts: RATE_LIMIT_MAX_ATTEMPTS,
      retryAfterSeconds: 0,
      strikeLevel: 0,
    };
  }

  if (row.locked_until > nowSec) {
    return {
      allowed: false,
      remainingAttempts: 0,
      retryAfterSeconds: row.locked_until - nowSec,
      strikeLevel: Number(row.strike_level ?? 0),
    };
  }

  if (nowSec - Number(row.updated_at ?? 0) > RATE_LIMIT_STATE_TTL_SECONDS) {
    return {
      allowed: true,
      remainingAttempts: RATE_LIMIT_MAX_ATTEMPTS,
      retryAfterSeconds: 0,
      strikeLevel: 0,
    };
  }

  const failCount = Number(row.fail_count ?? 0);
  return {
    allowed: true,
    remainingAttempts: Math.max(0, RATE_LIMIT_MAX_ATTEMPTS - failCount),
    retryAfterSeconds: 0,
    strikeLevel: Number(row.strike_level ?? 0),
  };
}

export async function recordFailedLogin(
  db: D1Database,
  rateKey: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<RateLimitCheckResult> {
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (rate_key, fail_count, strike_level, locked_until, updated_at)
       VALUES (?, 1, 0, 0, ?)
       ON CONFLICT(rate_key) DO UPDATE SET
         fail_count = CASE
           WHEN rate_limits.locked_until > excluded.updated_at THEN rate_limits.fail_count
           WHEN excluded.updated_at - rate_limits.updated_at > ${RATE_LIMIT_STATE_TTL_SECONDS} THEN 1
           WHEN rate_limits.fail_count + 1 >= ${RATE_LIMIT_MAX_ATTEMPTS} THEN 0
           ELSE rate_limits.fail_count + 1
         END,
         strike_level = CASE
           WHEN rate_limits.locked_until > excluded.updated_at THEN rate_limits.strike_level
           WHEN excluded.updated_at - rate_limits.updated_at > ${RATE_LIMIT_STATE_TTL_SECONDS} THEN 0
           WHEN rate_limits.fail_count + 1 >= ${RATE_LIMIT_MAX_ATTEMPTS} THEN MIN(rate_limits.strike_level + 1, ${LOCKOUT_DURATIONS_SECONDS.length})
           ELSE rate_limits.strike_level
         END,
         locked_until = CASE
           WHEN rate_limits.locked_until > excluded.updated_at THEN rate_limits.locked_until
           WHEN excluded.updated_at - rate_limits.updated_at > ${RATE_LIMIT_STATE_TTL_SECONDS} THEN 0
           WHEN rate_limits.fail_count + 1 >= ${RATE_LIMIT_MAX_ATTEMPTS} THEN excluded.updated_at + (
             CASE
               WHEN rate_limits.strike_level = 0 THEN ${LOCKOUT_DURATIONS_SECONDS[0]}
               WHEN rate_limits.strike_level = 1 THEN ${LOCKOUT_DURATIONS_SECONDS[1]}
               ELSE ${LOCKOUT_DURATIONS_SECONDS[2]}
             END
           )
           ELSE 0
         END,
         updated_at = CASE
           WHEN rate_limits.locked_until > excluded.updated_at THEN rate_limits.updated_at
           ELSE excluded.updated_at
         END
       RETURNING fail_count, strike_level, locked_until, updated_at`
    )
    .bind(rateKey, nowSec)
    .first<{
      fail_count: number;
      strike_level: number;
      locked_until: number;
      updated_at: number;
    }>();

  await db
    .prepare("DELETE FROM rate_limits WHERE locked_until <= ? AND updated_at < ?")
    .bind(nowSec, nowSec - RATE_LIMIT_STATE_TTL_SECONDS)
    .run();

  const failCount = Number(row?.fail_count ?? 1);
  const strikeLevel = Number(row?.strike_level ?? 0);
  const lockedUntil = Number(row?.locked_until ?? 0);
  const isLocked = lockedUntil > nowSec;

  return {
    allowed: !isLocked,
    remainingAttempts: isLocked
      ? 0
      : Math.max(0, RATE_LIMIT_MAX_ATTEMPTS - failCount),
    retryAfterSeconds: isLocked ? lockedUntil - nowSec : 0,
    strikeLevel,
  };
}

export async function clearLoginAttempts(
  db: D1Database,
  rateKey: string
): Promise<void> {
  await db.prepare("DELETE FROM rate_limits WHERE rate_key = ?").bind(rateKey).run();
}
