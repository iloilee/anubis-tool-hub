import type { ToolRow } from "../types";
import { isGithubSyncStale } from "./github";

export interface WinBoxTrack {
  major: 3 | 4;
  filename: "winbox64.exe" | "WinBox_Windows.zip";
}

const WINBOX_4_URL_RE =
  /^https:\/\/download\.mikrotik\.com\/routeros\/winbox\/4\.[^/]+\/WinBox_Windows\.zip$/i;
const WINBOX_3_URL_RE =
  /^https:\/\/download\.mikrotik\.com\/routeros\/winbox\/3\.[^/]+\/winbox64\.exe$/i;

export function detectWinBoxTrack(
  tool: Pick<ToolRow, "source_type" | "external_url">
): WinBoxTrack | null {
  if (tool.source_type !== "external" || !tool.external_url) {
    return null;
  }
  const url = tool.external_url.trim();
  if (WINBOX_4_URL_RE.test(url)) {
    return { major: 4, filename: "WinBox_Windows.zip" };
  }
  if (WINBOX_3_URL_RE.test(url)) {
    return { major: 3, filename: "winbox64.exe" };
  }
  return null;
}

export function isMikroTikWinBoxTool(
  tool: Pick<ToolRow, "source_type" | "external_url">
): boolean {
  return Boolean(detectWinBoxTrack(tool));
}

export function parseWinBoxVersion(raw: string, major: 3 | 4): string | null {
  const trimmed = raw.trim();
  const re = major === 4 ? /^4\.\d+(?:\.\d+)*$/ : /^3\.\d+(?:\.\d+)*$/;
  return re.test(trimmed) ? trimmed : null;
}

export function parseSha256File(raw: string): string {
  const match = raw.match(/^\s*([a-f0-9]{64})(?:\s|$)/i);
  return match ? match[1].toLowerCase() : "";
}

export async function syncMikroTikWinBox(
  db: D1Database,
  tool: ToolRow
): Promise<ToolRow> {
  const track = detectWinBoxTrack(tool);
  if (!track) {
    return tool;
  }

  try {
    const versionRes = await fetch(
      `https://download.mikrotik.com/routeros/winbox/LATEST.${track.major}`,
      {
        headers: { "User-Agent": "anubis-tool-hub" },
        signal: AbortSignal.timeout(8_000),
      }
    );
    if (!versionRes.ok) {
      return tool;
    }

    const ver = parseWinBoxVersion(await versionRes.text(), track.major);
    if (!ver) {
      return tool;
    }

    const downloadUrl = `https://download.mikrotik.com/routeros/winbox/${ver}/${track.filename}`;
    const [headResult, shaResult] = await Promise.allSettled([
      fetch(downloadUrl, {
        method: "HEAD",
        headers: { "User-Agent": "anubis-tool-hub" },
        signal: AbortSignal.timeout(8_000),
      }),
      fetch(`${downloadUrl}.sha256`, {
        headers: { "User-Agent": "anubis-tool-hub" },
        signal: AbortSignal.timeout(8_000),
      }),
    ]);

    if (headResult.status !== "fulfilled" || !headResult.value.ok) {
      return tool;
    }

    const rawLength = Number(headResult.value.headers.get("Content-Length") || 0);
    const fileSize =
      Number.isFinite(rawLength) && rawLength > 0 ? rawLength : tool.file_size;

    let sha256 = tool.sha256;
    if (shaResult.status === "fulfilled" && shaResult.value.ok) {
      const parsedSha = parseSha256File(await shaResult.value.text());
      if (parsedSha) {
        sha256 = parsedSha;
      }
    }

    const nowIso = new Date().toISOString();
    const version = `v${ver}`;
    const releasePageUrl = "https://mikrotik.com/download/winbox";

    await db
      .prepare(
        `UPDATE tools
         SET version = ?,
             filename = ?,
             file_size = ?,
             sha256 = ?,
             external_url = ?,
             release_page_url = ?,
             synced_at = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(
        version,
        track.filename,
        fileSize,
        sha256,
        downloadUrl,
        releasePageUrl,
        nowIso,
        tool.id
      )
      .run();

    return {
      ...tool,
      version,
      filename: track.filename,
      file_size: fileSize,
      sha256,
      external_url: downloadUrl,
      release_page_url: releasePageUrl,
      synced_at: nowIso,
    };
  } catch {
    return tool;
  }
}

export async function ensureFreshMikroTikTool(
  db: D1Database,
  tool: ToolRow
): Promise<ToolRow> {
  if (!isMikroTikWinBoxTool(tool)) {
    return tool;
  }
  if (!isGithubSyncStale(tool.synced_at)) {
    return tool;
  }
  return syncMikroTikWinBox(db, tool);
}
