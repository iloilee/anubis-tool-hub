import { describe, expect, it, vi } from "vitest";
import { StreamingSha256 } from "../src/lib/sha256";
import {
  buildSessionCookie,
  computeNextRateLimitState,
  constantTimeEqual,
  createDownloadToken,
  createSessionToken,
  formatLockoutRemaining,
  isSameOriginRequest,
  isSessionActive,
  normalizeClientIp,
  parseSessionToken,
  revokeSession,
  storeSession,
  verifyDownloadToken,
  verifySessionToken,
  type RateLimitState,
} from "../worker/lib/auth";
import { fetchAuthenticatedReleaseAsset, pickReleaseAsset } from "../worker/lib/github";
import {
  getCategoryLabel,
  getSourceLabel,
  getToolDescription,
} from "../src/lib/i18n";
import { groupToolsForDisplay } from "../src/lib/toolGroups";
import { formatRelativeTime, type PublicTool } from "../src/types";
import {
  detectWinBoxTrack,
  parseSha256File,
  parseWinBoxVersion,
} from "../worker/lib/mikrotik";
import {
  detectVendorKind,
  estimateToolSyncSubrequests,
  formatLastModifiedDate,
  parseAnyDeskWindowsVersion,
  parseBitwardenRedirect,
  parseChromeVersionHistory,
  parseCoreTempDownload,
  parseCpuZDownload,
  parseDiscordRedirect,
  parseEdgeEnterpriseRelease,
  parseFirefoxVersion,
  parseHwMonitorDownload,
  parseIdmDownload,
  parseSourceForgeLatestRedirect,
  parseTailscaleVersion,
  parseTechPowerUpVersion,
  parseUltraViewerDownload,
  parseUniKeyDownload,
  parseVirtualBoxVersion,
  parseVirtualBoxWinExe,
  parseVsCodeRedirect,
  parseWinRarDownload,
  parseWingetInstallerYaml,
  parseWizTreeDownload,
  parseZaloRedirect,
  pickLatestSemverName,
  selectCronSyncBatch,
} from "../worker/lib/vendorSync";
import type { ToolRow } from "../worker/types";
import {
  buildRustDeskFilename,
  buildRustDeskInstallScript,
  buildRustDeskPinPromptScript,
  buildToolDownloadScript,
  getMasterInternalPin,
  isToolProtected,
} from "../worker/lib/rustdesk";
import {
  multipartCompleteSchema,
  r2StoredKeySchema,
  r2UploadKeySchema,
  sanitizeFilename,
  slugSchema,
  toolInputSchema,
} from "../worker/lib/validation";

describe("validation helpers", () => {
  it("accepts valid lowercase slugs and rejects reserved or invalid slugs", () => {
    expect(slugSchema.safeParse("batchip").success).toBe(true);
    expect(slugSchema.safeParse("rustdesk-client").success).toBe(true);

    expect(slugSchema.safeParse("admin").success).toBe(false);
    expect(slugSchema.safeParse("api").success).toBe(false);
    expect(slugSchema.safeParse("d").success).toBe(false);
    expect(slugSchema.safeParse("ps").success).toBe(false);
    expect(slugSchema.safeParse("invalid/slug").success).toBe(false);
    expect(slugSchema.safeParse("-leading").success).toBe(false);
  });

  it("validates external_url protocol strictly", () => {
    const ok = toolInputSchema.safeParse({
      slug: "nextcloud-pack",
      name: "Pack",
      source_type: "external",
      external_url: "https://cloud.anubis.id.vn/s/demo/download",
    });
    expect(ok.success).toBe(true);

    const bad = toolInputSchema.safeParse({
      slug: "xss-pack",
      name: "Bad",
      source_type: "external",
      external_url: "javascript:alert(1)",
    });
    expect(bad.success).toBe(false);
  });

  it("sanitizes filenames against traversal and unsafe characters", () => {
    expect(sanitizeFilename("../../evil/BatchIP Server.exe")).toBe(
      "BatchIP_Server.exe"
    );
    expect(sanitizeFilename('...bad"name\r\n.zip')).toBe("badname.zip");
    expect(sanitizeFilename("")).toBe("download.bin");
  });
});

describe("auth helpers", () => {
  const secret = "a".repeat(64);

  it("performs constant-time comparison accurately", async () => {
    expect(await constantTimeEqual("anubis-demo", "anubis-demo")).toBe(true);
    expect(await constantTimeEqual("anubis-demo", "anubis-nope")).toBe(false);
    expect(await constantTimeEqual("short", "much-longer-password")).toBe(false);
  });

  it("signs, verifies, and rejects tampered or expired session tokens", async () => {
    const now = 1_700_000_000_000;
    const token = await createSessionToken(secret, now);
    expect(await verifySessionToken(token, secret, now + 60_000)).toBe(true);

    const [payload, sig] = token.split(".");
    const tamperedSig = `${payload}.${sig.startsWith("A") ? "B" : "A"}${sig.slice(1)}`;
    const tamperedPayload = `${payload.startsWith("A") ? "B" : "A"}${payload.slice(1)}.${sig}`;
    expect(await verifySessionToken(tamperedSig, secret, now + 60_000)).toBe(false);
    expect(await verifySessionToken(tamperedPayload, secret, now + 60_000)).toBe(false);
    expect(await verifySessionToken(token, "wrong-secret", now + 60_000)).toBe(
      false
    );
    expect(
      await verifySessionToken(token, secret, now + 25 * 60 * 60 * 1000)
    ).toBe(false);
  });
});

