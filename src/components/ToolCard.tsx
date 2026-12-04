import { useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  GitBranch,
  HardDrive,
  Link2,
  Lock,
  Terminal,
} from "lucide-react";
import {
  UI_COPY,
  getCategoryLabel,
  getSourceLabel,
  getToolDescription,
  type Lang,
} from "../lib/i18n";
import {
  formatBytes,
  formatRelativeTime,
  type PublicTool,
} from "../types";
import type { ToolVariantItem } from "../lib/toolGroups";

interface ToolCardProps {
  tool: PublicTool;
  variants?: ToolVariantItem[];
  groupTitle?: string;
  origin: string;
  displayHost: string;
  lang: Lang;
  onNotify: (msg: string) => void;
  onRequestPinDownload?: (tool: PublicTool) => void;
}

type CmdMode = "curl" | "irm";

export function ToolCard({
  tool,
  variants,
  groupTitle,
  origin,
  displayHost,
  lang,
  onNotify,
  onRequestPinDownload,
}: ToolCardProps) {
  const t = UI_COPY[lang].card;
  const variantList =
    variants && variants.length > 0
      ? variants
      : [{ tool, tabLabel: tool.name }];
  const hasMultipleVariants = variantList.length > 1;

  const [selectedSlug, setSelectedSlug] = useState<string>(
    variantList[0].tool.slug
  );
  const activeVariant =
    variantList.find((item) => item.tool.slug === selectedSlug) ??
    variantList[0];
  const activeTool = activeVariant.tool;

  const primaryTabs: ToolVariantItem[] = [];
  const seenPrimary = new Set<string>();
  for (const item of variantList) {
    if (!seenPrimary.has(item.tabLabel)) {
      seenPrimary.add(item.tabLabel);
      primaryTabs.push(item);
    }
  }

  const subOptions = variantList.filter(
    (item) => item.tabLabel === activeVariant.tabLabel && Boolean(item.subLabel)
  );
  const hasTwoLevels = variantList.some((item) => Boolean(item.subLabel));

  function selectVariant(next: ToolVariantItem) {
    setSelectedSlug(next.tool.slug);
    setCopiedKey(null);
    setCmdMode(next.tool.requires_pin ? "irm" : "curl");
  }

  function selectPrimaryTab(tabLabel: string) {
    const candidates = variantList.filter((item) => item.tabLabel === tabLabel);
    if (candidates.length === 0) return;
    const matchSameSub = activeVariant.subLabel
      ? candidates.find((item) => item.subLabel === activeVariant.subLabel)
      : undefined;
    selectVariant(matchSameSub ?? candidates[0]);
  }

  const [cmdMode, setCmdMode] = useState<CmdMode>(
    activeTool.requires_pin ? "irm" : "curl"
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const safeFilename = activeTool.filename || `${activeTool.slug}.exe`;
  const shortUrl = `${origin}/${activeTool.slug}`;
  const shortDisplay = `${displayHost}/${activeTool.slug}`;

  const curlCmd = activeTool.requires_pin
    ? `curl.exe -fL -H "X-Tool-Pin: <PIN>" -J -O "${origin}/d/${activeTool.slug}"`
    : `curl.exe -fL "${shortUrl}" -o "${safeFilename}"`;
  const irmCmd = `irm "${origin}/ps/${activeTool.slug}" | iex`;
  const activeCmd = cmdMode === "curl" ? curlCmd : irmCmd;

  async function copyText(text: string, key: string, message: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify(message);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
      onNotify(t.copyFail);
    }
  }

  return (
    <article
      className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] transition-colors duration-150 hover:border-[var(--border-strong)]"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      {/* Zone 1: Tool Identity, Metadata & Primary Actions */}
      <div className="flex flex-col gap-4 p-5 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold tracking-tight text-[var(--text-primary)] sm:text-lg">
              {hasMultipleVariants
                ? groupTitle || activeTool.name
                : activeTool.name}
            </h2>
            {hasMultipleVariants && primaryTabs.length > 1 && (
              <div
                role="tablist"
                aria-label={t.chooseVersion(groupTitle || activeTool.name)}
                className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] p-0.5"
              >
                {primaryTabs.map((tab) => {
                  const isSelected = tab.tabLabel === activeVariant.tabLabel;
                  return (
                    <button
                      key={tab.tabLabel}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => selectPrimaryTab(tab.tabLabel)}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors duration-150 ${
                        isSelected
                          ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs"
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span>{tab.tabLabel}</span>
                      {!hasTwoLevels && tab.tool.version && (
                        <span
                          className={`font-mono text-[10px] tabular-nums ${
                            isSelected
                              ? "opacity-90"
                              : "text-[var(--text-muted)]"
                          }`}
                        >
                          {tab.tool.version}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
            {subOptions.length > 1 && (
              <div
                role="tablist"
                aria-label={t.installerType(activeVariant.tabLabel)}
                className="inline-flex items-center rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] p-0.5"
              >
                {subOptions.map((option) => {
                  const isSelected = option.tool.slug === activeTool.slug;
                  const activeClass =
                    primaryTabs.length <= 1
                      ? "bg-[var(--accent)] text-[var(--accent-fg)] shadow-xs"
                      : "bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-inset ring-[var(--accent-border)]";
                  return (
                    <button
                      key={option.tool.slug}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => selectVariant(option)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors duration-150 ${
                        isSelected
                          ? activeClass
                          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {option.subLabel}
                    </button>
                  );
                })}
              </div>
            )}
            {(!hasMultipleVariants || hasTwoLevels) && activeTool.version && (
              <span className="rounded-md border border-[var(--border)] bg-[var(--bg-recessed)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent)] tabular-nums">
                {activeTool.version}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                activeTool.source_type === "github_release"
                  ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                  : "border-[var(--border)] bg-[var(--bg-recessed)] text-[var(--text-secondary)]"
              }`}
            >
              {activeTool.source_type === "github_release" && (
                <GitBranch className="h-3 w-3 text-[var(--accent)]" />
              )}
              {activeTool.source_type === "r2" && (
                <HardDrive className="h-3 w-3 text-[var(--status-ok)]" />
              )}
              {activeTool.source_type === "external" && (
                <Link2 className="h-3 w-3" />
              )}
              {getSourceLabel(activeTool.source_type, lang)}
            </span>
            <span className="rounded-full border border-[var(--border)] bg-[var(--bg-recessed)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
              {getCategoryLabel(activeTool.category, lang) || activeTool.category}
            </span>
            {activeTool.requires_pin && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                <Lock className="h-3 w-3" />
                {t.internalPin}
              </span>
            )}
          </div>

          {activeTool.description && (
            <p className="max-w-[68ch] text-[13px] leading-relaxed text-[var(--text-secondary)]">
              {getToolDescription(activeTool.slug, activeTool.description, lang)}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-mono text-[var(--text-primary)]">
              <FileCode2 className="h-3.5 w-3.5 text-[var(--accent)]" />
              {safeFilename}
            </span>
            <span>
              {t.sizeLabel}{" "}
              <strong className="font-semibold text-[var(--text-primary)]">
                {formatBytes(activeTool.file_size)}
              </strong>
            </span>
            <span>
              {t.downloadsLabel}{" "}
              <strong className="font-semibold text-[var(--text-primary)]">
                {activeTool.downloads}
              </strong>
            </span>
            {(activeTool.source_type === "github_release" ||
              Boolean(activeTool.synced_at)) && (
              <span className="text-[var(--text-muted)]">
                {t.syncLabel} {formatRelativeTime(activeTool.synced_at, lang)}
              </span>
            )}
            {activeTool.sha256 && (
              <button
                type="button"
                onClick={() =>
                  copyText(
                    activeTool.sha256,
                    "sha",
                    t.shaCopied
                  )
                }
                title={`SHA-256: ${activeTool.sha256}`}
                className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--text-muted)] transition-colors duration-150 hover:text-[var(--text-primary)]"
              >
                <span>SHA256: {activeTool.sha256.slice(0, 10)}…</span>
                {copiedKey === "sha" ? (
                  <Check className="h-3 w-3 text-[var(--status-ok)]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Right Action Column */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 md:flex-col md:items-end">
          <div className="flex items-center gap-2">
            {activeTool.requires_pin ? (
              <button
                type="button"
                onClick={() => onRequestPinDownload?.(activeTool)}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent-fg)] transition-colors duration-150 hover:bg-[var(--accent-hover)]"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>
                  {t.download} ({formatBytes(activeTool.file_size)})
                </span>
              </button>
            ) : (
              <a
                href={`/d/${activeTool.slug}`}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent-fg)] transition-colors duration-150 hover:bg-[var(--accent-hover)]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {t.download} ({formatBytes(activeTool.file_size)})
                </span>
              </a>
            )}

            {activeTool.release_page_url && (
              <a
                href={activeTool.release_page_url}
                target="_blank"
                rel="noopener noreferrer"
                title={t.openRelease}
                aria-label={t.openRelease}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] text-[var(--text-secondary)] transition-colors duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>

          <button
            type="button"
            onClick={() =>
              copyText(shortUrl, "link", t.copyShortLinkToast(shortDisplay))
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 py-1.5 font-mono text-[11px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent-border)]"
            title={t.copyShortLinkTitle(shortUrl)}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-ok)]" />
            <span>{shortDisplay}</span>
            {copiedKey === "link" ? (
              <Check className="h-3 w-3 text-[var(--status-ok)]" />
            ) : (
              <Copy className="h-3 w-3 text-[var(--text-muted)]" />
            )}
          </button>
        </div>
      </div>

      {/* Zone 2: Flush Recessed Terminal Strip */}
      <div className="flex flex-col gap-2.5 border-t border-[var(--border)] bg-[var(--bg-recessed)] px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <Terminal className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <div className="flex shrink-0 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] p-0.5 font-mono text-[10px]">
            <button
              type="button"
              onClick={() => setCmdMode("curl")}
              className={`rounded px-2 py-0.5 font-medium transition-colors duration-150 ${
                cmdMode === "curl"
                  ? "bg-[var(--accent-soft)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              curl.exe
            </button>
            <button
              type="button"
              onClick={() => setCmdMode("irm")}
              className={`rounded px-2 py-0.5 font-medium transition-colors duration-150 ${
                cmdMode === "irm"
                  ? "bg-[var(--accent-soft)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              irm | iex
            </button>
          </div>
          <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-[var(--text-primary)]">
            {activeCmd}
          </code>
        </div>

        <button
          type="button"
          onClick={() =>
            copyText(
              activeCmd,
              "cmd",
              t.copyCmdToast(cmdMode)
            )
          }
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent-border)]"
        >
          {copiedKey === "cmd" ? (
            <>
              <Check className="h-3.5 w-3.5 text-[var(--status-ok)]" />
              <span>{t.copied}</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              <span>{t.copyCmd}</span>
            </>
          )}
        </button>
      </div>
    </article>
  );
}
