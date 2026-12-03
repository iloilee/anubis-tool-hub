import { Hono, type Context } from "hono";
import { z } from "zod";
import {
  buildSessionCookie,
  checkLoginRateLimit,
  clearLoginAttempts,
  constantTimeEqual,
  createDownloadToken,
  createSessionToken,
  extractSessionToken,
  formatLockoutRemaining,
  getClientIp,
  isSameOriginRequest,
  isSessionActive,
  recordFailedLogin,
  revokeSession,
  storeSession,
  verifyDownloadToken,
} from "./lib/auth";
import {
  ensureFreshGithubTool,
  fetchAuthenticatedReleaseAsset,
  syncGithubRelease,
} from "./lib/github";
import {
  ensureFreshVendorTool,
  isVendorAutoSyncTool,
  selectCronSyncBatch,
  syncVendorTool,
} from "./lib/vendorSync";
import {
  RUSTDESK_SLUG,
  buildRustDeskFilename,
  buildRustDeskInstallScript,
  buildToolDownloadScript,
  buildToolPinPromptScript,
  escapePsSingleQuoted,
  getMasterInternalPin,
  isRustDeskConfigured,
  isToolProtected,
} from "./lib/rustdesk";
import {
  MAX_PART_BYTES,
  multipartAbortSchema,
  multipartCompleteSchema,
  multipartInitSchema,
  r2UploadKeySchema,
  sanitizeFilename,
  slugSchema,
  toolInputSchema,
} from "./lib/validation";
import type { Env, ToolRow } from "./types";

const MAX_R2_UPLOAD_BYTES = 90 * 1024 * 1024; // 90 MB

const app = new Hono<{ Bindings: Env }>();

function safeWaitUntil(c: Context<{ Bindings: Env }>, promise: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(promise);
  } catch {
    // Ignore when running outside Workers runtime (e.g. unit tests)
  }
}

function bytesToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

async function ensureFreshTool(
  db: D1Database,
  tool: ToolRow,
  githubToken?: string
): Promise<ToolRow> {
  if (tool.source_type === "github_release") {
    return ensureFreshGithubTool(db, tool, githubToken);
  }
  if (isVendorAutoSyncTool(tool)) {
    return ensureFreshVendorTool(db, tool, githubToken);
  }
  return tool;
}

function serializePublicTool(tool: ToolRow, env: Env) {
  const protectedByPin = isToolProtected(tool, env);
  const hideUpstream = protectedByPin && tool.slug !== RUSTDESK_SLUG;

  return {
    id: tool.id,
    slug: tool.slug,
    name: tool.name,
    description: tool.description,
    category: tool.category,
    source_type: tool.source_type,
    github_repo: hideUpstream ? null : tool.github_repo,
    release_page_url: hideUpstream ? null : tool.release_page_url,
    version: tool.version,
    filename: tool.filename,
    file_size: tool.file_size,
    sha256: tool.sha256,
    downloads: tool.downloads,
    synced_at: tool.synced_at,
    updated_at: tool.updated_at,
    is_internal: tool.is_internal === 1,
    requires_pin: protectedByPin,
  };
}

async function verifyInternalPin(
  c: Context<{ Bindings: Env }>,
  pin: string
): Promise<
  | { ok: true }
  | {
      ok: false;
      status: 401 | 429;
      error: string;
      retryAfterSeconds?: number;
    }
> {
  const rateKey = `pin:internal:${getClientIp(c.req.raw)}`;
  const rate = await checkLoginRateLimit(c.env.DB, rateKey);
  if (!rate.allowed) {
    return {
      ok: false,
      status: 429,
      retryAfterSeconds: rate.retryAfterSeconds,
      error: `Quá nhiều lần nhập sai mã PIN. Vui lòng thử lại sau ${formatLockoutRemaining(rate.retryAfterSeconds)}.`,
    };
  }

  const expectedPin = getMasterInternalPin(c.env) || "";
  const isSixDigits = /^\d{6}$/.test(pin);
  const match =
    isSixDigits &&
    expectedPin.length > 0 &&
    (await constantTimeEqual(pin, expectedPin));

  if (!match) {
    const after = await recordFailedLogin(c.env.DB, rateKey);
    if (!after.allowed) {
      return {
        ok: false,
        status: 429,
        retryAfterSeconds: after.retryAfterSeconds,
        error: `Quá nhiều lần nhập sai mã PIN. Tạm khóa ${formatLockoutRemaining(after.retryAfterSeconds)}.`,
      };
    }
    return {
      ok: false,
      status: 401,
      error: `Mã PIN 6 số không đúng (còn ${after.remainingAttempts} lần thử trước khi bị khóa).`,
    };
  }

  await clearLoginAttempts(c.env.DB, rateKey);
  return { ok: true };
}