describe("github release picker", () => {
  it("matches asset pattern case-insensitively or falls back to first asset", () => {
    const assets = [
      {
        name: "BatchIPServer-source.zip",
        size: 50000,
        browser_download_url: "https://example.com/source.zip",
      },
      {
        name: "BatchIPServer.exe",
        size: 132096,
        browser_download_url: "https://example.com/BatchIPServer.exe",
      },
    ];

    expect(pickReleaseAsset(assets, ".exe")?.name).toBe("BatchIPServer.exe");
    expect(pickReleaseAsset(assets, ".msi")?.name).toBe(
      "BatchIPServer-source.zip"
    );
    expect(pickReleaseAsset(assets, undefined)?.name).toBe(
      "BatchIPServer-source.zip"
    );
    expect(pickReleaseAsset([], ".exe")).toBeNull();
  });

  it("streams private release assets via the API URL without leaking the token to the redirect host", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({ url: input, init });
      if (input.endsWith("/releases/latest")) {
        return new Response(
          JSON.stringify({
            tag_name: "v1.0.0",
            assets: [
              {
                name: "windows_cleanup.bat",
                size: 10,
                browser_download_url: "https://github.com/x/y/releases/download/v1.0.0/windows_cleanup.bat",
                url: "https://api.github.com/repos/iloilee/windows_cleanup/releases/assets/42",
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (input.endsWith("/releases/assets/42")) {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://objects.githubusercontent.com/signed?x=1" },
        });
      }
      return new Response("@echo off", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const res = await fetchAuthenticatedReleaseAsset(
        "iloilee/windows_cleanup",
        ".bat",
        "ghp_test"
      );
      expect(res?.ok).toBe(true);
      expect(await res?.text()).toBe("@echo off");

      expect(calls).toHaveLength(3);
      const assetHeaders = calls[1].init?.headers as Record<string, string>;
      expect(assetHeaders.Accept).toBe("application/octet-stream");
      expect(assetHeaders.Authorization).toBe("Bearer ghp_test");
      expect(calls[1].init?.redirect).toBe("manual");

      const finalHeaders = calls[2].init?.headers as Record<string, string>;
      expect(calls[2].url).toBe("https://objects.githubusercontent.com/signed?x=1");
      expect(finalHeaders.Authorization).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

async function webCryptoSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

describe("streaming sha256 & multipart validation", () => {
  it("matches Web Crypto SHA-256 for empty, UTF-8, and unevenly chunked 200KB data", async () => {
    const emptyHasher = new StreamingSha256();
    expect(emptyHasher.digestHex()).toBe(
      await webCryptoSha256Hex(new Uint8Array(0))
    );

    const textBytes = new TextEncoder().encode("tool.anubis.id.vn - Cobalt Ops");
    const textHasher = new StreamingSha256();
    textHasher.update(textBytes);
    expect(textHasher.digestHex()).toBe(await webCryptoSha256Hex(textBytes));

    const large = new Uint8Array(200 * 1024);
    for (let i = 0; i < large.length; i++) {
      large[i] = (i * 31 + 7) & 0xff;
    }

    const chunkHasher = new StreamingSha256();
    const sizes = [13, 64, 65537];
    let offset = 0;
    let step = 0;
    while (offset < large.length) {
      const size = step < sizes.length ? sizes[step] : large.length - offset;
      chunkHasher.update(large.subarray(offset, offset + size));
      offset += size;
      step++;
    }

    expect(chunkHasher.digestHex()).toBe(await webCryptoSha256Hex(large));
  });

  it("validates server-generated R2 keys and multipart complete payloads", () => {
    const validKey =
      "uploads/123e4567-e89b-12d3-a456-426614174000/VMware-Workstation.exe";
    expect(r2UploadKeySchema.safeParse(validKey).success).toBe(true);
    expect(
      r2UploadKeySchema.safeParse("uploads/../secret/file.exe").success
    ).toBe(false);
    expect(r2UploadKeySchema.safeParse("other/folder/file.exe").success).toBe(
      false
    );

    expect(
      multipartCompleteSchema.safeParse({
        r2_key: validKey,
        upload_id: "upload-abc-123",
        filename: "VMware-Workstation.exe",
        file_size: 280609368,
        sha256: "a".repeat(64),
        parts: [{ partNumber: 1, etag: '"etag-1"' }],
      }).success
    ).toBe(true);

    expect(
      multipartCompleteSchema.safeParse({
        r2_key: validKey,
        upload_id: "upload-abc-123",
        filename: "VMware-Workstation.exe",
        file_size: 280609368,
        sha256: "not-hex",
        parts: [{ partNumber: 1, etag: '"etag-1"' }],
      }).success
    ).toBe(false);

    expect(
      multipartCompleteSchema.safeParse({
        r2_key: validKey,
        upload_id: "upload-abc-123",
        filename: "VMware-Workstation.exe",
        file_size: 280609368,
        sha256: "",
        parts: [],
      }).success
    ).toBe(false);
  });
});

describe("rustdesk self-host helpers", () => {
  it("builds safe rustdesk-host,key filenames preserving = and +", () => {
    expect(
      buildRustDeskFilename(
        "rustdesk.anubis.id.vn",
        "F7aZG0vjJyC2o9wzPEIbIByM98rtEi352HJMPerMR3g="
      )
    ).toBe(
      "rustdesk-host=rustdesk.anubis.id.vn,key=F7aZG0vjJyC2o9wzPEIbIByM98rtEi352HJMPerMR3g=.exe"
    );

    expect(buildRustDeskFilename("rd.ex/ample.com", "abc+/123\"=\r\n")).toBe(
      "rustdesk-host=rd.example.com,key=abc+123=.exe"
    );
    expect(() => buildRustDeskFilename("///", "key=")).toThrow();
  });

  it("protects tools flagged is_internal=1 using INTERNAL_PIN with RUSTDESK_PIN fallback", () => {
    const masterEnv = { INTERNAL_PIN: "244497" };
    expect(getMasterInternalPin(masterEnv)).toBe("244497");
    expect(isToolProtected({ is_internal: 1 }, masterEnv)).toBe(true);
    expect(isToolProtected({ is_internal: 0 }, masterEnv)).toBe(false);

    const fallbackEnv = { RUSTDESK_PIN: "123456" };
    expect(getMasterInternalPin(fallbackEnv)).toBe("123456");
    expect(isToolProtected({ is_internal: 1 }, fallbackEnv)).toBe(true);

    expect(isToolProtected({ is_internal: 1 }, { INTERNAL_PIN: "" })).toBe(false);

    const parsedInternal = toolInputSchema.safeParse({
      slug: "internal-app",
      name: "Internal App",
      source_type: "r2",
      r2_key: "uploads/123e4567-e89b-12d3-a456-426614174000/app.zip",
      is_internal: true,
    });
    expect(parsedInternal.success).toBe(true);
    if (parsedInternal.success) {
      expect(parsedInternal.data.is_internal).toBe(true);
    }
  });

  it("generates secret-free PIN prompt and silent-install scripts", () => {
    const promptScript = buildRustDeskPinPromptScript(
      "https://tool.anubis.id.vn",
      "rustdesk"
    );
    expect(promptScript).toContain("Read-Host");
    expect(promptScript).toContain("-AsSecureString");
    expect(promptScript).toContain("X-Tool-Pin");
    expect(promptScript).not.toContain("rustdesk.anubis.id.vn");
    expect(promptScript).not.toContain("F7aZG0vjJyC2o9wzPEIbIByM98rtEi352HJMPerMR3g=");

    const installScript = buildRustDeskInstallScript(
      "https://github.com/rustdesk/rustdesk/releases/download/1.5.3/rustdesk-1.5.3-x86_64.exe",
      "rustdesk-host=rustdesk.anubis.id.vn,key=TEST=.exe",
      "1.5.3"
    );
    expect(installScript).toContain("--silent-install");
    expect(installScript).toContain("-Verb RunAs");
    expect(installScript).toContain("finally");
    expect(installScript).toContain("Remove-Item -Path $installer");
  });

  it("signs and verifies short-lived download tokens scoped by slug", async () => {
    const secret = "b".repeat(64);
    const now = 1_700_000_000_000;
    const token = await createDownloadToken("rustdesk", secret, now);

    expect(await verifyDownloadToken(token, "rustdesk", secret, now + 30_000)).toBe(true);
    expect(await verifyDownloadToken(token, "ngc", secret, now + 30_000)).toBe(false);
    expect(await verifyDownloadToken(token, "rustdesk", "wrong", now + 30_000)).toBe(false);
    expect(await verifyDownloadToken(token, "rustdesk", secret, now + 125_000)).toBe(false);

    const [p, s] = token.split(".");
    const tampered = `${p}.${s.startsWith("A") ? "B" : "A"}${s.slice(1)}`;
    expect(await verifyDownloadToken(tampered, "rustdesk", secret, now + 30_000)).toBe(false);
  });

  it("binds download tokens to the unlocking client IP", async () => {
    const secret = "c".repeat(64);
    const now = 1_700_000_000_000;
    const ip = "203.0.113.7";
    const token = await createDownloadToken("windows-cleanup", secret, now, ip);

    expect(
      await verifyDownloadToken(token, "windows-cleanup", secret, now + 10_000, ip)
    ).toBe(true);
    expect(
      await verifyDownloadToken(token, "windows-cleanup", secret, now + 10_000, "198.51.100.9")
    ).toBe(false);
    expect(
      await verifyDownloadToken(token, "windows-cleanup", secret, now + 10_000)
    ).toBe(false);
  });
});

function makeFakeSessionDb() {
  const rows = new Map<string, { expires_at: number }>();
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...next: unknown[]) => stmt(sql, next),
    async first<T>(): Promise<T | null> {
      if (sql.startsWith("SELECT 1 AS ok FROM admin_sessions")) {
        const row = rows.get(args[0] as string);
        return row && row.expires_at > (args[1] as number)
          ? ({ ok: 1 } as T)
          : null;
      }
      throw new Error(`unexpected first(): ${sql}`);
    },
    async run() {
      if (sql.startsWith("INSERT INTO admin_sessions")) {
        rows.set(args[0] as string, { expires_at: args[1] as number });
      } else if (sql.startsWith("DELETE FROM admin_sessions WHERE jti")) {
        rows.delete(args[0] as string);
      } else if (sql.startsWith("DELETE FROM admin_sessions WHERE expires_at")) {
        for (const [k, v] of rows) if (v.expires_at <= (args[0] as number)) rows.delete(k);
      } else {
        throw new Error(`unexpected run(): ${sql}`);
      }
      return { success: true };
    },
  });
  const db = {
    prepare: (sql: string) => stmt(sql),
    async batch(list: Array<{ run: () => Promise<unknown> }>) {
      for (const s of list) await s.run();
      return [];
    },
  };
  return { db: db as unknown as D1Database, rows };
}

describe("revocable admin sessions", () => {
  it("stores sessions on login, rejects legacy jti-less tokens, and revokes on logout", async () => {
    const secret = "d".repeat(64);
    const { db, rows } = makeFakeSessionDb();

    const token = await createSessionToken(secret);
    const claims = await parseSessionToken(token, secret);
    expect(claims?.jti).toMatch(/^[0-9a-f-]{36}$/);

    expect(await isSessionActive(db, token, secret)).toBe(false);
    await storeSession(db, token, secret);
    expect(rows.size).toBe(1);
    expect(await isSessionActive(db, token, secret)).toBe(true);

    await revokeSession(db, token, secret);
    expect(rows.size).toBe(0);
    expect(await isSessionActive(db, token, secret)).toBe(false);
    // Signature is still valid, but the server no longer accepts the session.
    expect(await verifySessionToken(token, secret)).toBe(true);

    const legacy = await createSessionToken(secret, Date.now(), "");
    expect((await parseSessionToken(legacy, secret))?.jti).toBe("");
    expect(await isSessionActive(db, legacy, secret)).toBe(false);
  });
});

describe("mikrotik winbox auto-sync helpers", () => {
  it("detects WinBox 4 and WinBox 3 tracks strictly from official URLs", () => {
    expect(
      detectWinBoxTrack({
        source_type: "external",
        external_url:
          "https://download.mikrotik.com/routeros/winbox/4.5/WinBox_Windows.zip",
      })
    ).toEqual({ major: 4, filename: "WinBox_Windows.zip" });

    expect(
      detectWinBoxTrack({
        source_type: "external",
        external_url:
          "https://download.mikrotik.com/routeros/winbox/3.43/winbox64.exe",
      })
    ).toEqual({ major: 3, filename: "winbox64.exe" });

    expect(
      detectWinBoxTrack({
        source_type: "external",
        external_url: "https://example.com/WinBox_Windows.zip",
      })
    ).toBeNull();
    expect(
      detectWinBoxTrack({
        source_type: "github_release",
        external_url:
          "https://download.mikrotik.com/routeros/winbox/4.5/WinBox_Windows.zip",
      })
    ).toBeNull();
  });

  it("parses LATEST.4 / LATEST.3 version strings and .sha256 files cleanly", () => {
    expect(parseWinBoxVersion(" 4.5 \n", 4)).toBe("4.5");
    expect(parseWinBoxVersion("4.5.1", 4)).toBe("4.5.1");
    expect(parseWinBoxVersion("3.43", 4)).toBeNull();
    expect(parseWinBoxVersion("3.43\r\n", 3)).toBe("3.43");
    expect(parseWinBoxVersion("<html>bad</html>", 3)).toBeNull();

    expect(
      parseSha256File(
        "C98C23F4D7E9E3C68264A79967E59EDE8DEFC86E4C7AF3C7EAE05D071EA867FD  WinBox_Windows.zip\n"
      )
    ).toBe("c98c23f4d7e9e3c68264a79967e59ede8defc86e4c7af3c7eae05d071ea867fd");
    expect(parseSha256File("invalid checksum")).toBe("");
  });
});

function makePublicTool(
  id: number,
  slug: string,
  name: string,
  version: string,
  requiresPin = false
): PublicTool {
  return {
    id,
    slug,
    name,
    description: `${name} desc`,
    category: "network",
    source_type: "external",
    github_repo: null,
    release_page_url: null,
    version,
    filename: `${slug}.exe`,
    file_size: 1024,
    sha256: "",
    downloads: 0,
    synced_at: null,
    updated_at: "2026-12-03T00:00:00Z",
    requires_pin: requiresPin,
  };
}

describe("frontend tool grouping", () => {
  it("groups winbox and windows-cleanup pairs in order while leaving single matches ungrouped", () => {
    const tools: PublicTool[] = [
      makePublicTool(1, "batchip", "BatchIPServer", "v1.1"),
      makePublicTool(11, "winbox", "MikroTik WinBox 4", "v4.5"),
      makePublicTool(12, "winbox3", "MikroTik WinBox 3 (Classic)", "v3.43"),
      makePublicTool(8, "windows-cleanup", "Windows Cleanup (Win 10/11)", "v2.0.0", true),
      makePublicTool(9, "xoaracw7", "Xóa Rác Windows 7", "v1.0.0", true),
    ];

    const entries = groupToolsForDisplay(tools);
    expect(entries).toHaveLength(3);

    expect(entries[0].groupTitle).toBeUndefined();
    expect(entries[0].variants.map((v) => v.tool.slug)).toEqual(["batchip"]);

    expect(entries[1].groupTitle).toBe("MikroTik WinBox");
    expect(entries[1].variants.map((v) => `${v.tabLabel}:${v.tool.slug}`)).toEqual([
      "WinBox 4:winbox",
      "WinBox 3:winbox3",
    ]);

    expect(entries[2].groupTitle).toBe("Windows Cleanup");
    expect(entries[2].variants.map((v) => `${v.tabLabel}:${v.tool.slug}`)).toEqual([
      "Win 10/11:windows-cleanup",
      "Win 7:xoaracw7",
    ]);

    const filteredSingle = groupToolsForDisplay([tools[2], tools[4]]);
    expect(filteredSingle).toHaveLength(2);
    expect(filteredSingle[0].groupTitle).toBeUndefined();
    expect(filteredSingle[0].variants[0].tool.slug).toBe("winbox3");
    expect(filteredSingle[1].groupTitle).toBeUndefined();
    expect(filteredSingle[1].variants[0].tool.slug).toBe("xoaracw7");
  });

  it("keeps AnyDesk & UltraViewer separate and groups WinRAR EN/VI plus 3 browsers", () => {
    const tools: PublicTool[] = [
      makePublicTool(13, "anydesk", "AnyDesk", "v9.8.4"),
      makePublicTool(14, "ultraviewer", "UltraViewer", "v6.6.133"),
      makePublicTool(21, "winrar", "WinRAR (x64 EN)", "v7.23"),
      makePublicTool(22, "winrar-vn", "WinRAR (x64 VI)", "v7.23"),
      makePublicTool(15, "chrome", "Google Chrome (Offline)", "v159.0.8154.59"),
      makePublicTool(16, "chrome-web", "Google Chrome (Web)", "v159.0.8154.59"),
      makePublicTool(17, "coccoc", "Cốc Cốc (Offline)", "2026-05-22"),
      makePublicTool(18, "coccoc-web", "Cốc Cốc (Web)", "latest"),
      makePublicTool(19, "brave", "Brave Browser (Offline)", "v1.100.62"),
      makePublicTool(20, "brave-web", "Brave Browser (Web)", "v1.100.62"),
    ];

    const entries = groupToolsForDisplay(tools);
    expect(entries).toHaveLength(6);

    expect(entries[0].groupTitle).toBeUndefined();
    expect(entries[0].variants.map((v) => v.tool.slug)).toEqual(["anydesk"]);

    expect(entries[1].groupTitle).toBeUndefined();
    expect(entries[1].variants.map((v) => v.tool.slug)).toEqual(["ultraviewer"]);

    expect(entries[2].groupTitle).toBe("WinRAR (x64)");
    expect(entries[2].variants.map((v) => `${v.subLabel}:${v.tool.slug}`)).toEqual([
      "EN:winrar",
      "VI:winrar-vn",
    ]);

    expect(entries[3].groupTitle).toBe("Google Chrome");
    expect(entries[3].variants.map((v) => `${v.subLabel}:${v.tool.slug}`)).toEqual([
      "Offline:chrome",
      "Web:chrome-web",
    ]);

    expect(entries[4].groupTitle).toBe("Cốc Cốc");
    expect(entries[4].variants.map((v) => `${v.subLabel}:${v.tool.slug}`)).toEqual([
      "Offline:coccoc",
      "Web:coccoc-web",
    ]);

    expect(entries[5].groupTitle).toBe("Brave Browser");
    expect(entries[5].variants.map((v) => `${v.subLabel}:${v.tool.slug}`)).toEqual([
      "Offline:brave",
      "Web:brave-web",
    ]);

    expect(
      toolInputSchema.safeParse({
        slug: "firefox",
        name: "Firefox",
        category: "browsers",
        source_type: "external",
        external_url: "https://example.com/firefox.exe",
      }).success
    ).toBe(true);

    expect(
      toolInputSchema.safeParse({
        slug: "rustdesk-test",
        name: "RustDesk Test",
        category: "remote",
        source_type: "external",
        external_url: "https://example.com/rd.exe",
      }).success
    ).toBe(true);
  });
});

describe("vendor auto-sync helpers", () => {
  it("detects vendor kinds strictly by source_type and official URLs", () => {
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://download.anydesk.com/AnyDesk.exe",
      })
    ).toBe("anydesk");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://dl2.ultraviewer.net/UltraViewer_setup_6.6.133_vi.exe",
      })
    ).toBe("ultraviewer");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://dl.google.com/chrome/install/ChromeStandaloneSetup64.exe",
      })
    ).toBe("chrome");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://dl.google.com/tag/s/defaultbrowser/update2/installers/ChromeSetup.exe",
      })
    ).toBe("chrome");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://files.coccoc.com/browser/coccoc_standalone_vi.exe",
      })
    ).toBe("coccoc");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://files.coccoc.com/browser/coccoc_vi.exe",
      })
    ).toBe("coccoc");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://vault.bitwarden.com/download/?app=desktop&platform=windows",
      })
    ).toBe("bitwarden");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://www.rarlab.com/rar/winrar-x64-723.exe",
      })
    ).toBe("winrar-en");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://www.rarlab.com/rar/winrar-x64-723vn.exe",
      })
    ).toBe("winrar-vn");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://zalo.me/download/zalo-pc",
      })
    ).toBe("zalo");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://download.mozilla.org/?product=firefox-latest-ssl&os=win64&lang=vi",
      })
    ).toBe("firefox");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://www.unikey.org/assets/release/unikey46RC2-230919-win64.zip",
      })
    ).toBe("unikey");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://download.cpuid.com/cpu-z/cpu-z_3.02-en.exe",
      })
    ).toBe("cpuz");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://sourceforge.net/projects/crystaldiskmark/files/latest/download",
      })
    ).toBe("sourceforge-latest");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe",
      })
    ).toBe("tailscale");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://download.virtualbox.org/virtualbox/7.2.22/VirtualBox-7.2.22-175245-Win.exe",
      })
    ).toBe("virtualbox");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://www.techpowerup.com/download/techpowerup-gpu-z/",
      })
    ).toBe("techpowerup-gpuz");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://www.techpowerup.com/download/vmware-workstation-pro/",
      })
    ).toBe("techpowerup-vmware");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://evil.example.com/AnyDesk.exe",
      })
    ).toBeNull();
  });

  it("groups Mozilla Firefox Offline/Web cleanly and parses Firefox, UniKey, CPU-Z, SourceForge, Tailscale, VirtualBox, and TechPowerUp", () => {
    const ffEntries = groupToolsForDisplay([
      makePublicTool(27, "firefox", "Mozilla Firefox (Offline x64)", "v161.0.1"),
      makePublicTool(28, "firefox-web", "Mozilla Firefox (Web Installer)", "v161.0.1"),
    ]);
    expect(ffEntries).toHaveLength(1);
    expect(ffEntries[0].groupTitle).toBe("Mozilla Firefox");
    expect(ffEntries[0].variants.map((v) => `${v.subLabel}:${v.tool.slug}`)).toEqual([
      "Offline:firefox",
      "Web:firefox-web",
    ]);

    const rdEntries = groupToolsForDisplay([
      makePublicTool(10, "rustdesk", "RustDesk Self-Host", "1.5.3", true),
      makePublicTool(44, "rustdesk-win", "RustDesk (Windows)", "1.5.3"),
      makePublicTool(45, "rustdesk-apk", "RustDesk (Android APK)", "1.5.3"),
    ]);
    expect(rdEntries).toHaveLength(2);
    expect(rdEntries[0].groupTitle).toBeUndefined();
    expect(rdEntries[0].variants.map((v) => v.tool.slug)).toEqual(["rustdesk"]);
    expect(rdEntries[1].groupTitle).toBe("RustDesk");
    expect(rdEntries[1].variants.map((v) => `${v.subLabel}:${v.tool.slug}`)).toEqual([
      "Windows:rustdesk-win",
      "Android (APK):rustdesk-apk",
    ]);

    expect(parseFirefoxVersion({ LATEST_FIREFOX_VERSION: "161.0.1" })).toBe("161.0.1");
    expect(parseFirefoxVersion({ LATEST_FIREFOX_VERSION: "bad" })).toBeNull();

    expect(
      parseUniKeyDownload(
        '<a href="https://www.unikey.org/assets/release/unikey46RC2-230919-win64.zip">DL</a>'
      )
    ).toEqual({
      url: "https://www.unikey.org/assets/release/unikey46RC2-230919-win64.zip",
      version: "4.6 RC2",
      filename: "unikey46RC2-230919-win64.zip",
    });

    expect(parseCpuZDownload('<a href="/cpu-z_3.02-en.exe">Setup</a>')).toEqual({
      url: "https://download.cpuid.com/cpu-z/cpu-z_3.02-en.exe",
      version: "3.02",
      filename: "cpu-z_3.02-en.exe",
    });

    expect(
      parseSourceForgeLatestRedirect(
        "https://downloads.sourceforge.net/project/crystaldiskmark/9.0.3/CrystalDiskMark9_0_3.zip?ts=abc"
      )
    ).toEqual({
      version: "9.0.3",
      filename: "CrystalDiskMark9_0_3.zip",
    });

    expect(parseTailscaleVersion({ ExesVersion: "1.106.3", Version: "1.106.3" })).toBe("1.106.3");
    expect(parseVirtualBoxVersion("7.2.22\n")).toBe("7.2.22");
    expect(
      parseVirtualBoxWinExe('<a href="VirtualBox-7.2.22-175245-Win.exe">Win</a>')
    ).toBe("VirtualBox-7.2.22-175245-Win.exe");

    expect(parseTechPowerUpVersion("<h1>TechPowerUp GPU-Z v2.72.0</h1>", "gpuz")).toBe("2.72.0");
    expect(parseTechPowerUpVersion("<h1>VMWare Workstation Pro 26H1u1</h1>", "vmware")).toBe("26H1u1");
  });

  it("parses Bitwarden, WinRAR EN/VI, Zalo, AnyDesk, UltraViewer, Chrome, and Last-Modified", () => {
    expect(
      parseBitwardenRedirect(
        "https://github.com/bitwarden/clients/releases/download/desktop-v2026.11.0/bit-Bitwarden-Installer-2026.11.0.exe"
      )
    ).toEqual({
      version: "2026.11.0",
      filename: "bit-Bitwarden-Installer-2026.11.0.exe",
    });
    expect(parseBitwardenRedirect(null)).toBeNull();

    const rarHtml =
      '<a href="/rar/winrar-x64-723.exe">EN</a> <a href="/rar/winrar-x64-723vn.exe">VI</a>';
    expect(parseWinRarDownload(rarHtml, "en")).toEqual({
      url: "https://www.rarlab.com/rar/winrar-x64-723.exe",
      version: "7.23",
      filename: "winrar-x64-723.exe",
    });
    expect(parseWinRarDownload(rarHtml, "vn")).toEqual({
      url: "https://www.rarlab.com/rar/winrar-x64-723vn.exe",
      version: "7.23",
      filename: "winrar-x64-723vn.exe",
    });

    expect(
      parseZaloRedirect("https://res-download-pc.zadn.vn/win/ZaloSetup-26.11.12.exe")
    ).toEqual({
      version: "26.11.12",
      filename: "ZaloSetup-26.11.12.exe",
    });
    expect(parseZaloRedirect("https://zalo.me/pc")).toBeNull();

    expect(
      parseAnyDeskWindowsVersion("19.11.2026 - 8.1.1 (Linux)\n25.11.2026 - 9.8.4 (Windows)")
    ).toBe("9.8.4");
    expect(parseAnyDeskWindowsVersion("No windows entry")).toBeNull();

    expect(
      parseUltraViewerDownload(
        '<a href="https://dl2.ultraviewer.net/UltraViewer_setup_6.6.133_vi.exe">Download</a>'
      )
    ).toEqual({
      url: "https://dl2.ultraviewer.net/UltraViewer_setup_6.6.133_vi.exe",
      version: "6.6.133",
      filename: "UltraViewer_setup_6.6.133_vi.exe",
    });

    expect(
      parseChromeVersionHistory({
        versions: [{ version: "159.0.8154.59" }],
      })
    ).toBe("159.0.8154.59");
    expect(parseChromeVersionHistory({ versions: [{ version: "bad" }] })).toBeNull();

    expect(formatLastModifiedDate("Fri, 22 May 2026 16:00:30 GMT")).toBe(
      "2026-05-22"
    );
    expect(formatLastModifiedDate(null)).toBeNull();
  });
});

