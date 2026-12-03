import type { ToolRow } from "../types";
import { isGithubSyncStale } from "./github";
import { isMikroTikWinBoxTool, syncMikroTikWinBox } from "./mikrotik";

export type VendorKind =
  | "mikrotik"
  | "anydesk"
  | "ultraviewer"
  | "chrome"
  | "coccoc";

const ANYDESK_URL_RE = /^https:\/\/download\.anydesk\.com\/AnyDesk\.exe$/i;
const ULTRAVIEWER_URL_RE =
  /^https:\/\/(?:www\.ultraviewer\.net\/vi|dl\d*\.ultraviewer\.net)\/UltraViewer_setup_[0-9.]+_vi\.exe$/i;
const CHROME_URL_RE =
  /^https:\/\/dl\.google\.com\/(?:chrome\/install\/ChromeStandaloneSetup64\.exe|tag\/s\/[^/]+\/update2\/installers\/ChromeSetup\.exe)$/i;
const COCCOC_URL_RE =
  /^https:\/\/files\.coccoc\.com\/browser\/coccoc(?:_standalone)?_vi\.exe$/i;

const FETCH_HEADERS = { "User-Agent": "anubis-tool-hub" };

export function detectVendorKind(
  tool: Pick<ToolRow, "source_type" | "external_url">
): VendorKind | null {
  if (isMikroTikWinBoxTool(tool)) {
    return "mikrotik";
  }
  if (tool.source_type !== "external" || !tool.external_url) {
    return null;
  }
  const url = tool.external_url.trim();
  if (ANYDESK_URL_RE.test(url)) return "anydesk";
  if (ULTRAVIEWER_URL_RE.test(url)) return "ultraviewer";
  if (CHROME_URL_RE.test(url)) return "chrome";
  if (COCCOC_URL_RE.test(url)) return "coccoc";
  return null;
}

export function isVendorAutoSyncTool(
  tool: Pick<ToolRow, "source_type" | "external_url">
): boolean {
  return Boolean(detectVendorKind(tool));
}

export function parseAnyDeskWindowsVersion(changelogText: string): string | null {
  const match = changelogText.match(/([0-9]+\.[0-9]+(?:\.[0-9]+)*)\s*\(Windows\)/i);
  return match ? match[1] : null;
}

export function parseUltraViewerDownload(
  html: string
): { url: string; version: string; filename: string } | null {
  const match = html.match(
    /href="([^"]*?(UltraViewer_setup_([0-9.]+)_vi\.exe))"/i
  );
  if (!match) return null;
  const rawHref = match[1].trim();
  const filename = match[2];
  const version = match[3];
  const url = /^https?:\/\//i.test(rawHref)
    ? rawHref
    : `https://www.ultraviewer.net${rawHref.startsWith("/") ? "" : "/"}${rawHref}`;
  return { url, version, filename };
}

export function parseChromeVersionHistory(json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const versions = (json as { versions?: Array<{ version?: unknown }> }).versions;
  const first = Array.isArray(versions) ? versions[0]?.version : null;
  if (typeof first !== "string") return null;
  const trimmed = first.trim();
  return /^\d+\.\d+\.\d+\.\d+$/.test(trimmed) ? trimmed : null;
}

export function formatLastModifiedDate(header: string | null): string | null {
  if (!header) return null;
  const ts = Date.parse(header);
  if (Number.isNaN(ts)) return null;
  return new Date(ts).toISOString().slice(0, 10);
}

