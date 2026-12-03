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
  | "zalo"
  | "firefox"
  | "unikey"
  | "cpuz"
  | "sourceforge-latest"
  | "tailscale"
  | "virtualbox"
  | "techpowerup-gpuz"
  | "techpowerup-vmware"
  | "edge-msi"
  | "edge-web"
  | "vscode"
  | "discord"
  | "hwmonitor"
  | "coretemp"
  | "wiztree"
  | "idm"
  | "techpowerup-furmark"
  | "occt"
  | "steam"
  | "winget-hwinfo"
  | "winget-antigravity"
  | "winget-foxit"
  | "winget-afterburner"
  | "winget-ipscanner";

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
const FIREFOX_URL_RE =
  /^https:\/\/download\.mozilla\.org\/\?product=firefox-(?:latest-ssl|stub)&os=win64&lang=vi$/i;
const UNIKEY_URL_RE =
  /^https:\/\/www\.unikey\.org\/assets\/release\/unikey[^/]+win64\.zip$/i;
const CPUZ_URL_RE =
  /^https:\/\/download\.cpuid\.com\/cpu-z\/cpu-z_[0-9.]+-en\.exe$/i;
const SOURCEFORGE_LATEST_RE =
  /^https:\/\/sourceforge\.net\/projects\/(?:crystaldiskmark|crystaldiskinfo|xampp|qbittorrent)\/files\/latest\/download$/i;
const TAILSCALE_URL_RE =
  /^https:\/\/pkgs\.tailscale\.com\/stable\/tailscale-setup-latest\.exe$/i;
const VIRTUALBOX_URL_RE =
  /^https:\/\/download\.virtualbox\.org\/virtualbox\/[0-9.]+\/VirtualBox-[0-9.]+-[0-9]+-Win\.exe$/i;
const TECHPOWERUP_GPUZ_RE =
  /^https:\/\/www\.techpowerup\.com\/download\/techpowerup-gpu-z\/?$/i;
const TECHPOWERUP_VMWARE_RE =
  /^https:\/\/www\.techpowerup\.com\/download\/vmware-workstation-pro\/?$/i;
const EDGE_MSI_URL_RE =
  /^https:\/\/msedge\.sf\.dl\.delivery\.mp\.microsoft\.com\/.*\/MicrosoftEdgeEnterpriseX64\.msi$/i;
const EDGE_WEB_URL_RE =
  /^https:\/\/c2rsetup\.officeapps\.live\.com\/c2r\/downloadEdge\.aspx\b/i;
const VSCODE_URL_RE =
  /^https:\/\/code\.visualstudio\.com\/sha\/download\?build=stable&os=win32-x64(?:-user)?$/i;
const DISCORD_URL_RE =
  /^https:\/\/discord\.com\/api\/downloads\/distributions\/app\/installers\/latest\?channel=stable&platform=win&arch=x64$/i;
const HWMONITOR_URL_RE =
  /^https:\/\/download\.cpuid\.com\/hwmonitor\/hwmonitor_[0-9.]+\.exe$/i;
const CORETEMP_URL_RE =
  /^https:\/\/www\.alcpu\.com\/CoreTemp\/Core-Temp-setup-v[^/]+\.exe$/i;
const WIZTREE_URL_RE =
  /^https:\/\/diskanalyzer\.com\/files\/wiztree_[0-9_]+_setup\.exe$/i;
const IDM_URL_RE =
  /^https:\/\/mirror2?\.internetdownloadmanager\.com\/idman[0-9a-z]+\.exe$/i;
const TECHPOWERUP_FURMARK_RE =
  /^https:\/\/www\.techpowerup\.com\/download\/furmark\/?$/i;
const OCCT_URL_RE =
  /^https:\/\/www\.ocbase\.com\/download\/edition:Personal$/i;
const STEAM_URL_RE =
  /^https:\/\/cdn\.fastly\.steamstatic\.com\/client\/installer\/SteamSetup\.exe$/i;
