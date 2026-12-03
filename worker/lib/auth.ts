const SESSION_COOKIE_NAME = "anubis_session";
const SESSION_TTL_SECONDS = 24 * 60 * 60;
const DOWNLOAD_TOKEN_TTL_SECONDS = 120;
const RATE_LIMIT_WINDOW_SECONDS = 15 * 60;
const RATE_LIMIT_MAX_ATTEMPTS = 8;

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
  nowMs = Date.now()
): Promise<string> {
  const payload = {
    sub: "admin",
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
      exp?: unknown;
    };
    if (parsed.sub !== "admin" || typeof parsed.exp !== "number") {
      return false;
    }
    return parsed.exp > Math.floor(nowMs / 1000);
  } catch {
    return false;
  }
}

export async function createDownloadToken(
  slug: string,
  secret: string,
  nowMs = Date.now()
): Promise<string> {
  const payload = {
    sub: "dl",
    slug,
    exp: Math.floor(nowMs / 1000) + DOWNLOAD_TOKEN_TTL_SECONDS,
  };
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
  nowMs = Date.now()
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
    };
    if (
      parsed.sub !== "dl" ||
      parsed.slug !== expectedSlug ||
      typeof parsed.exp !== "number"
    ) {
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
    "SameSite=Lax",
    clear ? "Max-Age=0" : `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "127.0.0.1"
  );
}

export async function checkLoginRateLimit(
  db: D1Database,
  ip: string
): Promise<{ allowed: boolean; remaining: number }> {
  const cutoff = Math.floor(Date.now() / 1000) - RATE_LIMIT_WINDOW_SECONDS;
  await db
    .prepare("DELETE FROM login_attempts WHERE attempted_at < ?")
    .bind(cutoff)
    .run();

  const row = await db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM login_attempts WHERE ip = ? AND attempted_at >= ?"
    )
    .bind(ip, cutoff)
    .first<{ cnt: number }>();

  const attempts = Number(row?.cnt ?? 0);
  return {
    allowed: attempts < RATE_LIMIT_MAX_ATTEMPTS,
    remaining: Math.max(0, RATE_LIMIT_MAX_ATTEMPTS - attempts),
  };
}

export async function recordFailedLogin(db: D1Database, ip: string): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare("INSERT INTO login_attempts (ip, attempted_at) VALUES (?, ?)")
    .bind(ip, now)
    .run();
}

export async function clearLoginAttempts(db: D1Database, ip: string): Promise<void> {
  await db.prepare("DELETE FROM login_attempts WHERE ip = ?").bind(ip).run();
}