const CSP_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// Global security headers (recreate Response so immutable asset/R2 headers are covered too)
app.use("*", async (c, next) => {
  await next();
  const headers = new Headers(c.res.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
  );
  headers.set("Content-Security-Policy", CSP_POLICY);
  if (new URL(c.req.url).protocol === "https:") {
    headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains"
    );
  }
  c.res = new Response(c.res.body, {
    status: c.res.status,
    statusText: c.res.statusText,
    headers,
  });
});

// Require admin session + same-origin check on /api/admin/*
app.use("/api/admin/*", async (c, next) => {
  if (!isSameOriginRequest(c.req.raw)) {
    return c.json({ error: "Yêu cầu không hợp lệ (Origin mismatch)" }, 403);
  }
  const token = extractSessionToken(c.req.header("Cookie"));
  const secret = c.env.SESSION_SECRET;
  const ok = await isSessionActive(c.env.DB, token, secret);
  if (!ok) {
    return c.json({ error: "Chưa đăng nhập Admin" }, 401);
  }
  await next();
});

// ================= PUBLIC API =================
app.get("/api/tools", async (c) => {
  const q = (c.req.query("q") || "").trim().toLowerCase();
  const category = (c.req.query("category") || "").trim().toLowerCase();

  const { results } = await c.env.DB.prepare(
    "SELECT * FROM tools WHERE is_active = 1 ORDER BY sort_order ASC, id DESC"
  ).all<ToolRow>();

  // Serve directly from D1 (~30ms, 0 outbound subrequests); Cron Trigger handles background auto-sync.
  const filtered = (results || []).filter((tool) => {
    if (category && category !== "all" && tool.category !== category) {
      return false;
    }
    if (q) {
      const hay = `${tool.name} ${tool.slug} ${tool.description} ${tool.filename} ${tool.category}`.toLowerCase();
      return hay.includes(q);
    }
    return true;
  });

  return c.json({
    domain: c.env.APP_DOMAIN || new URL(c.req.url).host,
    tools: filtered.map((tool) => serializePublicTool(tool, c.env)),
  });
});

app.post("/api/tools/:slug/verify-pin", async (c) => {
  const slug = c.req.param("slug").trim().toLowerCase();
  if (!slugSchema.safeParse(slug).success) {
    return c.json({ error: "Không tìm thấy tool yêu cầu PIN" }, 404);
  }

  const tool = await c.env.DB.prepare(
    "SELECT id, slug, is_internal FROM tools WHERE slug = ? AND is_active = 1"
  )
    .bind(slug)
    .first<Pick<ToolRow, "id" | "slug" | "is_internal">>();

  if (!tool || !isToolProtected(tool, c.env)) {
    return c.json({ error: "Không tìm thấy tool yêu cầu PIN" }, 404);
  }

  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: "Dữ liệu không hợp lệ" }, 400);
  }

  const parsed = z.object({ pin: z.string().trim() }).safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: "Vui lòng nhập mã PIN 6 số" }, 400);
  }

  const result = await verifyInternalPin(c, parsed.data.pin);
  c.header("Cache-Control", "no-store");
  if (!result.ok) {
    if (result.retryAfterSeconds) {
      c.header("Retry-After", String(result.retryAfterSeconds));
    }
    return c.json({ error: result.error }, result.status);
  }

  if (!c.env.SESSION_SECRET) {
    return c.json({ error: "Máy chủ chưa cấu hình SESSION_SECRET" }, 500);
  }

  const token = await createDownloadToken(
    tool.slug,
    c.env.SESSION_SECRET,
    undefined,
    getClientIp(c.req.raw)
  );
  return c.json({ ok: true, token });
});

// ================= AUTH API =================
app.get("/api/auth/me", async (c) => {
  const token = extractSessionToken(c.req.header("Cookie"));
  const authenticated = await isSessionActive(
    c.env.DB,
    token,
    c.env.SESSION_SECRET
  );
  return c.json({ authenticated });
});