function resolveContentLength(res: Response, fallback: number): number {
  const raw = Number(res.headers.get("Content-Length") || 0);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

async function persistVendorSync(
  db: D1Database,
  tool: ToolRow,
  patch: {
    version: string;
    filename: string;
    fileSize: number;
    externalUrl: string;
  }
): Promise<ToolRow> {
  const nowIso = new Date().toISOString();
  await db
    .prepare(
      `UPDATE tools
       SET version = ?,
           filename = ?,
           file_size = ?,
           external_url = ?,
           synced_at = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    )
    .bind(
      patch.version,
      patch.filename,
      patch.fileSize,
      patch.externalUrl,
      nowIso,
      tool.id
    )
    .run();

  return {
    ...tool,
    version: patch.version,
    filename: patch.filename,
    file_size: patch.fileSize,
    external_url: patch.externalUrl,
    synced_at: nowIso,
  };
}

export async function syncVendorTool(
  db: D1Database,
  tool: ToolRow
): Promise<ToolRow> {
  const kind = detectVendorKind(tool);
  if (!kind || !tool.external_url) {
    return tool;
  }
  if (kind === "mikrotik") {
    return syncMikroTikWinBox(db, tool);
  }

  const currentUrl = tool.external_url.trim();

  try {
    if (kind === "anydesk") {
      const [headRes, logRes] = await Promise.allSettled([
        fetch(currentUrl, { method: "HEAD", headers: FETCH_HEADERS }),
        fetch("https://download.anydesk.com/changelog.txt", {
          headers: FETCH_HEADERS,
        }),
      ]);
      if (headRes.status !== "fulfilled" || !headRes.value.ok) {
        return tool;
      }

      let version = tool.version;
      if (logRes.status === "fulfilled" && logRes.value.ok) {
        const parsed = parseAnyDeskWindowsVersion(await logRes.value.text());
        if (parsed) version = `v${parsed}`;
      }

      return persistVendorSync(db, tool, {
        version,
        filename: tool.filename || "AnyDesk.exe",
        fileSize: resolveContentLength(headRes.value, tool.file_size),
        externalUrl: currentUrl,
      });
    }

    if (kind === "ultraviewer") {
      const pageRes = await fetch("https://www.ultraviewer.net/vi/download.html", {
        headers: FETCH_HEADERS,
      });
      if (!pageRes.ok) {
        return tool;
      }

      const parsed = parseUltraViewerDownload(await pageRes.text());
      if (!parsed) {
        return tool;
      }

      const headRes = await fetch(parsed.url, {
        method: "HEAD",
        redirect: "follow",
        headers: FETCH_HEADERS,
      });
      if (!headRes.ok) {
        return tool;
      }

      return persistVendorSync(db, tool, {
        version: `v${parsed.version}`,
        filename: parsed.filename,
        fileSize: resolveContentLength(headRes, tool.file_size),
        externalUrl: parsed.url,
      });
    }

    if (kind === "chrome") {
      const [headRes, apiRes] = await Promise.allSettled([
        fetch(currentUrl, { method: "HEAD", headers: FETCH_HEADERS }),
        fetch(
          "https://versionhistory.googleapis.com/v1/chrome/platforms/win64/channels/stable/versions?pageSize=1",
          { headers: FETCH_HEADERS }
        ),
      ]);
      if (headRes.status !== "fulfilled" || !headRes.value.ok) {
        return tool;
      }

      let version = tool.version;
      if (apiRes.status === "fulfilled" && apiRes.value.ok) {
        const parsed = parseChromeVersionHistory(await apiRes.value.json());
        if (parsed) version = `v${parsed}`;
      }

      return persistVendorSync(db, tool, {
        version,
        filename: tool.filename,
        fileSize: resolveContentLength(headRes.value, tool.file_size),
        externalUrl: currentUrl,
      });
    }

    // kind === "coccoc"
    const headRes = await fetch(currentUrl, {
      method: "HEAD",
      headers: FETCH_HEADERS,
    });
    if (!headRes.ok) {
      return tool;
    }

    const version =
      formatLastModifiedDate(headRes.headers.get("Last-Modified")) ||
      tool.version ||
      "latest";

    return persistVendorSync(db, tool, {
      version,
      filename: tool.filename,
      fileSize: resolveContentLength(headRes, tool.file_size),
      externalUrl: currentUrl,
    });
  } catch {
    return tool;
  }
}

export async function ensureFreshVendorTool(
  db: D1Database,
  tool: ToolRow
): Promise<ToolRow> {
  if (!isVendorAutoSyncTool(tool)) {
    return tool;
  }
  if (!isGithubSyncStale(tool.synced_at)) {
    return tool;
  }
  return syncVendorTool(db, tool);
}