describe("security hardening helpers", () => {
  it("escalates lockouts progressively: 5 fails -> 15m -> 2h -> 24h", () => {
    let t = 1_700_000_000;
    let state: RateLimitState | null = null;

    // 4 fails: unlocked
    for (let i = 0; i < 4; i++) {
      state = computeNextRateLimitState(state, t + i);
      expect(state.lockedUntil).toBe(0);
      expect(state.failCount).toBe(i + 1);
    }

    // 5th fail: locked 15 minutes (900s), strikeLevel 1
    state = computeNextRateLimitState(state, t + 10);
    expect(state.strikeLevel).toBe(1);
    expect(state.failCount).toBe(0);
    expect(state.lockedUntil).toBe(t + 10 + 15 * 60);

    // Attempts during active lock do not advance or overwrite lock
    const lockedDuring15m = computeNextRateLimitState(state, t + 100);
    expect(lockedDuring15m).toEqual(state);

    // After 15m expires + 5 more fails: locked 2 hours (7200s), strikeLevel 2
    t = state.lockedUntil + 1;
    for (let i = 0; i < 4; i++) {
      state = computeNextRateLimitState(state, t + i);
      expect(state.lockedUntil).toBe(0);
    }
    state = computeNextRateLimitState(state, t + 5);
    expect(state.strikeLevel).toBe(2);
    expect(state.failCount).toBe(0);
    expect(state.lockedUntil).toBe(t + 5 + 2 * 60 * 60);

    // After 2h expires + 5 more fails: locked 24 hours (86400s), strikeLevel 3
    t = state.lockedUntil + 1;
    for (let i = 0; i < 4; i++) {
      state = computeNextRateLimitState(state, t + i);
      expect(state.lockedUntil).toBe(0);
    }
    state = computeNextRateLimitState(state, t + 5);
    expect(state.strikeLevel).toBe(3);
    expect(state.lockedUntil).toBe(t + 5 + 24 * 60 * 60);

    // After 24h expires + 5 more fails within TTL: stays capped at 24h
    t = state.lockedUntil + 1;
    for (let i = 0; i < 4; i++) {
      state = computeNextRateLimitState(state, t + i);
    }
    state = computeNextRateLimitState(state, t + 5);
    expect(state.strikeLevel).toBe(3);
    expect(state.lockedUntil).toBe(t + 5 + 24 * 60 * 60);

    // After 48h+ idle: strike history resets to 0
    const resetState = computeNextRateLimitState(state, t + 5 + 48 * 60 * 60 + 1);
    expect(resetState.strikeLevel).toBe(0);
    expect(resetState.failCount).toBe(1);
    expect(resetState.lockedUntil).toBe(0);

    expect(formatLockoutRemaining(900)).toBe("15 phút");
    expect(formatLockoutRemaining(7200)).toBe("2 giờ");
    expect(formatLockoutRemaining(86400)).toBe("24 giờ");
    expect(formatLockoutRemaining(3661)).toBe("1 giờ 2 phút");
  });

  it("normalizes IPv4, IPv4-mapped IPv6, and collapses IPv6 to /64 prefixes", () => {
    expect(normalizeClientIp("203.0.113.10")).toBe("203.0.113.10");
    expect(normalizeClientIp("::ffff:203.0.113.10")).toBe("203.0.113.10");
    expect(normalizeClientIp("2001:db8:abcd:12::1")).toBe(
      "2001:0db8:abcd:0012::/64"
    );
    expect(normalizeClientIp("2001:db8:abcd:12:ffff:9999:8888:1")).toBe(
      "2001:0db8:abcd:0012::/64"
    );
  });

  it("enforces SameSite=Strict session cookies and verifies same-origin requests", () => {
    const cookie = buildSessionCookie("tok.sig", true);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Secure");

    expect(
      isSameOriginRequest(
        new Request("https://tool.anubis.id.vn/api/admin/tools", {
          method: "GET",
        })
      )
    ).toBe(true);
    expect(
      isSameOriginRequest(
        new Request("https://tool.anubis.id.vn/api/admin/tools", {
          method: "POST",
          headers: { Origin: "https://tool.anubis.id.vn" },
        })
      )
    ).toBe(true);
    expect(
      isSameOriginRequest(
        new Request("https://tool.anubis.id.vn/api/admin/tools", {
          method: "POST",
          headers: { Origin: "https://evil.example" },
        })
      )
    ).toBe(false);
    expect(
      isSameOriginRequest(
        new Request("https://tool.anubis.id.vn/api/admin/tools", {
          method: "DELETE",
        })
      )
    ).toBe(false);
  });

  it("prevents PowerShell double-quote expression injection in generated scripts", () => {
    const script = buildToolDownloadScript({
      name: 'Evil $(calc.exe) " + (whoami) + " \'; Start-Process calc; \'\nNewline',
      version: "$(Invoke-Expression 'bad')",
      filename: "safe'file.exe",
      downloadUrl: "https://tool.anubis.id.vn/d/test",
      sha256: "not-a-valid-sha",
    });

    expect(script).toContain("Write-Host '[ToolHub] Downloading ");
    expect(script).toContain("''");
    expect(script).not.toContain('\nNewline');
    expect(script).not.toContain('Write-Host "[ToolHub]');
    expect(script).not.toContain("Get-FileHash");

    const rdScript = buildRustDeskInstallScript(
      "https://example.com/rd.exe",
      "rd.exe",
      "$(calc)"
    );
    expect(rdScript).toContain(
      "Write-Host '[ToolHub] Downloading RustDesk Self-Host ($(calc))...' -ForegroundColor Yellow"
    );
  });

  it("validates stored R2 keys including legacy uploads/sordum while blocking traversal", () => {
    expect(r2StoredKeySchema.safeParse("uploads/sordum/Wub-v1.8.zip").success).toBe(
      true
    );
    expect(
      toolInputSchema.safeParse({
        slug: "wub",
        name: "Wub",
        source_type: "r2",
        r2_key: "uploads/sordum/Wub-v1.8.zip",
      }).success
    ).toBe(true);
    expect(
      toolInputSchema.safeParse({
        slug: "bad-r2",
        name: "Bad R2",
        source_type: "r2",
        r2_key: "secret/private.zip",
      }).success
    ).toBe(false);
    expect(
      toolInputSchema.safeParse({
        slug: "bad-r2-trav",
        name: "Bad R2",
        source_type: "r2",
        r2_key: "uploads/../secret/private.zip",
      }).success
    ).toBe(false);
  });

  it("groups Microsoft Edge Offline/Web and parses Winget & new vendor auto-sync sources", () => {
    const edgeEntries = groupToolsForDisplay([
      makePublicTool(46, "edge", "Microsoft Edge (Offline MSI)", "v158.0.4370.45"),
      makePublicTool(47, "edge-web", "Microsoft Edge (Web Installer)", "v158.0.4370.45"),
    ]);
    expect(edgeEntries).toHaveLength(1);
    expect(edgeEntries[0].groupTitle).toBe("Microsoft Edge");
    expect(edgeEntries[0].variants.map((v) => `${v.subLabel}:${v.tool.slug}`)).toEqual([
      "Offline:edge",
      "Web:edge-web",
    ]);

    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/abc/MicrosoftEdgeEnterpriseX64.msi",
      })
    ).toBe("edge-msi");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://c2rsetup.officeapps.live.com/c2r/downloadEdge.aspx?platform=Default&source=EdgeStablePage&Channel=Stable&language=en",
      })
    ).toBe("edge-web");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://code.visualstudio.com/sha/download?build=stable&os=win32-x64-user",
      })
    ).toBe("vscode");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://discord.com/api/downloads/distributions/app/installers/latest?channel=stable&platform=win&arch=x64",
      })
    ).toBe("discord");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://sourceforge.net/projects/xampp/files/latest/download",
      })
    ).toBe("sourceforge-latest");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://sourceforge.net/projects/qbittorrent/files/latest/download",
      })
    ).toBe("sourceforge-latest");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://www.techpowerup.com/download/furmark/",
      })
    ).toBe("techpowerup-furmark");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://www.ocbase.com/download/edition:Personal",
      })
    ).toBe("occt");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://cdn.fastly.steamstatic.com/client/installer/SteamSetup.exe",
      })
    ).toBe("steam");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url: "https://www.sac.sk/download/utildiag/hwi_860x.exe",
      })
    ).toBe("winget-hwinfo");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://storage.googleapis.com/antigravity-public/antigravity-hub/2.9.1-123/windows-x64/Antigravity-x64.exe",
      })
    ).toBe("winget-antigravity");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://cdn01.foxitsoftware.com/product/reader/desktop/win/2025.2.0/FoxitPDFReader20252_L10N_Setup_Prom_x64.exe",
      })
    ).toBe("winget-foxit");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://ftp.nluug.nl/pub/games/PC/guru3d/afterburner/[Guru3D]-MSIAfterburnerSetup466Build16757.zip",
      })
    ).toBe("winget-afterburner");
    expect(
      detectVendorKind({
        source_type: "external",
        external_url:
          "https://download.advanced-ip-scanner.com/download/files/Advanced_IP_Scanner_2.5.4594.1.exe",
      })
    ).toBe("winget-ipscanner");

    expect(
      parseEdgeEnterpriseRelease([
        { Product: "Beta", Releases: [] },
        {
          Product: "Stable",
          Releases: [
            {
              Platform: "Windows",
              Architecture: "x64",
              ProductVersion: "158.0.4370.45",
              Artifacts: [{ Location: "https://msedge.example/MicrosoftEdgeEnterpriseX64.msi", SizeInBytes: 294813696 }],
            },
          ],
        },
      ])
    ).toEqual({
      version: "158.0.4370.45",
      url: "https://msedge.example/MicrosoftEdgeEnterpriseX64.msi",
      fileSize: 294813696,
    });

    expect(
      parseVsCodeRedirect(
        "https://vscode.download.prss.microsoft.com/dbazure/download/stable/abc/VSCodeUserSetup-x64-1.149.0.exe"
      )
    ).toEqual({
      version: "1.149.0",
      filename: "VSCodeUserSetup-x64-1.149.0.exe",
    });

    expect(
      parseDiscordRedirect(
        "https://stable.dl2.discordapp.net/distro/app/stable/win/x64/1.0.9270/DiscordSetup.exe"
      )
    ).toEqual({
      version: "1.0.9270",
      filename: "DiscordSetup.exe",
    });

    expect(
      parseSourceForgeLatestRedirect(
        "https://downloads.sourceforge.net/project/xampp/XAMPP%20Windows/8.2.12/xampp-windows-x64-8.2.12-0-VS16-installer.exe?ts=abc"
      )
    ).toEqual({
      version: "8.2.12",
      filename: "xampp-windows-x64-8.2.12-0-VS16-installer.exe",
    });

    expect(
      parseSourceForgeLatestRedirect(
        "https://downloads.sourceforge.net/project/qbittorrent/qbittorrent-win32/qbittorrent-5.3.0/qbittorrent_5.3.0_x64_setup.exe?ts=abc"
      )
    ).toEqual({
      version: "5.3.0",
      filename: "qbittorrent_5.3.0_x64_setup.exe",
    });

    expect(parseHwMonitorDownload('<a href="/hwmonitor/hwmonitor_1.68.exe">DL</a>')).toEqual({
      url: "https://download.cpuid.com/hwmonitor/hwmonitor_1.68.exe",
      version: "1.68",
      filename: "hwmonitor_1.68.exe",
    });

    expect(
      parseCoreTempDownload('<a href="Core-Temp-setup-v1.21.0.207.exe">DL</a>')
    ).toEqual({
      url: "https://www.alcpu.com/CoreTemp/Core-Temp-setup-v1.21.0.207.exe",
      version: "1.21.0.207",
      filename: "Core-Temp-setup-v1.21.0.207.exe",
    });

    expect(
      parseWizTreeDownload('<a href="/files/wiztree_4_34_setup.exe">DL</a>')
    ).toEqual({
      url: "https://diskanalyzer.com/files/wiztree_4_34_setup.exe",
      version: "4.34",
      filename: "wiztree_4_34_setup.exe",
    });

    expect(
      parseIdmDownload('<a href="https://mirror2.internetdownloadmanager.com/idman643build19.exe">DL</a>')
    ).toEqual({
      url: "https://mirror2.internetdownloadmanager.com/idman643build19.exe",
      version: "6.43 Build 19",
      filename: "idman643build19.exe",
    });

    expect(parseTechPowerUpVersion("<h1>FurMark v2.11.0.4 Download</h1>", "furmark")).toBe(
      "2.11.0.4"
    );

    expect(pickLatestSemverName(["2.9.0", "2.10.0", "2.9.1", "README"])).toBe("2.10.0");

    expect(
      parseWingetInstallerYaml(
        [
          "Installers:",
          "- Architecture: arm64",
          "  InstallerUrl: https://example.com/app-arm64.exe",
          "  InstallerSha256: " + "b".repeat(64),
          "- Architecture: x64",
          "  InstallerUrl: https://example.com/app-x64.exe",
          "  InstallerSha256: " + "A".repeat(64),
        ].join("\n")
      )
    ).toEqual({
      url: "https://example.com/app-x64.exe",
      sha256: "a".repeat(64),
      filename: "app-x64.exe",
    });

    expect(
      parseWingetInstallerYaml(
        [
          "Installers:",
          "- Architecture: x86",
          "  InstallerUrl: https://download.advanced-ip-scanner.com/download/files/Advanced_IP_Scanner_2.5.4594.1.exe",
          "  InstallerSha256: " + "C".repeat(64),
        ].join("\n")
      )
    ).toEqual({
      url: "https://download.advanced-ip-scanner.com/download/files/Advanced_IP_Scanner_2.5.4594.1.exe",
      sha256: "c".repeat(64),
      filename: "Advanced_IP_Scanner_2.5.4594.1.exe",
    });
  });

  it("estimates subrequest costs and caps Cron sync batches under Cloudflare limits", () => {
    const mkRow = (
      id: number,
      slug: string,
      source_type: ToolRow["source_type"],
      external_url: string | null = null
    ): ToolRow => ({
      id,
      slug,
      name: slug,
      description: "",
      category: "windows",
      source_type,
      github_repo: source_type === "github_release" ? `owner/${slug}` : null,
      github_asset_pattern: ".exe",
      r2_key: source_type === "r2" ? `uploads/sordum/${slug}.zip` : null,
      external_url,
      cached_download_url: null,
      release_page_url: null,
      version: "1.0",
      filename: `${slug}.exe`,
      file_size: 1024,
      sha256: "",
      downloads: 0,
      is_active: 1,
      is_internal: 0,
      sort_order: id,
      synced_at: null,
      created_at: "2026-12-03T00:00:00Z",
      updated_at: "2026-12-03T00:00:00Z",
    });

    expect(
      estimateToolSyncSubrequests(mkRow(1, "bat", "github_release"))
    ).toBe(1);
    expect(
      estimateToolSyncSubrequests(
        mkRow(2, "hwinfo64", "external", "https://www.sac.sk/download/utildiag/hwi_860x.exe")
      )
    ).toBe(4);
    expect(
      estimateToolSyncSubrequests(
        mkRow(3, "virtualbox", "external", "https://download.virtualbox.org/virtualbox/7.2.22/VirtualBox-7.2.22-175245-Win.exe")
      )
    ).toBe(3);
    expect(
      estimateToolSyncSubrequests(
        mkRow(4, "vscode", "external", "https://code.visualstudio.com/sha/download?build=stable&os=win32-x64-user")
      )
    ).toBe(2);
    expect(estimateToolSyncSubrequests(mkRow(5, "wub", "r2"))).toBe(0);
    expect(
      estimateToolSyncSubrequests(
        mkRow(6, "speccy", "external", "https://download.ccleaner.com/spsetup133.exe")
      )
    ).toBe(0);

    // 12 Winget tools (cost 4 each = 48) + 1 R2 tool (cost 0): budget 40 allows 10 Winget tools
    const wingetList: ToolRow[] = [
      mkRow(1, "wub", "r2"),
      ...Array.from({ length: 12 }, (_, idx) =>
        mkRow(
          idx + 2,
          `winget-${idx}`,
          "external",
          "https://www.sac.sk/download/utildiag/hwi_860x.exe"
        )
      ),
    ];
    const wingetBatch = selectCronSyncBatch(wingetList, 40, 20);
    expect(wingetBatch).toHaveLength(10);
    expect(wingetBatch.every((t) => t.source_type !== "r2")).toBe(true);

    // 30 GitHub tools (cost 1 each): capped by maxTools = 20
    const ghList = Array.from({ length: 30 }, (_, idx) =>
      mkRow(idx + 1, `gh-${idx}`, "github_release")
    );
    const ghBatch = selectCronSyncBatch(ghList, 40, 20);
    expect(ghBatch).toHaveLength(20);
  });
});

