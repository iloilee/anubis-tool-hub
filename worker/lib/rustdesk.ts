import type { Env, ToolRow } from "../types";

export const RUSTDESK_SLUG = "rustdesk";

export function isRustDeskConfigured(
  env: Pick<Env, "RUSTDESK_HOST" | "RUSTDESK_KEY">
): boolean {
  return Boolean(env.RUSTDESK_HOST?.trim() && env.RUSTDESK_KEY?.trim());
}

export function getMasterInternalPin(
  env: Pick<Env, "INTERNAL_PIN" | "RUSTDESK_PIN">
): string | null {
  return env.INTERNAL_PIN?.trim() || env.RUSTDESK_PIN?.trim() || null;
}

export function isToolProtected(
  tool: Pick<ToolRow, "is_internal">,
  env: Pick<Env, "INTERNAL_PIN" | "RUSTDESK_PIN">
): boolean {
  return tool.is_internal === 1 && Boolean(getMasterInternalPin(env));
}

/**
 * Builds a RustDesk self-host filename (`rustdesk-host=...,key=....exe`) while
 * strictly stripping characters outside the safe host/base64-key alphabets.
 */
export function buildRustDeskFilename(host: string, key: string): string {
  const safeHost = host.trim().replace(/[^A-Za-z0-9._:-]/g, "");
  const safeKey = key.trim().replace(/[^A-Za-z0-9+=_-]/g, "");
  if (!safeHost || !safeKey) {
    throw new Error("RUSTDESK_HOST hoặc RUSTDESK_KEY không hợp lệ");
  }
  return `rustdesk-host=${safeHost},key=${safeKey}.exe`;
}

export function escapePsSingleQuoted(value: string): string {
  return value.replace(/[\r\n\0]+/g, " ").replace(/'/g, "''");
}

/**
 * Secret-free PowerShell bootstrapper that prompts for the masked 6-digit master PIN
 * and fetches the full download/install script via the X-Tool-Pin header.
 */
export function buildToolPinPromptScript(
  origin: string,
  slug: string,
  label = slug
): string {
  const safeOrigin = escapePsSingleQuoted(origin);
  const safeSlug = escapePsSingleQuoted(slug);
  const safeLabel = escapePsSingleQuoted(label);

  return [
    "$ErrorActionPreference = 'Stop'",
    `$sec = Read-Host 'Nhap ma PIN 6 so noi bo cho ${safeLabel}' -AsSecureString`,
    "$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)",
    "try { $pin = [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }",
    "if ($pin -notmatch '^\\d{6}$') { throw 'Ma PIN phai gom dung 6 chu so.' }",
    `Invoke-RestMethod -Uri '${safeOrigin}/ps/${safeSlug}' -Headers @{ 'X-Tool-Pin' = $pin } | Invoke-Expression`,
  ].join("\n");
}

export function buildRustDeskPinPromptScript(origin: string, slug: string): string {
  return buildToolPinPromptScript(origin, slug, `RustDesk (${slug})`);
}

/**
 * Generates the silent-install PowerShell script for RustDesk using a filename
 * carrying the self-host domain & public key, then cleans up the temp installer.
 */
export function buildRustDeskInstallScript(
  downloadUrl: string,
  filename: string,
  version: string
): string {
  const safeUrl = escapePsSingleQuoted(downloadUrl);
  const safeFilename = escapePsSingleQuoted(filename);
  const safeVersion = escapePsSingleQuoted(version || "latest");

  return [
    "$ErrorActionPreference = 'Stop'",
    `$installer = Join-Path $env:TEMP '${safeFilename}'`,
    `Write-Host '[ToolHub] Downloading RustDesk Self-Host (${safeVersion})...' -ForegroundColor Yellow`,
    `Invoke-WebRequest -Uri '${safeUrl}' -OutFile $installer -UseBasicParsing`,
    "try {",
    '  Write-Host "[ToolHub] Installing RustDesk silently (UAC prompt may appear)..." -ForegroundColor Cyan',
    "  $proc = Start-Process -FilePath $installer -ArgumentList '--silent-install' -Verb RunAs -Wait -PassThru",
    '  if ($proc.ExitCode -ne 0) { throw "RustDesk silent install exited with code $($proc.ExitCode)" }',
    '  Write-Host "[ToolHub] RustDesk installed & configured successfully." -ForegroundColor Green',
    "} finally {",
    "  Remove-Item -Path $installer -Force -ErrorAction SilentlyContinue",
    "}",
  ].join("\n");
}

/**
 * Generates a PowerShell script to download a tool (and verify SHA-256 if provided),
 * safely single-quoting all untrusted metadata to prevent PowerShell expression injection.
 */
export function buildToolDownloadScript(opts: {
  name: string;
  version: string;
  filename: string;
  downloadUrl: string;
  sha256?: string;
}): string {
  const safeName = escapePsSingleQuoted(opts.name);
  const safeVersion = escapePsSingleQuoted(opts.version || "latest");
  const safeFilename = escapePsSingleQuoted(opts.filename);
  const safeUrl = escapePsSingleQuoted(opts.downloadUrl);
  const rawSha = (opts.sha256 || "").trim().toLowerCase();
  const validSha = /^[a-f0-9]{64}$/.test(rawSha) ? rawSha : "";

  const lines = [
    "$ErrorActionPreference = 'Stop'",
    `$out = Join-Path (Get-Location) '${safeFilename}'`,
    `Write-Host '[ToolHub] Downloading ${safeName} (${safeVersion})...' -ForegroundColor Yellow`,
    `Invoke-WebRequest -Uri '${safeUrl}' -OutFile $out -UseBasicParsing`,
  ];

  if (validSha) {
    lines.push(
      "$actual = (Get-FileHash -Path $out -Algorithm SHA256).Hash.ToLower()",
      `if ($actual -ne '${validSha}') { Remove-Item $out -Force; throw ('SHA256 mismatch! Expected ${validSha}, got ' + $actual) }`,
      "Write-Host '[ToolHub] SHA256 verified OK.' -ForegroundColor Green"
    );
  }

  lines.push("Write-Host ('[ToolHub] Saved to ' + $out) -ForegroundColor Green");
  return lines.join("\n");
}