app.post("/api/auth/login", async (c) => {
  const rateKey = `login:admin:${getClientIp(c.req.raw)}`;
  const rate = await checkLoginRateLimit(c.env.DB, rateKey);
  if (!rate.allowed) {
    return c.json(
      {
        error: `Quá nhiều lần thử sai. Vui lòng thử lại sau ${formatLockoutRemaining(rate.retryAfterSeconds)}.`,
      },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(rate.retryAfterSeconds),
        },
      }
    );
  }

  const bodySchema = z.object({
    password: z.string().min(1, "Vui lòng nhập mật khẩu"),
  });

  let parsedBody: z.infer<typeof bodySchema>;
  try {
    const raw = await c.req.json();
    parsedBody = bodySchema.parse(raw);
  } catch {
    return c.json({ error: "Dữ liệu đăng nhập không hợp lệ" }, 400);
  }

  const adminPassword = c.env.ADMIN_PASSWORD;
  const sessionSecret = c.env.SESSION_SECRET;
  if (!adminPassword || !sessionSecret) {
    return c.json({ error: "Máy chủ chưa cấu hình ADMIN_PASSWORD / SESSION_SECRET" }, 500);
  }

  const match = await constantTimeEqual(parsedBody.password, adminPassword);
  if (!match) {
    const after = await recordFailedLogin(c.env.DB, rateKey);
    if (!after.allowed) {
      return c.json(
        {
          error: `Quá nhiều lần thử sai. Tạm khóa ${formatLockoutRemaining(after.retryAfterSeconds)}.`,
        },
        {
          status: 429,
          headers: {
            "Cache-Control": "no-store",
            "Retry-After": String(after.retryAfterSeconds),
          },
        }
      );
    }
    return c.json(
      {
        error: `Sai mật khẩu Admin (còn ${after.remainingAttempts} lần thử trước khi bị khóa).`,
      },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  await clearLoginAttempts(c.env.DB, rateKey);
  const token = await createSessionToken(sessionSecret);
  await storeSession(c.env.DB, token, sessionSecret);
  const isHttps = new URL(c.req.url).protocol === "https:";
  c.header("Set-Cookie", buildSessionCookie(token, isHttps));
  return c.json({ authenticated: true });
});

app.post("/api/auth/logout", async (c) => {
  if (!isSameOriginRequest(c.req.raw)) {
    return c.json({ error: "Yêu cầu không hợp lệ (Origin mismatch)" }, 403);
  }
  await revokeSession(
    c.env.DB,
    extractSessionToken(c.req.header("Cookie")),
    c.env.SESSION_SECRET
  );
  const isHttps = new URL(c.req.url).protocol === "https:";
  c.header("Set-Cookie", buildSessionCookie("", isHttps, true));
  return c.json({ authenticated: false });
});

// ================= ADMIN API =================
app.get("/api/admin/tools", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT * FROM tools ORDER BY sort_order ASC, id DESC"
  ).all<ToolRow>();
  return c.json({ tools: results || [] });
});

