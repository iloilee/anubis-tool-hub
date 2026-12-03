import type { ToolRow } from "../types";
import { isGithubSyncStale } from "./github";
import { isMikroTikWinBoxTool, syncMikroTikWinBox } from "./mikrotik";

export type VendorKind =
  | "mikrotik"
  | "anydesk"
  | "ultraviewer"
  | "chrome"
  | "coccoc"
  | "bitwarden"
  | "winrar-en"
  | "winrar-vn"
  | "zalo";

const ANYDESK_URL_RE = /^https:\/\/download\.anydesk\.com\/AnyDesk\.exe$/i;
const ULTRAVIEWER_URL_RE =
  /^https:\/\/(?:www\.ultraviewer\.net\/vi|dl\d*\.ultraviewer\.net)\/UltraViewer_setup_[0-9.]+_vi\.exe$/i;
const CHROME_URL_RE =
  /^https:\/\/dl\.google\.com\/(?:chrome\/install\/ChromeStandaloneSetup64\.exe|tag\/s\/[^/]+\/update2\/installers\/ChromeSetup\.exe)$/i;
const COCCOC_URL_RE =
  /^https:\/\/files\.coccoc\.com\/browser\/coccoc(?:_standalone)?_vi\.exe$/i;
const BITWARDEN_URL_RE =
  /^https:\/\/vault\.bitwarden\.com\/download\/\?app=desktop&platform=windows$/i;
const WINRAR_EN_URL_RE =
  /^https:\/\/www\.rarlab\.com\/rar\/winrar-x64-[0-9]+\.exe$/i;
const WINRAR_VN_URL_RE =
  /^https:\/\/www\.rarlab\.com\/rar\/winrar-x64-[0-9]+vn\.exe$/i;
const ZALO_URL_RE = /^https:\/\/zalo\.me\/download\/zalo-pc$/i;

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
  if (BITWARDEN_URL_RE.test(url)) return "bitwarden";
  if (WINRAR_EN_URL_RE.test(url)) return "winrar-en";
  if (WINRAR_VN_URL_RE.test(url)) return "winrar-vn";
  if (ZALO_URL_RE.test(url)) return "zalo";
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

export function parseBitwardenRedirect(
  location: string | null
): { version: string; filename: string } | null {
  if (!location) return null;
  const match = location.match(
    /desktop-v([0-9]+(?:\.[0-9]+)+)\/([^/?#]+\.exe)/i
  );
  if (!match) return null;
  return { version: match[1], filename: match[2] };
}

export function parseWinRarDownload(
  html: string,
  lang: "en" | "vn"
): { url: string; version: string; filename: string } | null {
  const re =
    lang === "vn"
      ? /(?:https:\/\/www\.rarlab\.com)?(\/rar\/(winrar-x64-([0-9]+)vn\.exe))/i
      : /(?:https:\/\/www\.rarlab\.com)?(\/rar\/(winrar-x64-([0-9]+)\.exe))/i;
  const match = html.match(re);
  if (!match) return null;
  const path = match[1];
  const filename = match[2];
  const rawNum = match[3];
  const version =
    rawNum.length >= 3
      ? `${rawNum.slice(0, -2)}.${rawNum.slice(-2)}`
      : rawNum;
  return {
    url: `https://www.rarlab.com${path}`,
    version,
    filename,
  };
}

export function parseZaloRedirect(
  location: string | null
): { version: string; filename: string } | null {
  if (!location) return null;
  const match = location.match(
    /\/(ZaloSetup-([0-9]+(?:\.[0-9]+)+)\.exe)(?:$|\?)/i
  );
  if (!match) return null;
  return { filename: match[1], version: match[2] };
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

    if (kind === "coccoc") {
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
    }

    if (kind === "bitwarden") {
      const redirRes = await fetch(currentUrl, {
        method: "HEAD",
        redirect: "manual",
        headers: FETCH_HEADERS,
      });
      const parsed = parseBitwardenRedirect(redirRes.headers.get("Location"));
      if (!parsed) {
        return tool;
      }

      const targetLocation = redirRes.headers.get("Location")!;
      const headRes = await fetch(targetLocation, {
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
        externalUrl: currentUrl,
      });
    }

    if (kind === "winrar-en" || kind === "winrar-vn") {
      const pageRes = await fetch("https://www.rarlab.com/download.htm", {
        headers: FETCH_HEADERS,
      });
      if (!pageRes.ok) {
        return tool;
      }

      const parsed = parseWinRarDownload(
        await pageRes.text(),
        kind === "winrar-vn" ? "vn" : "en"
      );
      if (!parsed) {
        return tool;
      }

      const headRes = await fetch(parsed.url, {
        method: "HEAD",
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

    // kind === "zalo"
    const redirRes = await fetch(currentUrl, {
      method: "HEAD",
      redirect: "manual",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) anubis-tool-hub/1.0",
      },
    });
    const location = redirRes.headers.get("Location");
    const parsed = parseZaloRedirect(location);
    if (!parsed || !location) {
      return tool;
    }

    const headRes = await fetch(location, {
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
