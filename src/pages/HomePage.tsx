import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Lock, Search, Shield, Terminal, X } from "lucide-react";
import { ThemeControls } from "../components/ThemeControls";
import { ToolCard } from "../components/ToolCard";
import { UI_COPY, getCategoryLabel, type Lang } from "../lib/i18n";
import { groupToolsForDisplay } from "../lib/toolGroups";
import type { ColorMode } from "../lib/themes";
import {
  CATEGORY_LABELS,
  type PublicTool,
  type ToolCategory,
} from "../types";

interface HomePageProps {
  mode: ColorMode;
  onToggleMode: () => void;
  lang: Lang;
  onToggleLang: () => void;
  onGoAdmin: () => void;
}

export function HomePage({
  mode,
  onToggleMode,
  lang,
  onToggleLang,
  onGoAdmin,
}: HomePageProps) {
  const t = UI_COPY[lang].home;
  const [tools, setTools] = useState<PublicTool[]>([]);
  const [domain, setDomain] = useState<string>("tool.anubis.id.vn");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"all" | ToolCategory>("all");
  const [toast, setToast] = useState<string | null>(null);
  const [pinTool, setPinTool] = useState<PublicTool | null>(null);
  const [pinValue, setPinValue] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  async function fetchToolsList(isActive = () => true) {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/tools");
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        domain?: string;
        tools?: PublicTool[];
      };
      if (!isActive()) return;
      if (data.domain) setDomain(data.domain);
      const loadedTools = data.tools || [];
      setTools(loadedTools);

      const params = new URLSearchParams(window.location.search);
      const unlockSlug = params.get("unlock")?.trim().toLowerCase();
      if (unlockSlug) {
        const matched = loadedTools.find(
          (item) => item.slug === unlockSlug && item.requires_pin
        );
        if (matched) {
          setPinTool(matched);
          setPinValue("");
          setPinError(null);
        }
        window.history.replaceState({}, "", "/");
      }
    } catch {
      if (isActive()) {
        setLoadError(t.loadError);
        setToast(t.loadError);
      }
    } finally {
      if (isActive()) setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    void fetchToolsList(() => active);
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (
        e.key === "/" &&
        document.activeElement?.tagName !== "INPUT" &&
        document.activeElement?.tagName !== "TEXTAREA"
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (
        e.key === "Escape" &&
        document.activeElement === searchRef.current
      ) {
        setQuery("");
        searchRef.current?.blur();
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  function notify(msg: string) {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2400);
  }

  function openPinModal(tool: PublicTool) {
    setPinTool(tool);
    setPinValue("");
    setPinError(null);
  }

  function closePinModal() {
    if (pinSubmitting) return;
    setPinTool(null);
    setPinValue("");
    setPinError(null);
  }

  async function handlePinSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!pinTool) return;
    if (!/^\d{6}$/.test(pinValue)) {
      setPinError(t.pinInvalidFormat);
      return;
    }

    setPinSubmitting(true);
    setPinError(null);
    try {
      const res = await fetch(`/api/tools/${pinTool.slug}/verify-pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: pinValue }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.token) {
        setPinError(data.error || t.pinWrongDefault);
        return;
      }

      const targetSlug = pinTool.slug;
      const targetName = pinTool.name;

      setPinTool(null);
      setPinValue("");
      setPinError(null);
      notify(t.downloadingToast(targetName));

      window.location.assign(
        `/d/${targetSlug}?t=${encodeURIComponent(data.token)}`
      );
    } catch {
      setPinError(t.pinNetworkError);
    } finally {
      setPinSubmitting(false);
    }
  }

  const origin =
    typeof window !== "undefined" ? window.location.origin : `https://${domain}`;
  const displayHost =
    typeof window !== "undefined" &&
    !window.location.hostname.includes("127.0.0.1") &&
    !window.location.hostname.includes("localhost")
      ? window.location.host
      : domain;

  const filteredTools = tools.filter((t) => {
    if (category !== "all" && t.category !== category) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${t.name} ${t.slug} ${t.description} ${t.filename}`
      .toLowerCase()
      .includes(q);
  });

  const totalDownloads = tools.reduce((sum, t) => sum + (t.downloads || 0), 0);

  const allDisplayEntries = groupToolsForDisplay(tools);
  const categoryCounts: Record<"all" | ToolCategory, number> = {
    all: allDisplayEntries.length,
    network: groupToolsForDisplay(tools.filter((t) => t.category === "network")).length,
    remote: groupToolsForDisplay(tools.filter((t) => t.category === "remote")).length,
    cybercafe: groupToolsForDisplay(tools.filter((t) => t.category === "cybercafe")).length,
    hardware: groupToolsForDisplay(tools.filter((t) => t.category === "hardware")).length,
    windows: groupToolsForDisplay(tools.filter((t) => t.category === "windows")).length,
    browsers: groupToolsForDisplay(tools.filter((t) => t.category === "browsers")).length,
    scripts: groupToolsForDisplay(tools.filter((t) => t.category === "scripts")).length,
  };

  const displayEntries = groupToolsForDisplay(filteredTools);

  return (
    <div className="min-h-screen flex flex-col">
      {/* Slim Sticky Topbar */}
      <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg-topbar)]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setQuery("");
              setCategory("all");
            }}
            className="flex min-w-0 items-center gap-2 font-mono text-sm font-bold tracking-tight text-[var(--text-primary)]"
          >
            <Terminal className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span className="truncate">Anubis Tools</span>
          </a>

          <label
            htmlFor="tool-search"
            className="flex h-9 w-full max-w-sm items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 transition-colors duration-150 focus-within:border-[var(--accent)]"
          >
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              id="tool-search"
              name="q"
              ref={searchRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label={t.clearSearchAria}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <kbd className="rounded border border-[var(--border)] px-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                /
              </kbd>
            )}
          </label>

          <div className="flex shrink-0 items-center gap-2">
            <ThemeControls
              mode={mode}
              onToggleMode={onToggleMode}
              lang={lang}
              onToggleLang={onToggleLang}
            />

            <button
              type="button"
              onClick={onGoAdmin}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent-border)]"
            >
              <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>{t.adminBtn}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workbench */}
      <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-4 py-8 sm:px-6">
        {/* Clean Utility Header */}
        <section className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-[28px]">
              {t.heroTitle}
            </h1>
            <p className="mt-1.5 max-w-[65ch] text-sm text-[var(--text-secondary)]">
              {t.heroPrefix}{" "}
              <code className="rounded border border-[var(--border)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-xs text-[var(--accent)]">
                {displayHost}/&lt;slug&gt;
              </code>{" "}
              {t.heroSuffix}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-[var(--text-secondary)] tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--status-ok)]" />
              {t.edgeOnline}
            </span>
            <span className="text-[var(--border-strong)]">·</span>
            <span>
              {allDisplayEntries.length} {t.toolsSuffix}
            </span>
            <span className="text-[var(--border-strong)]">·</span>
            <span>
              {totalDownloads} {t.downloadsSuffix}
            </span>
          </div>
        </section>

        {/* Underline Category Filter Tabs */}
        <div className="border-b border-[var(--border)]">
          <nav
            aria-label={t.categoryNavAria}
            className="-mb-px flex items-center gap-1 overflow-x-auto"
          >
            {(Object.keys(CATEGORY_LABELS) as Array<"all" | ToolCategory>).map(
              (cat) => {
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-semibold transition-colors duration-150 ${
                      active
                        ? "border-[var(--accent)] text-[var(--text-primary)]"
                        : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{getCategoryLabel(cat, lang)}</span>
                    <span className="ml-1 font-mono text-[11px] tabular-nums opacity-75">
                      ({categoryCounts[cat]})
                    </span>
                  </button>
                );
              }
            )}
          </nav>
        </div>

        {/* Tool Registry List */}
        <section aria-label={t.toolsSectionAria}>
          {loading ? (
            <div className="space-y-3">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="h-36 animate-pulse rounded-xl border border-[var(--border)] bg-[var(--bg-surface)]"
                />
              ))}
            </div>
          ) : loadError && tools.length === 0 ? (
            <div className="rounded-xl border border-red-500/30 bg-[var(--bg-surface)] px-6 py-12 text-center">
              <p className="text-sm font-semibold text-red-400">
                {loadError}
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                {t.loadErrorHint}
              </p>
              <button
                type="button"
                onClick={() => void fetchToolsList()}
                className="mt-4 rounded-lg bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                {t.retry}
              </button>
            </div>
          ) : filteredTools.length === 0 ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] px-6 py-12 text-center">
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {t.emptyTitle}
              </p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                {t.emptyHint}
              </p>
              {(query || category !== "all") && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setCategory("all");
                  }}
                  className="mt-4 rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                >
                  {t.resetFilter}
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3.5">
              {displayEntries.map((entry) => (
                <ToolCard
                  key={entry.key}
                  tool={entry.variants[0].tool}
                  variants={entry.variants}
                  groupTitle={entry.groupTitle}
                  origin={origin}
                  displayHost={displayHost}
                  lang={lang}
                  onNotify={notify}
                  onRequestPinDownload={openPinModal}
                />
              ))}
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-[var(--border)] py-5 text-center font-mono text-[11px] text-[var(--text-muted)]">
        © 2026{" "}
        <strong className="font-bold text-[var(--text-primary)]">
          Anubis Tools
        </strong>{" "}
        - Developed by{" "}
        <strong className="font-bold text-[var(--text-primary)]">
          iloilee
        </strong>
      </footer>

      {pinTool && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={closePinModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pin-dialog-title"
            className="w-full max-w-sm rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Lock className="h-4 w-4" />
                </span>
                <div>
                  <h2
                    id="pin-dialog-title"
                    className="text-sm font-bold text-[var(--text-primary)]"
                  >
                    {t.pinTitle}
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    {pinTool.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closePinModal}
                aria-label={t.closeAria}
                className="rounded-md p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handlePinSubmit} className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="tool-pin-input"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  {t.pinLabel}
                </label>
                <input
                  id="tool-pin-input"
                  type="password"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  maxLength={6}
                  value={pinValue}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                    setPinValue(digits);
                    if (pinError) setPinError(null);
                  }}
                  placeholder="••••••"
                  className="mt-1.5 w-full rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3 py-2 text-center font-mono text-lg tracking-[0.5em] text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
                />
              </div>

              {pinError && (
                <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
                  {pinError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closePinModal}
                  disabled={pinSubmitting}
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3.5 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={pinSubmitting || pinValue.length !== 6}
                  className="rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent-fg)] transition-colors duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {pinSubmitting ? t.pinVerifying : t.pinSubmit}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl border border-[var(--accent-border)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)] shadow-xl"
        >
          <CheckCircle2 className="h-4 w-4 text-[var(--status-ok)]" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