const WINGET_HWINFO_RE =
  /^https:\/\/www\.sac\.sk\/download\/utildiag\/hwi_[0-9]+x?\.exe$/i;
const WINGET_ANTIGRAVITY_RE =
  /^https:\/\/storage\.googleapis\.com\/antigravity-public\/antigravity-hub\/[^/]+\/windows-x64\/Antigravity-x64\.exe$/i;
const WINGET_FOXIT_RE =
  /^https:\/\/cdn01\.foxitsoftware\.com\/product\/reader\/desktop\/win\/[^/]+\/FoxitPDFReader[^/]+\.exe$/i;
const WINGET_AFTERBURNER_RE =
  /^https:\/\/(?:ftp\.nluug\.nl\/pub\/games\/PC\/guru3d\/afterburner\/|download\.msi\.com\/uti_exe\/vga\/).*Afterburner.*\.zip$/i;
const WINGET_IPSCANNER_RE =
  /^https:\/\/download\.advanced-ip-scanner\.com\/download\/files\/Advanced_IP_Scanner_[0-9.]+\.exe$/i;

const FETCH_TIMEOUT_MS = 8_000;
const FETCH_HEADERS = { "User-Agent": "anubis-tool-hub" };
const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) anubis-tool-hub/1.0",
};

function timedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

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
  if (FIREFOX_URL_RE.test(url)) return "firefox";
  if (UNIKEY_URL_RE.test(url)) return "unikey";
  if (CPUZ_URL_RE.test(url)) return "cpuz";
  if (SOURCEFORGE_LATEST_RE.test(url)) return "sourceforge-latest";
  if (TAILSCALE_URL_RE.test(url)) return "tailscale";
  if (VIRTUALBOX_URL_RE.test(url)) return "virtualbox";
  if (TECHPOWERUP_GPUZ_RE.test(url)) return "techpowerup-gpuz";
  if (TECHPOWERUP_VMWARE_RE.test(url)) return "techpowerup-vmware";
  if (EDGE_MSI_URL_RE.test(url)) return "edge-msi";
  if (EDGE_WEB_URL_RE.test(url)) return "edge-web";
  if (VSCODE_URL_RE.test(url)) return "vscode";
  if (DISCORD_URL_RE.test(url)) return "discord";
  if (HWMONITOR_URL_RE.test(url)) return "hwmonitor";
  if (CORETEMP_URL_RE.test(url)) return "coretemp";
  if (WIZTREE_URL_RE.test(url)) return "wiztree";
  if (IDM_URL_RE.test(url)) return "idm";
  if (TECHPOWERUP_FURMARK_RE.test(url)) return "techpowerup-furmark";
  if (OCCT_URL_RE.test(url)) return "occt";
  if (STEAM_URL_RE.test(url)) return "steam";
  if (WINGET_HWINFO_RE.test(url)) return "winget-hwinfo";
  if (WINGET_ANTIGRAVITY_RE.test(url)) return "winget-antigravity";
  if (WINGET_FOXIT_RE.test(url)) return "winget-foxit";
  if (WINGET_AFTERBURNER_RE.test(url)) return "winget-afterburner";
  if (WINGET_IPSCANNER_RE.test(url)) return "winget-ipscanner";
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

export function parseFirefoxVersion(json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const raw = (json as { LATEST_FIREFOX_VERSION?: unknown }).LATEST_FIREFOX_VERSION;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return /^\d+\.\d+(?:\.\d+)*$/.test(trimmed) ? trimmed : null;
}