describe("frontend i18n helpers", () => {
  it("translates category labels, source labels, relative time, and tool descriptions for VI/EN", () => {
    expect(getCategoryLabel("all", "vi")).toBe("Tất cả");
    expect(getCategoryLabel("all", "en")).toBe("All");
    expect(getCategoryLabel("hardware", "en")).toBe("Hardware & Test");

    expect(getSourceLabel("external", "vi")).toBe("Link ngoài");
    expect(getSourceLabel("external", "en")).toBe("External Link");

    expect(formatRelativeTime(null, "vi")).toBe("Chưa đồng bộ");
    expect(formatRelativeTime(null, "en")).toBe("Not synced");

    const twoMinsAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    expect(formatRelativeTime(twoMinsAgo, "vi")).toBe("2 phút trước");
    expect(formatRelativeTime(twoMinsAgo, "en")).toBe("2m ago");

    expect(getToolDescription("batchip", "Mô tả tiếng Việt", "vi")).toBe(
      "Mô tả tiếng Việt"
    );
    expect(getToolDescription("batchip", "Mô tả tiếng Việt", "en")).toContain(
      "BatchIP Server"
    );
    expect(getToolDescription("custom-unknown", "Fallback desc", "en")).toBe(
      "Fallback desc"
    );
  });
});
