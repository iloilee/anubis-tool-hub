export type SourceType = "github_release" | "r2" | "external";

export type ToolCategory =
  | "network"
  | "remote"
  | "cybercafe"
  | "hardware"
  | "windows"
  | "browsers"
  | "scripts";

export interface ToolRow {
  id: number;
  slug: string;
  name: string;
  description: string;
  category: ToolCategory;
  source_type: SourceType;
  github_repo: string | null;
  github_asset_pattern: string | null;
  r2_key: string | null;
  external_url: string | null;
  cached_download_url: string | null;
  release_page_url: string | null;
  version: string;
  filename: string;
  file_size: number;
  sha256: string;
  downloads: number;
  is_active: number;
  is_internal: number;
  sort_order: number;
  synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  ADMIN_PASSWORD: string;
  SESSION_SECRET: string;
  GITHUB_TOKEN?: string;
  APP_DOMAIN?: string;
  RUSTDESK_HOST?: string;
  RUSTDESK_KEY?: string;
  INTERNAL_PIN?: string;
  RUSTDESK_PIN?: string;
}