export function parseUniKeyDownload(
  html: string
): { url: string; version: string; filename: string } | null {
  const match = html.match(
    /https:\/\/www\.unikey\.org\/assets\/release\/(unikey([0-9]+)(RC[0-9]+)?-[^"'\s<>]+win64\.zip)/i
  );
  if (!match) return null;
  const filename = match[1];
  const digits = match[2];
  const rc = match[3] ? ` ${match[3].toUpperCase()}` : "";
  const formattedDigits =
    digits.length >= 2 ? `${digits[0]}.${digits.slice(1)}` : digits;
  return {
    url: `https://www.unikey.org/assets/release/${filename}`,
    version: `${formattedDigits}${rc}`,
    filename,
  };
}

export function parseCpuZDownload(
  html: string
): { url: string; version: string; filename: string } | null {
  const match = html.match(/(cpu-z_([0-9]+\.[0-9]+(?:\.[0-9]+)?)-en\.exe)/i);
  if (!match) return null;
  const filename = match[1];
  const version = match[2];
  return {
    url: `https://download.cpuid.com/cpu-z/${filename}`,
    version,
    filename,
  };
}

export function parseSourceForgeLatestRedirect(
  location: string | null
): { version: string; filename: string } | null {
  if (!location) return null;
  const match = location.match(
    /project\/[^/]+\/(?:[^/]+\/)*?(?:qbittorrent-)?([0-9]+(?:\.[0-9]+)+)\/([^/?#]+\.(?:zip|exe))/i
  );
  if (!match) return null;
  return { version: match[1], filename: match[2] };
}

export function parseTailscaleVersion(json: unknown): string | null {
  if (!json || typeof json !== "object") return null;
  const obj = json as { ExesVersion?: unknown; Version?: unknown };
  const raw =
    typeof obj.ExesVersion === "string"
      ? obj.ExesVersion
      : typeof obj.Version === "string"
        ? obj.Version
        : null;
  if (!raw) return null;
  const trimmed = raw.trim();
  return /^\d+\.\d+(?:\.\d+)*$/.test(trimmed) ? trimmed : null;
}

export function parseVirtualBoxVersion(raw: string): string | null {
  const trimmed = raw.trim();
  return /^\d+\.\d+\.\d+$/.test(trimmed) ? trimmed : null;
}

export function parseVirtualBoxWinExe(html: string): string | null {
  const match = html.match(/(VirtualBox-[0-9.]+-[0-9]+-Win\.exe)/i);
  return match ? match[1] : null;
}

export function parseTechPowerUpVersion(
  html: string,
  app: "gpuz" | "vmware" | "furmark"
): string | null {
  const re =
    app === "gpuz"
      ? /TechPowerUp\s+GPU-Z\s+v?([0-9]+\.[0-9]+(?:\.[0-9]+)?)/i
      : app === "furmark"
        ? /FurMark\s+v?([0-9]+(?:\.[0-9]+)+)/i
        : /VMware\s+Workstation\s+Pro\s+([0-9A-Za-z.\-]+)/i;
  const match = html.match(re);
  return match ? match[1] : null;
}

export function parseEdgeEnterpriseRelease(
  json: unknown
): { version: string; url: string; fileSize: number } | null {
  if (!Array.isArray(json)) return null;
  const stable = json.find(
    (item): item is { Product?: unknown; Releases?: unknown } =>
      Boolean(item && typeof item === "object" && (item as { Product?: unknown }).Product === "Stable")
  );
  if (!stable || !Array.isArray(stable.Releases)) return null;

  const rel = stable.Releases.find(
    (r): r is {
      Platform?: unknown;
      Architecture?: unknown;
      ProductVersion?: unknown;
      Artifacts?: unknown;
    } =>
      Boolean(
        r &&
          typeof r === "object" &&
          (r as { Platform?: unknown }).Platform === "Windows" &&
          (r as { Architecture?: unknown }).Architecture === "x64"
      )
  );
  if (!rel || typeof rel.ProductVersion !== "string" || !Array.isArray(rel.Artifacts)) {
    return null;
  }

  const artifact = rel.Artifacts[0] as
    | { Location?: unknown; SizeInBytes?: unknown }
    | undefined;
  if (!artifact || typeof artifact.Location !== "string" || !artifact.Location.trim()) {
    return null;
  }

  return {
    version: rel.ProductVersion.trim(),
    url: artifact.Location.trim(),
    fileSize: Number(artifact.SizeInBytes || 0) || 0,
  };
}

export function parseVsCodeRedirect(
  location: string | null
): { version: string; filename: string } | null {
  if (!location) return null;
  const match = location.match(
    /(VSCode(?:User)?Setup-x64-([0-9]+(?:\.[0-9]+)+)\.exe)(?:$|\?)/i
  );
  if (!match) return null;
  return { filename: match[1], version: match[2] };
}

export function parseDiscordRedirect(
  location: string | null
): { version: string; filename: string } | null {
  if (!location) return null;
  const match = location.match(
    /\/win\/x64\/([0-9]+(?:\.[0-9]+)+)\/(DiscordSetup\.exe)(?:$|\?)/i
  );
  if (!match) return null;
  return { version: match[1], filename: match[2] };
}

export function parseHwMonitorDownload(
  html: string
): { url: string; version: string; filename: string } | null {
  const match = html.match(/(hwmonitor_([0-9]+\.[0-9]+(?:\.[0-9]+)?)\.exe)/i);
  if (!match) return null;
  return {
    url: `https://download.cpuid.com/hwmonitor/${match[1]}`,
    version: match[2],
    filename: match[1],
  };
}

export function parseCoreTempDownload(
  html: string
): { url: string; version: string; filename: string } | null {
  const match = html.match(/(Core-Temp-setup-v([0-9]+(?:\.[0-9]+)+)\.exe)/i);
  if (!match) return null;
  return {
    url: `https://www.alcpu.com/CoreTemp/${match[1]}`,
    version: match[2],
    filename: match[1],
  };
}

export function parseWizTreeDownload(
  html: string
): { url: string; version: string; filename: string } | null {
  const match = html.match(/(wiztree_([0-9]+(?:_[0-9]+)+)_setup\.exe)/i);
  if (!match) return null;
  return {
    url: `https://diskanalyzer.com/files/${match[1]}`,
    version: match[2].replace(/_/g, "."),
    filename: match[1],
  };
}

export function parseIdmDownload(
  html: string
): { url: string; version: string; filename: string } | null {
  const match = html.match(/(idman([0-9])([0-9]{2})build([0-9]+)\.exe)/i);
  if (!match) return null;
  return {
    url: `https://mirror2.internetdownloadmanager.com/${match[1]}`,
    version: `${match[2]}.${match[3]} Build ${match[4]}`,
    filename: match[1],
  };
}

export function pickLatestSemverName(names: string[]): string | null {
  const valid = names.filter((n) => /^\d+(?:\.\d+)*$/.test(n.trim()));
  if (valid.length === 0) return null;
  valid.sort((a, b) => {
    const pa = a.split(".").map((s) => Number(s));
    const pb = b.split(".").map((s) => Number(s));
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
      if (diff !== 0) return diff;
    }
    return 0;
  });
  return valid[0];
}

export function parseWingetInstallerYaml(
  yaml: string
): { url: string; sha256: string; filename: string } | null {
  const blocks = yaml.split(/\r?\n(?=\s*-\s+)/);
  const entries: Array<{ arch: string; url: string; sha256: string }> = [];

  for (const block of blocks) {
    const archMatch = block.match(/^\s*(?:-\s+)?Architecture:\s*(\S+)/im);
    const urlMatch = block.match(/^\s*(?:-\s+)?InstallerUrl:\s*(https?:\/\/\S+)/im);
    const shaMatch = block.match(/^\s*(?:-\s+)?InstallerSha256:\s*([a-f0-9]{64})/im);
    if (urlMatch) {
      entries.push({
        arch: (archMatch?.[1] || "").toLowerCase(),
        url: urlMatch[1].trim(),
        sha256: (shaMatch?.[1] || "").toLowerCase(),
      });
    }
  }

  if (entries.length === 0) return null;
  const picked = entries.find((e) => e.arch === "x64") || entries[0];
  let filename = "setup.exe";
  try {
    const base = new URL(picked.url).pathname.split("/").pop();
    if (base) filename = base;
  } catch {
    // Keep fallback filename
  }

  return {
    url: picked.url,
    sha256: picked.sha256,
    filename,
  };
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
    sha256?: string;
  }
): Promise<ToolRow> {
  const nowIso = new Date().toISOString();
  const nextSha = patch.sha256 !== undefined ? patch.sha256 : tool.sha256;
  await db
    .prepare(
      `UPDATE tools
       SET version = ?,
           filename = ?,
           file_size = ?,
           sha256 = ?,
           external_url = ?,
           synced_at = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    )
    .bind(
      patch.version,
      patch.filename,
      patch.fileSize,
      nextSha,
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
    sha256: nextSha,
    external_url: patch.externalUrl,
    synced_at: nowIso,
  };
}

export async function syncVendorTool(
  db: D1Database,
  tool: ToolRow,
  githubToken?: string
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
        timedFetch(currentUrl, { method: "HEAD", headers: FETCH_HEADERS }),
        timedFetch("https://download.anydesk.com/changelog.txt", {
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
      const pageRes = await timedFetch("https://www.ultraviewer.net/vi/download.html", {
        headers: FETCH_HEADERS,
      });
      if (!pageRes.ok) {
        return tool;
      }

      const parsed = parseUltraViewerDownload(await pageRes.text());
      if (!parsed) {
        return tool;
      }

      const headRes = await timedFetch(parsed.url, {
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
        timedFetch(currentUrl, { method: "HEAD", headers: FETCH_HEADERS }),
        timedFetch(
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
      const headRes = await timedFetch(currentUrl, {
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
      const redirRes = await timedFetch(currentUrl, {
        method: "HEAD",
        redirect: "manual",
        headers: FETCH_HEADERS,
      });
      const parsed = parseBitwardenRedirect(redirRes.headers.get("Location"));
      if (!parsed) {
        return tool;
      }

      const targetLocation = redirRes.headers.get("Location")!;
      const headRes = await timedFetch(targetLocation, {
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
      const pageRes = await timedFetch("https://www.rarlab.com/download.htm", {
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

      const headRes = await timedFetch(parsed.url, {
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

    if (kind === "zalo") {
      const redirRes = await timedFetch(currentUrl, {
        method: "HEAD",
        redirect: "manual",
        headers: BROWSER_HEADERS,
      });
      const location = redirRes.headers.get("Location");
      const parsed = parseZaloRedirect(location);
      if (!parsed || !location) {
        return tool;
      }

      const headRes = await timedFetch(location, {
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

    if (kind === "firefox") {
      const [headRes, apiRes] = await Promise.allSettled([
        timedFetch(currentUrl, {
          method: "HEAD",
          redirect: "follow",
          headers: FETCH_HEADERS,
        }),
        timedFetch("https://product-details.mozilla.org/1.0/firefox_versions.json", {
          headers: FETCH_HEADERS,
        }),
      ]);
      if (headRes.status !== "fulfilled" || !headRes.value.ok) {
        return tool;
      }

      let version = tool.version;
      let filename = tool.filename;
      if (apiRes.status === "fulfilled" && apiRes.value.ok) {
        const parsed = parseFirefoxVersion(await apiRes.value.json());
        if (parsed) {
          version = `v${parsed}`;
          if (currentUrl.includes("firefox-latest-ssl")) {
            filename = `Firefox-Setup-${parsed}.exe`;
          }
        }
      }

      return persistVendorSync(db, tool, {
        version,
        filename,
        fileSize: resolveContentLength(headRes.value, tool.file_size),
        externalUrl: currentUrl,
      });
    }

    if (kind === "unikey") {
      const pageRes = await timedFetch("https://www.unikey.org/download.html", {
        headers: FETCH_HEADERS,
      });
      if (!pageRes.ok) {
        return tool;
      }

      const parsed = parseUniKeyDownload(await pageRes.text());
      if (!parsed) {
        return tool;
      }

      const headRes = await timedFetch(parsed.url, {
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

    if (kind === "cpuz") {
      const pageRes = await timedFetch("https://www.cpuid.com/softwares/cpu-z.html", {
        headers: FETCH_HEADERS,
      });
      if (!pageRes.ok) {
        return tool;
      }

      const parsed = parseCpuZDownload(await pageRes.text());
      if (!parsed) {
        return tool;
      }

      const headRes = await timedFetch(parsed.url, {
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

    if (kind === "sourceforge-latest") {
      const redirRes = await timedFetch(currentUrl, {
        method: "HEAD",
        redirect: "manual",
        headers: { "User-Agent": "curl/8.0" },
      });
      const location = redirRes.headers.get("Location");
      const parsed = parseSourceForgeLatestRedirect(location);
      if (!parsed || !location) {
        return tool;
      }

      const headRes = await timedFetch(location, {
        method: "HEAD",
        redirect: "follow",
        headers: { "User-Agent": "curl/8.0" },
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

    if (kind === "tailscale") {
      const [headRes, apiRes] = await Promise.allSettled([
        timedFetch(currentUrl, { method: "HEAD", headers: FETCH_HEADERS }),
        timedFetch("https://pkgs.tailscale.com/stable/?mode=json", {
          headers: FETCH_HEADERS,
        }),
      ]);
      if (headRes.status !== "fulfilled" || !headRes.value.ok) {
        return tool;
      }

      let version = tool.version;
      if (apiRes.status === "fulfilled" && apiRes.value.ok) {
        const parsed = parseTailscaleVersion(await apiRes.value.json());
        if (parsed) version = `v${parsed}`;
      }

      return persistVendorSync(db, tool, {
        version,
        filename: tool.filename || "tailscale-setup-latest.exe",
        fileSize: resolveContentLength(headRes.value, tool.file_size),
        externalUrl: currentUrl,
      });
    }

    if (kind === "virtualbox") {
      const verRes = await timedFetch(
        "https://download.virtualbox.org/virtualbox/LATEST.TXT",
        { headers: FETCH_HEADERS }
      );
      if (!verRes.ok) {
        return tool;
      }
      const ver = parseVirtualBoxVersion(await verRes.text());
      if (!ver) {
        return tool;
      }

      const dirUrl = `https://download.virtualbox.org/virtualbox/${ver}/`;
      const dirRes = await timedFetch(dirUrl, { headers: FETCH_HEADERS });
      if (!dirRes.ok) {
        return tool;
      }

      const exeName = parseVirtualBoxWinExe(await dirRes.text());
      if (!exeName) {
        return tool;
      }

      const targetUrl = `${dirUrl}${exeName}`;
      const headRes = await timedFetch(targetUrl, {
        method: "HEAD",
        headers: FETCH_HEADERS,
      });
      if (!headRes.ok) {
        return tool;
      }

      return persistVendorSync(db, tool, {
        version: `v${ver}`,
        filename: exeName,
        fileSize: resolveContentLength(headRes, tool.file_size),
        externalUrl: targetUrl,
      });
    }

    const WINGET_PKG_PATHS: Partial<Record<VendorKind, string>> = {
      "winget-hwinfo": "r/REALiX/HWiNFO",
      "winget-antigravity": "g/Google/Antigravity",
      "winget-foxit": "f/Foxit/FoxitReader/Inno",
      "winget-afterburner": "g/Guru3D/Afterburner",
      "winget-ipscanner": "f/Famatech/AdvancedIPScanner",
    };
    const pkgPath = WINGET_PKG_PATHS[kind];
    if (pkgPath) {
      const ghHeaders: Record<string, string> = {
        Accept: "application/vnd.github+json",
        "User-Agent": "anubis-tool-hub",
      };
      if (githubToken) {
        ghHeaders.Authorization = `Bearer ${githubToken}`;
      }

      const versRes = await timedFetch(
        `https://api.github.com/repos/microsoft/winget-pkgs/contents/manifests/${pkgPath}`,
        { headers: ghHeaders }
      );
      if (!versRes.ok) {
        return tool;
      }

      const verItems = (await versRes.json()) as Array<{ name?: string }>;
      const latestVer = pickLatestSemverName(
        Array.isArray(verItems)
          ? verItems.map((v) => v.name || "").filter(Boolean)
          : []
      );
      if (!latestVer) {
        return tool;
      }

      const dirRes = await timedFetch(
        `https://api.github.com/repos/microsoft/winget-pkgs/contents/manifests/${pkgPath}/${encodeURIComponent(latestVer)}`,
        { headers: ghHeaders }
      );
      if (!dirRes.ok) {
        return tool;
      }

      const files = (await dirRes.json()) as Array<{ name?: string; url?: string }>;
      const installerFile = Array.isArray(files)
        ? files.find((f) => f.name?.endsWith(".installer.yaml"))
        : undefined;
      if (!installerFile?.name) {
        return tool;
      }

      const yamlRes = await timedFetch(
        `https://api.github.com/repos/microsoft/winget-pkgs/contents/manifests/${pkgPath}/${encodeURIComponent(latestVer)}/${encodeURIComponent(installerFile.name)}`,
        {
          headers: {
            ...ghHeaders,
            Accept: "application/vnd.github.raw",
          },
        }
      );
      if (!yamlRes.ok) {
        return tool;
      }

      const parsed = parseWingetInstallerYaml(await yamlRes.text());
      if (!parsed) {
        return tool;
      }

      let fileSize = tool.file_size;
      try {
        const headRes = await timedFetch(parsed.url, {
          method: "HEAD",
          redirect: "follow",
          headers: BROWSER_HEADERS,
        });
        if (headRes.ok) {
          fileSize = resolveContentLength(headRes, tool.file_size);
        }
      } catch {
        // Keep existing file_size when CDN rejects HEAD (e.g. Foxit CDN 403)
      }

      return persistVendorSync(db, tool, {
        version: `v${latestVer}`,
        filename: parsed.filename,
        fileSize,
        externalUrl: parsed.url,
        sha256: parsed.sha256,
      });
    }

    if (kind === "edge-msi") {
      const apiRes = await timedFetch(
        "https://edgeupdates.microsoft.com/api/products?view=enterprise",
        { headers: FETCH_HEADERS }
      );
      if (!apiRes.ok) {
        return tool;
      }
      const parsed = parseEdgeEnterpriseRelease(await apiRes.json());
      if (!parsed) {
        return tool;
      }

      return persistVendorSync(db, tool, {
        version: `v${parsed.version}`,
        filename: "MicrosoftEdgeEnterpriseX64.msi",
        fileSize: parsed.fileSize || tool.file_size,
        externalUrl: parsed.url,
      });
    }

    if (kind === "edge-web") {
      const [headRes, apiRes] = await Promise.allSettled([
        timedFetch(currentUrl, {
          method: "HEAD",
          redirect: "follow",
          headers: FETCH_HEADERS,
        }),
        timedFetch(
          "https://edgeupdates.microsoft.com/api/products?view=enterprise",
          { headers: FETCH_HEADERS }
        ),
      ]);
      if (headRes.status !== "fulfilled" || !headRes.value.ok) {
        return tool;
      }

      let version = tool.version;
      if (apiRes.status === "fulfilled" && apiRes.value.ok) {
        const parsed = parseEdgeEnterpriseRelease(await apiRes.value.json());
        if (parsed) version = `v${parsed.version}`;
      }

      return persistVendorSync(db, tool, {
        version,
        filename: tool.filename || "MicrosoftEdgeSetup.exe",
        fileSize: resolveContentLength(headRes.value, tool.file_size),
        externalUrl: currentUrl,
      });
    }

    if (kind === "vscode" || kind === "discord") {
      const redirRes = await timedFetch(currentUrl, {
        method: "HEAD",
        redirect: "manual",
        headers: FETCH_HEADERS,
      });
      const location = redirRes.headers.get("Location");
      const parsed =
        kind === "vscode"
          ? parseVsCodeRedirect(location)
          : parseDiscordRedirect(location);
      if (!parsed || !location) {
        return tool;
      }

      const headRes = await timedFetch(location, {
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

    if (
      kind === "hwmonitor" ||
      kind === "coretemp" ||
      kind === "wiztree" ||
      kind === "idm"
    ) {
      const pageUrl =
        kind === "hwmonitor"
          ? "https://www.cpuid.com/softwares/hwmonitor.html"
          : kind === "coretemp"
            ? "https://www.alcpu.com/CoreTemp/"
            : kind === "wiztree"
              ? "https://diskanalyzer.com/download"
              : "https://www.internetdownloadmanager.com/download.html";
      const pageRes = await timedFetch(pageUrl, { headers: BROWSER_HEADERS });
      if (!pageRes.ok) {
        return tool;
      }

      const html = await pageRes.text();
      const parsed =
        kind === "hwmonitor"
          ? parseHwMonitorDownload(html)
          : kind === "coretemp"
            ? parseCoreTempDownload(html)
            : kind === "wiztree"
              ? parseWizTreeDownload(html)
              : parseIdmDownload(html);
      if (!parsed) {
        return tool;
      }

      const headRes = await timedFetch(parsed.url, {
        method: "HEAD",
        redirect: "follow",
        headers: BROWSER_HEADERS,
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

    if (kind === "occt" || kind === "steam") {
      const headRes = await timedFetch(currentUrl, {
        method: "HEAD",
        redirect: "follow",
        headers: BROWSER_HEADERS,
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
        filename: tool.filename || (kind === "occt" ? "OCCT.exe" : "SteamSetup.exe"),
        fileSize: resolveContentLength(headRes, tool.file_size),
        externalUrl: currentUrl,
      });
    }

    // techpowerup-gpuz | techpowerup-vmware | techpowerup-furmark
    const pageRes = await timedFetch(currentUrl, { headers: BROWSER_HEADERS });
    if (!pageRes.ok) {
      return tool;
    }

    const app =
      kind === "techpowerup-gpuz"
        ? "gpuz"
        : kind === "techpowerup-furmark"
          ? "furmark"
          : "vmware";
    const ver = parseTechPowerUpVersion(await pageRes.text(), app);
    if (!ver) {
      return tool;
    }

    const formattedVer = app === "vmware" ? ver : `v${ver}`;
    return persistVendorSync(db, tool, {
      version: formattedVer,
      filename: tool.filename,
      fileSize: tool.file_size,
      externalUrl: currentUrl,
    });
  } catch {
    return tool;
  }
}

export async function ensureFreshVendorTool(
  db: D1Database,
  tool: ToolRow,
  githubToken?: string
): Promise<ToolRow> {
  if (!isVendorAutoSyncTool(tool)) {
    return tool;
  }
  if (!isGithubSyncStale(tool.synced_at)) {
    return tool;
  }
  return syncVendorTool(db, tool, githubToken);
}

/**
 * Estimates the worst-case number of outbound HTTP fetches required to sync a tool,
 * keeping each Cloudflare Cron batch safely within the 50-subrequest free-tier limit.
 */
export function estimateToolSyncSubrequests(
  tool: Pick<ToolRow, "source_type" | "external_url">
): number {
  if (tool.source_type === "github_release") {
    return 1;
  }
  const kind = detectVendorKind(tool);
  if (!kind) {
    return 0;
  }
  if (kind.startsWith("winget-")) {
    return 4;
  }
  if (kind === "mikrotik" || kind === "virtualbox") {
    return 3;
  }
  if (
    kind === "edge-msi" ||
    kind === "coccoc" ||
    kind === "occt" ||
    kind === "steam" ||
    kind.startsWith("techpowerup-")
  ) {
    return 1;
  }
  return 2;
}

export function selectCronSyncBatch(
  tools: ToolRow[],
  maxSubrequests = 40,
  maxTools = 20
): ToolRow[] {
  const batch: ToolRow[] = [];
  let usedSubrequests = 0;

  for (const tool of tools) {
    if (batch.length >= maxTools) {
      break;
    }
    const cost = estimateToolSyncSubrequests(tool);
    if (cost <= 0) {
      continue;
    }
    if (usedSubrequests + cost > maxSubrequests) {
      continue;
    }
    batch.push(tool);
    usedSubrequests += cost;
  }

  return batch;
}
