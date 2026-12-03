import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  GitBranch,
  HardDrive,
  Link2,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { uploadFileToR2, type UploadProgress } from "../lib/upload";
import {
  CATEGORY_LABELS,
  formatBytes,
  type AdminTool,
  type SourceType,
  type ToolCategory,
} from "../types";

interface AdminModalProps {
  open: boolean;
  editing: AdminTool | null;
  onClose: () => void;
  onSaved: (tool: AdminTool, isEdit: boolean) => void;
}

interface FormState {
  slug: string;
  name: string;
  description: string;
  category: ToolCategory;
  source_type: SourceType;
  github_repo: string;
  github_asset_pattern: string;
  r2_key: string;
  external_url: string;
  version: string;
  filename: string;
  file_size: number;
  sha256: string;
  is_active: boolean;
  is_internal: boolean;
  sort_order: number;
}

const INITIAL_FORM: FormState = {
  slug: "",
  name: "",
  description: "",
  category: "network",
  source_type: "r2",
  github_repo: "",
  github_asset_pattern: ".exe",
  r2_key: "",
  external_url: "",
  version: "",
  filename: "",
  file_size: 0,
  sha256: "",
  is_active: true,
  is_internal: false,
  sort_order: 100,
};

export function AdminModal({ open, editing, onClose, onSaved }: AdminModalProps) {
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      uploadAbortRef.current?.abort();
      uploadAbortRef.current = null;
      return;
    }
    setError(null);
    setUploadProgress(null);
    if (editing) {
      setForm({
        slug: editing.slug,
        name: editing.name,
        description: editing.description,
        category: editing.category,
        source_type: editing.source_type,
        github_repo: editing.github_repo || "",
        github_asset_pattern: editing.github_asset_pattern || "",
        r2_key: editing.r2_key || "",
        external_url: editing.external_url || "",
        version: editing.version || "",
        filename: editing.filename || "",
        file_size: editing.file_size || 0,
        sha256: editing.sha256 || "",
        is_active: editing.is_active === 1,
        is_internal: editing.is_internal === 1,
        sort_order: editing.sort_order ?? 100,
      });
    } else {
      setForm(INITIAL_FORM);
    }
  }, [open, editing]);

  if (!open) return null;

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setError(null);
    setUploading(true);
    setUploadProgress({
      mode: "single",
      percent: 0,
      loaded: 0,
      total: file.size,
    });

    try {
      const data = await uploadFileToR2(file, {
        signal: controller.signal,
        onProgress: (progress) => setUploadProgress(progress),
      });
      setForm((prev) => ({
        ...prev,
        source_type: "r2",
        r2_key: data.r2_key,
        filename: data.filename || prev.filename,
        file_size: data.file_size || 0,
        sha256: data.sha256 || "",
        name:
          prev.name ||
          (data.filename ? data.filename.replace(/\.[^.]+$/, "") : ""),
        slug:
          prev.slug ||
          (data.filename
            ? data.filename
                .replace(/\.[^.]+$/, "")
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-|-$/g, "")
            : ""),
      }));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setError("Đã hủy upload");
      } else {
        setError(
          err instanceof Error ? err.message : "Lỗi kết nối khi upload lên R2"
        );
      }
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
      }
      setUploading(false);
      setUploadProgress(null);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const url = editing
        ? `/api/admin/tools/${editing.id}`
        : "/api/admin/tools";
      const method = editing ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await res.json()) as { error?: string; tool?: AdminTool };
      if (!res.ok || !data.tool) {
        setError(data.error || "Không thể lưu tool");
        return;
      }
      onSaved(data.tool, Boolean(editing));
      onClose();
    } catch {
      setError("Lỗi mạng khi lưu tool");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] pb-4">
          <div>
            <h2 className="text-lg font-bold text-[var(--text-primary)]">
              {editing ? `Sửa tool: ${editing.name}` : "Thêm Tool mới"}
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Hỗ trợ GitHub Auto-Sync, Upload trực tiếp R2 CDN hoặc Link ngoài
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 px-3.5 py-2.5 text-xs text-[var(--status-danger)]">
              {error}
            </div>
          )}

          {/* Source Type Segmented Control */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[var(--text-primary)]">
              Nguồn tải file
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "github_release", label: "GitHub Auto-Sync", Icon: GitBranch },
                  { id: "r2", label: "Upload R2 CDN", Icon: HardDrive },
                  { id: "external", label: "Link ngoài", Icon: Link2 },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = form.source_type === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, source_type: id }))}
                    className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors duration-150 ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                        : "border-[var(--border)] bg-[var(--bg-recessed)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${active ? "text-[var(--accent)]" : ""}`} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {form.source_type === "github_release" && (
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg-recessed)] p-3.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  GitHub Repo (owner/repo) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="iloilee/BatchIPServer_CS"
                  value={form.github_repo}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, github_repo: e.target.value }))
                  }
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Lọc tên file asset (tùy chọn)
                </label>
                <input
                  type="text"
                  placeholder=".exe hoặc .zip"
                  value={form.github_asset_pattern}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      github_asset_pattern: e.target.value,
                    }))
                  }
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          )}

          {form.source_type === "r2" && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-recessed)] p-3.5">
              {uploading && uploadProgress ? (
                <div className="space-y-2.5 rounded-lg border border-[var(--accent-border)] bg-[var(--bg-surface)] px-4 py-4">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
                      <span>
                        {uploadProgress.mode === "multipart" &&
                        uploadProgress.totalParts
                          ? `Đang upload phân mảnh (${uploadProgress.part}/${uploadProgress.totalParts})...`
                          : "Đang upload lên Cloudflare R2..."}
                      </span>
                    </div>
                    <span className="font-mono font-bold text-[var(--accent)] tabular-nums">
                      {uploadProgress.percent}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-recessed)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                      style={{ width: `${uploadProgress.percent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                    <span className="font-mono tabular-nums">
                      {formatBytes(uploadProgress.loaded)} /{" "}
                      {formatBytes(uploadProgress.total)}
                    </span>
                    <button
                      type="button"
                      onClick={() => uploadAbortRef.current?.abort()}
                      className="font-semibold text-[var(--status-danger)] hover:underline"
                    >
                      Hủy upload
                    </button>
                  </div>
                </div>
              ) : (
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-4 text-center transition-colors duration-150 hover:border-[var(--accent)]">
                  <Upload className="mb-1.5 h-5 w-5 text-[var(--accent)]" />
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Chọn file để upload lên R2 (tự chia khúc cho file lớn, tối đa 2 GB)
                  </span>
                  <span className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    {form.r2_key
                      ? `Đã có file: ${form.filename} (${formatBytes(form.file_size)})`
                      : "Chưa có file nào được chọn"}
                  </span>
                  <input
                    type="file"
                    className="hidden"
                    disabled={uploading}
                    onChange={handleFileSelect}
                  />
                </label>
              )}
            </div>
          )}

          {form.source_type === "external" && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-recessed)] p-3.5">
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                URL tải trực tiếp (Nextcloud / Direct link) *
              </label>
              <input
                type="url"
                required
                placeholder="https://cloud.anubis.id.vn/s/.../download"
                value={form.external_url}
                onChange={(e) =>
                  setForm((p) => ({ ...p, external_url: e.target.value }))
                }
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}

          {/* Core Info */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Tên hiển thị *
              </label>
              <input
                type="text"
                required
                placeholder="VD: BatchIPServer"
                value={form.name}
                onChange={(e) =>
                  setForm((p) => ({ ...p, name: e.target.value }))
                }
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Slug short-link * (tool.anubis.id.vn/<strong>{form.slug || "slug"}</strong>)
              </label>
              <input
                type="text"
                required
                placeholder="batchip"
                value={form.slug}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""),
                  }))
                }
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 py-2 font-mono text-xs text-[var(--accent)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Danh mục
              </label>
              <select
                value={form.category}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    category: e.target.value as ToolCategory,
                  }))
                }
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              >
                {(Object.keys(CATEGORY_LABELS) as Array<keyof typeof CATEGORY_LABELS>)
                  .filter((k) => k !== "all")
                  .map((k) => (
                    <option key={k} value={k}>
                      {CATEGORY_LABELS[k]}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Phiên bản
              </label>
              <input
                type="text"
                placeholder="v1.1.0"
                value={form.version}
                onChange={(e) =>
                  setForm((p) => ({ ...p, version: e.target.value }))
                }
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Tên file lưu về
              </label>
              <input
                type="text"
                placeholder="BatchIPServer.exe"
                value={form.filename}
                onChange={(e) =>
                  setForm((p) => ({ ...p, filename: e.target.value }))
                }
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              Mô tả ngắn
            </label>
            <textarea
              rows={2}
              placeholder="Mô tả công dụng tool..."
              value={form.description}
              onChange={(e) =>
                setForm((p) => ({ ...p, description: e.target.value }))
              }
              className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                SHA-256 (tự điền khi upload R2)
              </label>
              <input
                type="text"
                placeholder="64 ký tự hex (tùy chọn)"
                value={form.sha256}
                onChange={(e) =>
                  setForm((p) => ({ ...p, sha256: e.target.value }))
                }
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                Thứ tự hiển thị
              </label>
              <input
                type="number"
                value={form.sort_order}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    sort_order: Number(e.target.value) || 0,
                  }))
                }
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            <label className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) =>
                  setForm((p) => ({ ...p, is_active: e.target.checked }))
                }
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>Hiển thị công khai và cho phép tải qua short-link</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={form.is_internal}
                onChange={(e) =>
                  setForm((p) => ({ ...p, is_internal: e.target.checked }))
                }
                className="h-4 w-4 accent-[var(--accent)]"
              />
              <span>
                Tool nội bộ (yêu cầu mã PIN 6 số tổng để tải và ẩn link nguồn)
              </span>
            </label>
          </div>

          <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={saving || uploading}
              className="inline-flex items-center gap-2 rounded-lg bg-[var(--accent)] px-5 py-2 text-xs font-bold text-[var(--accent-fg)] transition-colors duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{editing ? "Cập nhật" : "Lưu Tool"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
