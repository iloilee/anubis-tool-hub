export type SourceType = "github_release" | "r2" | "external";

export type ToolCategory =
  | "network"
  | "remote"
  | "cybercafe"
  | "hardware"
  | "windows"
  | "browsers"
  | "scripts";

export interface PublicTool {
  id: number;
  slug: string;
  name: string;
  description: string;
  category: ToolCategory;
  source_type: SourceType;
  github_repo: string | null;
  release_page_url: string | null;
  version: string;
  filename: string;
  file_size: number;
  sha256: string;
  downloads: number;
  synced_at: string | null;
  updated_at: string;
  is_internal?: boolean;
  requires_pin?: boolean;
}

export interface AdminTool extends Omit<PublicTool, "is_internal"> {
  github_asset_pattern: string | null;
  r2_key: string | null;
  external_url: string | null;
  cached_download_url: string | null;
  is_active: number;
  is_internal: number;
  sort_order: number;
  created_at: string;
}

export const CATEGORY_LABELS: Record<"all" | ToolCategory, string> = {
  all: "Tất cả",
  network: "Network",
  remote: "Remote",
  cybercafe: "Cyber Cafe",
  hardware: "Hardware & Test",
  windows: "Windows",
  browsers: "Browsers",
  scripts: "Scripts & Dev",
};

export const SOURCE_LABELS: Record<SourceType, string> = {
  github_release: "GitHub Auto-Sync",
  r2: "R2 CDN",
  external: "Link ngoài",
};

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatRelativeTime(
  iso: string | null,
  lang: "vi" | "en" = "vi"
): string {
  if (!iso) return lang === "en" ? "Not synced" : "Chưa đồng bộ";
  const normalized = iso.includes("T") ? iso : iso.replace(" ", "T") + "Z";
  const ts = Date.parse(normalized);
  if (Number.isNaN(ts)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return lang === "en" ? "Just now" : "Vừa xong";
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return lang === "en" ? `${mins}m ago` : `${mins} phút trước`;
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return lang === "en" ? `${hrs}h ago` : `${hrs} giờ trước`;
  }
  const days = Math.floor(diffSec / 86400);
  return lang === "en" ? `${days}d ago` : `${days} ngày trước`;
}
