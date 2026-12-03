import { z } from "zod";

export const RESERVED_ROOT_PATHS = new Set([
  "admin",
  "api",
  "d",
  "ps",
  "assets",
  "favicon.svg",
  "robots.txt",
]);

export const CATEGORIES = [
  "network",
  "remote",
  "cybercafe",
  "hardware",
  "windows",
  "browsers",
  "scripts",
] as const;

export const SOURCE_TYPES = ["github_release", "r2", "external"] as const;

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    /^[a-z0-9][a-z0-9-]{0,47}$/,
    "Slug chỉ dùng chữ thường a-z, số 0-9 và dấu gạch ngang (-), tối đa 48 ký tự"
  )
  .refine((val) => !RESERVED_ROOT_PATHS.has(val), {
    message: "Slug trùng với đường dẫn hệ thống (admin, api, d, ps, assets...)",
  });

export function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export const r2UploadKeySchema = z
  .string()
  .regex(
    /^uploads\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+$/,
    "R2 key không hợp lệ"
  );

export const r2StoredKeySchema = z
  .string()
  .regex(
    /^uploads\/[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9._-]+$/,
    "R2 key không hợp lệ"
  );

export const toolInputSchema = z
  .object({
    slug: slugSchema,
    name: z.string().trim().min(1, "Tên tool không được để trống").max(100),
    description: z.string().trim().max(600).default(""),
    category: z.enum(CATEGORIES).default("network"),
    source_type: z.enum(SOURCE_TYPES),
    github_repo: z
      .string()
      .trim()
      .max(120)
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
    github_asset_pattern: z
      .string()
      .trim()
      .max(80)
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
    r2_key: z
      .string()
      .trim()
      .max(300)
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
    external_url: z
      .string()
      .trim()
      .max(1000)
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
    version: z.string().trim().max(64).default(""),
    filename: z.string().trim().max(180).default(""),
    file_size: z.coerce.number().int().min(0).default(0),
    sha256: z
      .string()
      .trim()
      .toLowerCase()
      .refine((v) => v === "" || /^[a-f0-9]{64}$/.test(v), {
        message: "SHA-256 phải để trống hoặc đúng 64 ký tự hex",
      })
      .default(""),
    is_active: z.boolean().default(true),
    is_internal: z.boolean().default(false),
    sort_order: z.coerce.number().int().min(-9999).max(9999).default(100),
  })
  .superRefine((data, ctx) => {
    if (data.source_type === "github_release") {
      if (
        !data.github_repo ||
        !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(data.github_repo)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["github_repo"],
          message: "Nhập repo GitHub đúng định dạng owner/repo (vd: iloilee/BatchIPServer_CS)",
        });
      }
    }

    if (data.source_type === "r2") {
      if (!data.r2_key) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["r2_key"],
          message: "Vui lòng upload file lên R2 trước khi lưu",
        });
      } else if (!r2StoredKeySchema.safeParse(data.r2_key).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["r2_key"],
          message: "R2 key không hợp lệ",
        });
      }
    }

    if (data.source_type === "external") {
      if (!data.external_url || !isValidHttpUrl(data.external_url)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["external_url"],
          message: "Link ngoài phải là URL hợp lệ bắt đầu bằng http:// hoặc https://",
        });
      }
    }
  });

export type ToolInput = z.infer<typeof toolInputSchema>;

/**
 * Sanitize an uploaded or user-provided filename to prevent path traversal
 * and unsafe Content-Disposition header injection.
 */
export function sanitizeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/["'\r\n\0]/g, "")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^\.+/, "");
  if (!cleaned || cleaned.length === 0) {
    return "download.bin";
  }
  return cleaned.slice(0, 140);
}

export const MAX_MULTIPART_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
export const MAX_PART_BYTES = 25 * 1024 * 1024; // 25 MiB

export const multipartInitSchema = z.object({
  filename: z.string().trim().min(1, "Thiếu tên file").max(180),
  content_type: z
    .string()
    .trim()
    .max(150)
    .optional()
    .transform((v) => (v ? v : "application/octet-stream")),
  file_size: z.coerce
    .number()
    .int()
    .min(1, "File rỗng")
    .max(MAX_MULTIPART_FILE_BYTES, "File vượt quá giới hạn tối đa 2 GB"),
});

export const multipartCompleteSchema = z.object({
  r2_key: r2UploadKeySchema,
  upload_id: z.string().trim().min(1, "Thiếu upload_id").max(512),
  filename: z.string().trim().min(1, "Thiếu tên file").max(180),
  file_size: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_MULTIPART_FILE_BYTES),
  sha256: z
    .string()
    .trim()
    .toLowerCase()
    .refine((v) => v === "" || /^[a-f0-9]{64}$/.test(v), {
      message: "SHA-256 phải để trống hoặc đúng 64 ký tự hex",
    })
    .default(""),
  parts: z
    .array(
      z.object({
        partNumber: z.coerce.number().int().min(1).max(10000),
        etag: z.string().trim().min(1).max(256),
      })
    )
    .min(1, "Danh sách parts không được rỗng")
    .max(10000),
});

export const multipartAbortSchema = z.object({
  r2_key: r2UploadKeySchema,
  upload_id: z.string().trim().min(1, "Thiếu upload_id").max(512),
});