app.post("/api/admin/tools", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: "JSON không hợp lệ" }, 400);
  }

  const parsed = toolInputSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || "Dữ liệu không hợp lệ" },
      400
    );
  }

  const data = parsed.data;
  const existing = await c.env.DB.prepare(
    "SELECT id FROM tools WHERE slug = ?"
  )
    .bind(data.slug)
    .first<{ id: number }>();

  if (existing) {
    return c.json({ error: `Slug '${data.slug}' đã tồn tại` }, 409);
  }

  const insertResult = await c.env.DB.prepare(
    `INSERT INTO tools (
       slug, name, description, category, source_type,
       github_repo, github_asset_pattern, r2_key, external_url,
       version, filename, file_size, sha256, is_active, is_internal, sort_order
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      data.slug,
      data.name,
      data.description,
      data.category,
      data.source_type,
      data.source_type === "github_release" ? data.github_repo : null,
      data.source_type === "github_release" ? data.github_asset_pattern : null,
      data.source_type === "r2" ? data.r2_key : null,
      data.source_type === "external" ? data.external_url : null,
      data.version,
      data.filename,
      data.file_size,
      data.sha256,
      data.is_active ? 1 : 0,
      data.is_internal ? 1 : 0,
      data.sort_order
    )
    .run();

  const newId = Number(insertResult.meta.last_row_id);
  let created = await c.env.DB.prepare("SELECT * FROM tools WHERE id = ?")
    .bind(newId)
    .first<ToolRow>();

  if (created && created.source_type === "github_release") {
    created = await syncGithubRelease(c.env.DB, created, c.env.GITHUB_TOKEN);
  }

  return c.json({ tool: created }, 201);
});

app.put("/api/admin/tools/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: "ID không hợp lệ" }, 400);
  }

  const current = await c.env.DB.prepare("SELECT * FROM tools WHERE id = ?")
    .bind(id)
    .first<ToolRow>();
  if (!current) {
    return c.json({ error: "Không tìm thấy tool" }, 404);
  }

  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: "JSON không hợp lệ" }, 400);
  }

  const parsed = toolInputSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || "Dữ liệu không hợp lệ" },
      400
    );
  }

  const data = parsed.data;
  const conflict = await c.env.DB.prepare(
    "SELECT id FROM tools WHERE slug = ? AND id != ?"
  )
    .bind(data.slug, id)
    .first<{ id: number }>();

  if (conflict) {
    return c.json({ error: `Slug '${data.slug}' đã được sử dụng` }, 409);
  }

  const newR2Key = data.source_type === "r2" ? data.r2_key : null;
  if (current.r2_key && current.r2_key !== newR2Key) {
    safeWaitUntil(c, c.env.FILES.delete(current.r2_key));
  }

  const githubChanged =
    data.source_type === "github_release" &&
    (current.source_type !== "github_release" ||
      current.github_repo !== data.github_repo ||
      current.github_asset_pattern !== data.github_asset_pattern);

  await c.env.DB.prepare(
    `UPDATE tools
     SET slug = ?,
         name = ?,
         description = ?,
         category = ?,
         source_type = ?,
         github_repo = ?,
         github_asset_pattern = ?,
         r2_key = ?,
         external_url = ?,
         version = ?,
         filename = ?,
         file_size = ?,
         sha256 = ?,
         is_active = ?,
         is_internal = ?,
         sort_order = ?,
         synced_at = ?,
         updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(
      data.slug,
      data.name,
      data.description,
      data.category,
      data.source_type,
      data.source_type === "github_release" ? data.github_repo : null,
      data.source_type === "github_release" ? data.github_asset_pattern : null,
      newR2Key,
      data.source_type === "external" ? data.external_url : null,
      data.version,
      data.filename,
      data.file_size,
      data.sha256,
      data.is_active ? 1 : 0,
      data.is_internal ? 1 : 0,
      data.sort_order,
      githubChanged ? null : current.synced_at,
      id
    )
    .run();

  let updated = await c.env.DB.prepare("SELECT * FROM tools WHERE id = ?")
    .bind(id)
    .first<ToolRow>();

  if (updated && updated.source_type === "github_release" && githubChanged) {
    updated = await syncGithubRelease(c.env.DB, updated, c.env.GITHUB_TOKEN);
  }

  return c.json({ tool: updated });
});

app.delete("/api/admin/tools/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: "ID không hợp lệ" }, 400);
  }

  const current = await c.env.DB.prepare("SELECT * FROM tools WHERE id = ?")
    .bind(id)
    .first<ToolRow>();
  if (!current) {
    return c.json({ error: "Không tìm thấy tool" }, 404);
  }

  await c.env.DB.prepare("DELETE FROM tools WHERE id = ?").bind(id).run();
  if (current.r2_key) {
    safeWaitUntil(c, c.env.FILES.delete(current.r2_key));
  }

  return c.json({ deleted: true });
});

app.post("/api/admin/tools/:id/sync", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return c.json({ error: "ID không hợp lệ" }, 400);
  }

  const current = await c.env.DB.prepare("SELECT * FROM tools WHERE id = ?")
    .bind(id)
    .first<ToolRow>();
  if (!current) {
    return c.json({ error: "Không tìm thấy tool" }, 404);
  }

  if (current.source_type === "github_release") {
    const refreshed = await syncGithubRelease(
      c.env.DB,
      current,
      c.env.GITHUB_TOKEN
    );
    return c.json({ tool: refreshed });
  }

  if (isVendorAutoSyncTool(current)) {
    const refreshed = await syncVendorTool(
      c.env.DB,
      current,
      c.env.GITHUB_TOKEN
    );
    return c.json({ tool: refreshed });
  }

  return c.json(
    { error: "Tool này không dùng nguồn tự động đồng bộ" },
    400
  );
});

