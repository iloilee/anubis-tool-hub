import type { ToolRow } from "../types";

export const GITHUB_CACHE_TTL_MS = 15 * 60 * 1000;
export const SYNC_FETCH_TIMEOUT_MS = 8_000;

export function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = SYNC_FETCH_TIMEOUT_MS
): Promise<Response> {
  if (init.signal) {
    return fetch(url, init);
  }
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

export interface GithubReleaseAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

export interface GithubLatestRelease {
  tag_name?: string;
  html_url?: string;
  assets?: GithubReleaseAsset[];
}

export function pickReleaseAsset(
  assets: GithubReleaseAsset[] | undefined,
  pattern?: string | null
): GithubReleaseAsset | null {
  if (!assets || assets.length === 0) return null;
  const trimmed = pattern?.trim().toLowerCase();
  if (trimmed) {
    const matched = assets.find((asset) =>
      asset.name.toLowerCase().includes(trimmed)
    );
    if (matched) return matched;
  }
  return assets[0];
}

export function isGithubSyncStale(syncedAt: string | null, nowMs = Date.now()): boolean {
  if (!syncedAt) return true;
  const parsed = Date.parse(syncedAt);
  if (Number.isNaN(parsed)) return true;
  return nowMs - parsed > GITHUB_CACHE_TTL_MS;
}

export async function syncGithubRelease(
  db: D1Database,
  tool: ToolRow,
  githubToken?: string
): Promise<ToolRow> {
  if (tool.source_type !== "github_release" || !tool.github_repo) {
    return tool;
  }

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "anubis-tool-hub",
  };
  if (githubToken) {
    headers.Authorization = `Bearer ${githubToken}`;
  }

  try {
    const response = await fetchWithTimeout(
      `https://api.github.com/repos/${tool.github_repo}/releases/latest`,
      { headers }
    );
    if (!response.ok) {
      return tool;
    }

    const release = (await response.json()) as GithubLatestRelease;
    const asset = pickReleaseAsset(release.assets, tool.github_asset_pattern);
    if (!asset) {
      return tool;
    }

    const nowIso = new Date().toISOString();
    const version = release.tag_name || tool.version;
    const releasePageUrl = release.html_url || tool.release_page_url;
    const filename = asset.name || tool.filename;
    const fileSize = Number(asset.size || tool.file_size || 0);
    const cachedDownloadUrl = asset.browser_download_url;

    await db
      .prepare(
        `UPDATE tools
         SET version = ?,
             filename = ?,
             file_size = ?,
             cached_download_url = ?,
             release_page_url = ?,
             synced_at = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(
        version,
        filename,
        fileSize,
        cachedDownloadUrl,
        releasePageUrl,
        nowIso,
        tool.id
      )
      .run();

    return {
      ...tool,
      version,
      filename,
      file_size: fileSize,
      cached_download_url: cachedDownloadUrl,
      release_page_url: releasePageUrl,
      synced_at: nowIso,
    };
  } catch {
    return tool;
  }
}

export async function ensureFreshGithubTool(
  db: D1Database,
  tool: ToolRow,
  githubToken?: string
): Promise<ToolRow> {
  if (tool.source_type !== "github_release") {
    return tool;
  }
  if (!isGithubSyncStale(tool.synced_at)) {
    return tool;
  }
  return syncGithubRelease(db, tool, githubToken);
}