app.post("/api/admin/upload", async (c) => {
  let formData: FormData;
  try {
    formData = await c.req.formData();
  } catch {
    return c.json({ error: "Body multipart/form-data không hợp lệ" }, 400);
  }

  const entry = formData.get("file");
  if (!entry || typeof entry === "string") {
    return c.json({ error: "Thiếu file upload" }, 400);
  }

  const file = entry as File;
  if (file.size <= 0) {
    return c.json({ error: "File rỗng" }, 400);
  }
  if (file.size > MAX_R2_UPLOAD_BYTES) {
    return c.json(
      { error: "File vượt quá giới hạn 90 MB cho upload trực tiếp qua Worker" },
      413
    );
  }

  const filename = sanitizeFilename(file.name);
  const buffer = await file.arrayBuffer();
  const sha256 = bytesToHex(await crypto.subtle.digest("SHA-256", buffer));
  const r2Key = `uploads/${crypto.randomUUID()}/${filename}`;
  const contentType = file.type || "application/octet-stream";

  await c.env.FILES.put(r2Key, buffer, {
    httpMetadata: { contentType },
    customMetadata: { originalName: filename, sha256 },
  });

  return c.json({
    r2_key: r2Key,
    filename,
    file_size: file.size,
    sha256,
    content_type: contentType,
  });
});

app.post("/api/admin/upload/multipart/init", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: "JSON không hợp lệ" }, 400);
  }

  const parsed = multipartInitSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || "Thông tin khởi tạo upload không hợp lệ" },
      400
    );
  }

  const filename = sanitizeFilename(parsed.data.filename);
  const contentType = parsed.data.content_type;
  const r2Key = `uploads/${crypto.randomUUID()}/${filename}`;

  try {
    const upload = await c.env.FILES.createMultipartUpload(r2Key, {
      httpMetadata: { contentType },
      customMetadata: { originalName: filename },
    });
    return c.json({
      upload_id: upload.uploadId,
      r2_key: r2Key,
      filename,
    });
  } catch {
    return c.json({ error: "Không thể khởi tạo phiên multipart upload trên R2" }, 500);
  }
});

app.put("/api/admin/upload/multipart/part", async (c) => {
  const keyResult = r2UploadKeySchema.safeParse(c.req.query("key") || "");
  if (!keyResult.success) {
    return c.json({ error: "R2 key không hợp lệ" }, 400);
  }

  const uploadId = (c.req.query("uploadId") || "").trim();
  if (!uploadId) {
    return c.json({ error: "Thiếu uploadId" }, 400);
  }

  const partNumber = Number(c.req.query("partNumber"));
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
    return c.json({ error: "partNumber không hợp lệ (1-10000)" }, 400);
  }

  let buf: ArrayBuffer;
  try {
    buf = await c.req.arrayBuffer();
  } catch {
    return c.json({ error: "Không đọc được dữ liệu chunk" }, 400);
  }

  if (buf.byteLength <= 0 || buf.byteLength > MAX_PART_BYTES) {
    return c.json(
      { error: "Kích thước chunk phải từ 1 byte đến tối đa 25 MB" },
      413
    );
  }

  try {
    const multipart = c.env.FILES.resumeMultipartUpload(keyResult.data, uploadId);
    const uploadedPart = await multipart.uploadPart(partNumber, buf);
    return c.json({
      partNumber: uploadedPart.partNumber,
      etag: uploadedPart.etag,
    });
  } catch {
    return c.json({ error: `Không thể ghi chunk #${partNumber} lên R2` }, 500);
  }
});

app.post("/api/admin/upload/multipart/complete", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: "JSON không hợp lệ" }, 400);
  }

  const parsed = multipartCompleteSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json(
      { error: parsed.error.issues[0]?.message || "Dữ liệu hoàn tất upload không hợp lệ" },
      400
    );
  }

  const { r2_key, upload_id, filename, file_size, sha256, parts } = parsed.data;
  const sortedParts = [...parts].sort((a, b) => a.partNumber - b.partNumber);

  try {
    const multipart = c.env.FILES.resumeMultipartUpload(r2_key, upload_id);
    const completed = await multipart.complete(sortedParts);
    const actualSize =
      typeof completed?.size === "number" && completed.size > 0
        ? completed.size
        : file_size;
    return c.json({
      r2_key,
      filename: sanitizeFilename(filename),
      file_size: actualSize,
      sha256,
    });
  } catch {
    return c.json({ error: "Không thể ghép các phần upload trên R2" }, 500);
  }
});

app.post("/api/admin/upload/multipart/abort", async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return c.json({ error: "JSON không hợp lệ" }, 400);
  }

  const parsed = multipartAbortSchema.safeParse(raw);
  if (!parsed.success) {
    return c.json({ error: "Thông tin hủy upload không hợp lệ" }, 400);
  }

  try {
    const multipart = c.env.FILES.resumeMultipartUpload(
      parsed.data.r2_key,
      parsed.data.upload_id
    );
    await multipart.abort();
  } catch {
    // Best-effort abort; ignore if already completed or expired
  }

  return c.json({ aborted: true });
});

// ================= DOWNLOAD & POWERSHELL ENDPOINTS =================
async function handleDownload(
  c: Context<{ Bindings: Env }>,
  rawSlug: string,
  formPin?: string
) {
  const slug = rawSlug.trim().toLowerCase();
  const tool = await c.env.DB.prepare(
    "SELECT * FROM tools WHERE slug = ? AND is_active = 1"
  )
    .bind(slug)
    .first<ToolRow>();

  if (!tool) {
    return c.json({ error: `Không tìm thấy tool '${slug}'` }, 404);
  }

  const protectedByPin = isToolProtected(tool, c.env);

  if (protectedByPin) {
    const tokenOk = await verifyDownloadToken(
      c.req.query("t"),
      tool.slug,
      c.env.SESSION_SECRET,
      undefined,
      getClientIp(c.req.raw)
    );

    if (!tokenOk) {
      const providedPin = (
        c.req.header("X-Tool-Pin") ||
        formPin ||
        ""
      ).trim();

      const isBrowserHtml =
        c.req.method === "GET" &&
        (c.req.header("Accept") || "").includes("text/html");

      if (!providedPin) {
        if (isBrowserHtml) {
          return c.redirect(`/?unlock=${encodeURIComponent(tool.slug)}`, 302);
        }
        return c.json(
          { error: "Tool này yêu cầu mã PIN 6 số" },
          { status: 401, headers: { "Cache-Control": "no-store" } }
        );
      }

      const pinResult = await verifyInternalPin(c, providedPin);
      if (!pinResult.ok) {
        if (isBrowserHtml) {
          return c.redirect(`/?unlock=${encodeURIComponent(tool.slug)}`, 302);
        }
        const headers: Record<string, string> = { "Cache-Control": "no-store" };
        if (pinResult.retryAfterSeconds) {
          headers["Retry-After"] = String(pinResult.retryAfterSeconds);
        }
        return c.json(
          { error: pinResult.error },
          { status: pinResult.status, headers }
        );
      }
    }
  }

  safeWaitUntil(
    c,
    c.env.DB.prepare("UPDATE tools SET downloads = downloads + 1 WHERE id = ?")
      .bind(tool.id)
      .run()
  );

  if (tool.source_type === "r2") {
    if (!tool.r2_key) {
      return c.json({ error: "File R2 chưa được cấu hình" }, 404);
    }
    const obj = await c.env.FILES.get(tool.r2_key);
    if (!obj) {
      return c.json({ error: "Không tìm thấy object trên R2" }, 404);
    }

    const downloadName = sanitizeFilename(tool.filename || `${tool.slug}.bin`);
    const headers = new Headers();
    headers.set(
      "Content-Type",
      obj.httpMetadata?.contentType || "application/octet-stream"
    );
    headers.set("Content-Disposition", `attachment; filename="${downloadName}"`);
    headers.set(
      "Cache-Control",
      protectedByPin ? "no-store" : "public, max-age=3600"
    );
    if (obj.httpEtag) {
      headers.set("ETag", obj.httpEtag);
    }
    if (typeof obj.size === "number") {
      headers.set("Content-Length", String(obj.size));
    }
    return new Response(obj.body, { status: 200, headers });
  }

  if (tool.source_type === "github_release") {
    let fresh = tool;
    if (!tool.cached_download_url) {
      fresh = await ensureFreshGithubTool(c.env.DB, tool, c.env.GITHUB_TOKEN);
    } else {
      safeWaitUntil(
        c,
        ensureFreshGithubTool(c.env.DB, tool, c.env.GITHUB_TOKEN)
      );
    }
    if (!fresh.cached_download_url) {
      return c.json({ error: "Không lấy được link tải từ GitHub Releases" }, 502);
    }

    if (protectedByPin) {
      let upstream: Response | null = null;
      if (c.env.GITHUB_TOKEN && tool.github_repo) {
        try {
          upstream = await fetchAuthenticatedReleaseAsset(
            tool.github_repo,
            tool.github_asset_pattern,
            c.env.GITHUB_TOKEN
          );
        } catch {
          upstream = null;
        }
      }
      if (!upstream || !upstream.ok) {
        upstream = await fetch(fresh.cached_download_url, {
          redirect: "follow",
          headers: { "User-Agent": "anubis-tool-hub/1.0" },
        });
      }
      if (!upstream.ok || !upstream.body) {
        return c.json(
          { error: "Không tải được file từ GitHub Releases" },
          502
        );
      }

      const downloadName =
        tool.slug === RUSTDESK_SLUG && isRustDeskConfigured(c.env)
          ? buildRustDeskFilename(c.env.RUSTDESK_HOST!, c.env.RUSTDESK_KEY!)
          : sanitizeFilename(fresh.filename || `${tool.slug}.exe`);

      const headers = new Headers();
      headers.set("Content-Type", "application/octet-stream");
      headers.set("Content-Disposition", `attachment; filename="${downloadName}"`);
      headers.set("Cache-Control", "no-store");
      const contentLength = upstream.headers.get("Content-Length");
      if (contentLength) {
        headers.set("Content-Length", contentLength);
      }
      return new Response(upstream.body, { status: 200, headers });
    }

    return c.redirect(fresh.cached_download_url, 302);
  }

  if (tool.source_type === "external" && tool.external_url) {
    safeWaitUntil(c, ensureFreshVendorTool(c.env.DB, tool, c.env.GITHUB_TOKEN));
    if (protectedByPin) {
      c.header("Cache-Control", "no-store");
    }
    return c.redirect(tool.external_url, 302);
  }

  return c.json({ error: "Nguồn tải không hợp lệ" }, 500);
}

app.get("/d/:slug", (c) => handleDownload(c, c.req.param("slug")));

app.post("/d/:slug", async (c) => {
  let pin = "";
  try {
    const body = await c.req.parseBody();
    if (typeof body.pin === "string") {
      pin = body.pin;
    }
  } catch {
    pin = "";
  }
  return handleDownload(c, c.req.param("slug"), pin);
});

app.get("/ps/:slug", async (c) => {
  const slugParsed = slugSchema.safeParse(c.req.param("slug"));
  if (!slugParsed.success) {
    return c.text("Write-Error 'Invalid tool slug.'", 400, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    });
  }
  const slug = slugParsed.data;

  let tool = await c.env.DB.prepare(
    "SELECT * FROM tools WHERE slug = ? AND is_active = 1"
  )
    .bind(slug)
    .first<ToolRow>();

  if (!tool) {
    return c.text(
      `Write-Error 'Tool ${escapePsSingleQuoted(slug)} not found.'`,
      404,
      {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      }
    );
  }

  const origin = new URL(c.req.url).origin;

  if (isToolProtected(tool, c.env)) {
    const providedPin = (c.req.header("X-Tool-Pin") || "").trim();

    if (!providedPin) {
      return c.text(buildToolPinPromptScript(origin, tool.slug, tool.name), 200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      });
    }

    const pinResult = await verifyInternalPin(c, providedPin);
    if (!pinResult.ok) {
      const headers: Record<string, string> = {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      };
      if (pinResult.retryAfterSeconds) {
        headers["Retry-After"] = String(pinResult.retryAfterSeconds);
      }
      return c.text(
        `Write-Error '${escapePsSingleQuoted(pinResult.error)}'`,
        pinResult.status,
        headers
      );
    }

    if (tool.source_type === "github_release" && !tool.cached_download_url) {
      tool = await ensureFreshTool(c.env.DB, tool, c.env.GITHUB_TOKEN);
    } else {
      safeWaitUntil(c, ensureFreshTool(c.env.DB, tool, c.env.GITHUB_TOKEN));
    }

    if (
      tool.slug === RUSTDESK_SLUG &&
      isRustDeskConfigured(c.env) &&
      tool.source_type === "github_release"
    ) {
      if (!tool.cached_download_url) {
        return c.text(
          `Write-Error 'Khong lay duoc link tai ${escapePsSingleQuoted(tool.slug)} tu GitHub Releases.'`,
          502,
          {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
          }
        );
      }

      safeWaitUntil(
        c,
        c.env.DB.prepare("UPDATE tools SET downloads = downloads + 1 WHERE id = ?")
          .bind(tool.id)
          .run()
      );

      const rustdeskFilename = buildRustDeskFilename(
        c.env.RUSTDESK_HOST!,
        c.env.RUSTDESK_KEY!
      );

      return c.text(
        buildRustDeskInstallScript(
          tool.cached_download_url,
          rustdeskFilename,
          tool.version || "latest"
        ),
        200,
        {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        }
      );
    }

    if (!c.env.SESSION_SECRET) {
      return c.text("Write-Error 'Server missing SESSION_SECRET.'", 500, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      });
    }

    const dlToken = await createDownloadToken(
      tool.slug,
      c.env.SESSION_SECRET,
      undefined,
      getClientIp(c.req.raw)
    );
    const filename = sanitizeFilename(tool.filename || `${tool.slug}.exe`);
    const downloadUrl = `${origin}/d/${tool.slug}?t=${encodeURIComponent(dlToken)}`;

    return c.text(
      buildToolDownloadScript({
        name: tool.name,
        version: tool.version || "latest",
        filename,
        downloadUrl,
        sha256: tool.sha256,
      }),
      200,
      {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      }
    );
  }

  if (tool.source_type === "github_release" && !tool.cached_download_url) {
    tool = await ensureFreshTool(c.env.DB, tool, c.env.GITHUB_TOKEN);
  } else {
    safeWaitUntil(c, ensureFreshTool(c.env.DB, tool, c.env.GITHUB_TOKEN));
  }

  const filename = sanitizeFilename(tool.filename || `${tool.slug}.exe`);
  const downloadUrl = `${origin}/d/${tool.slug}`;

  return c.text(
    buildToolDownloadScript({
      name: tool.name,
      version: tool.version || "latest",
      filename,
      downloadUrl,
      sha256: tool.sha256,
    }),
    200,
    {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    }
  );
});

// ================= SHORT-LINK & STATIC ASSETS FALLBACK =================
app.get("*", async (c) => {
  const url = new URL(c.req.url);
  const path = url.pathname;

  // Serve SPA index for root and /admin routes
  if (path === "/" || path === "/admin" || path.startsWith("/admin/")) {
    return c.env.ASSETS.fetch(new Request(new URL("/index.html", url.origin)));
  }

  // Static assets (/assets/*, /favicon.svg, etc.)
  if (path.startsWith("/assets/") || /\.[a-zA-Z0-9]{1,8}$/.test(path)) {
    return c.env.ASSETS.fetch(c.req.raw);
  }

  // Root short-link: /:slug -> direct download if slug matches active tool
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  if (trimmed && !trimmed.includes("/")) {
    const slugCheck = slugSchema.safeParse(trimmed);
    if (slugCheck.success) {
      const exists = await c.env.DB.prepare(
        "SELECT id FROM tools WHERE slug = ? AND is_active = 1"
      )
        .bind(slugCheck.data)
        .first<{ id: number }>();

      if (exists) {
        return handleDownload(c, slugCheck.data);
      }
    }
  }

  // Fallback to SPA shell
  return c.env.ASSETS.fetch(new Request(new URL("/index.html", url.origin)));
});

const CRON_SYNC_CONCURRENCY = 4;

async function runScheduledSync(env: Env): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM tools
     WHERE is_active = 1 AND source_type IN ('github_release', 'external')
     ORDER BY CASE WHEN synced_at IS NULL THEN 0 ELSE 1 END, updated_at ASC
     LIMIT 80`
  ).all<ToolRow>();

  const batch = selectCronSyncBatch(results || [], 40, 20);
  for (let i = 0; i < batch.length; i += CRON_SYNC_CONCURRENCY) {
    const slice = batch.slice(i, i + CRON_SYNC_CONCURRENCY);
    await Promise.allSettled(
      slice.map(async (row) => {
        const updated =
          row.source_type === "github_release"
            ? await syncGithubRelease(env.DB, row, env.GITHUB_TOKEN)
            : await syncVendorTool(env.DB, row, env.GITHUB_TOKEN);

        // Rotate failed/skipped tools to the back of the queue so they cannot starve others.
        if (updated.synced_at === row.synced_at) {
          await env.DB.prepare(
            "UPDATE tools SET updated_at = datetime('now') WHERE id = ?"
          )
            .bind(row.id)
            .run();
        }
      })
    );
  }
}

export default {
  fetch: app.fetch,
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(runScheduledSync(env));
  },
};
