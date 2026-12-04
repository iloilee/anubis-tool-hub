import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  Lock,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
} from "lucide-react";
import { AdminModal } from "../components/AdminModal";
import { ThemeControls } from "../components/ThemeControls";
import { UI_COPY, getSourceLabel, type Lang } from "../lib/i18n";
import type { ColorMode } from "../lib/themes";
import {
  formatBytes,
  formatRelativeTime,
  type AdminTool,
} from "../types";

interface AdminPageProps {
  mode: ColorMode;
  onToggleMode: () => void;
  lang: Lang;
  onToggleLang: () => void;
  onGoHome: () => void;
}

function canManualSync(tool: AdminTool): boolean {
  if (tool.source_type === "github_release") return true;
  if (tool.source_type !== "external" || !tool.external_url) return false;
  return (
    tool.external_url.includes("download.mikrotik.com/routeros/winbox/") ||
    tool.external_url.includes("download.anydesk.com/") ||
    tool.external_url.includes("ultraviewer.net/") ||
    tool.external_url.includes("dl.google.com/") ||
    tool.external_url.includes("files.coccoc.com/browser/") ||
    tool.external_url.includes("vault.bitwarden.com/download/") ||
    tool.external_url.includes("www.rarlab.com/rar/") ||
    tool.external_url.includes("zalo.me/download/") ||
    tool.external_url.includes("download.mozilla.org/") ||
    tool.external_url.includes("www.unikey.org/assets/release/") ||
    tool.external_url.includes("download.cpuid.com/cpu-z/") ||
    tool.external_url.includes("sourceforge.net/projects/crystaldisk") ||
    tool.external_url.includes("pkgs.tailscale.com/stable/") ||
    tool.external_url.includes("download.virtualbox.org/virtualbox/") ||
    tool.external_url.includes("www.techpowerup.com/download/") ||
    tool.external_url.includes("edge.microsoft.com/") ||
    tool.external_url.includes("delivery.mp.microsoft.com/") ||
    tool.external_url.includes("c2rsetup.officeapps.live.com/") ||
    tool.external_url.includes("code.visualstudio.com/sha/download") ||
    tool.external_url.includes("discord.com/api/downloads/") ||
    tool.external_url.includes("sourceforge.net/projects/") ||
    tool.external_url.includes("download.cpuid.com/hwmonitor/") ||
    tool.external_url.includes("www.alcpu.com/CoreTemp/") ||
    tool.external_url.includes("diskanalyzer.com/files/") ||
    tool.external_url.includes("internetdownloadmanager.com/") ||
    tool.external_url.includes("www.ocbase.com/download/") ||
    tool.external_url.includes("steamstatic.com/client/installer/") ||
    tool.external_url.includes("www.sac.sk/download/utildiag/") ||
    tool.external_url.includes("storage.googleapis.com/antigravity-public/") ||
    tool.external_url.includes("cdn01.foxitsoftware.com/") ||
    tool.external_url.includes("ftp.nluug.nl/pub/games/PC/guru3d/afterburner/") ||
    tool.external_url.includes("download.advanced-ip-scanner.com/download/files/")
  );
}

export function AdminPage({
  mode,
  onToggleMode,
  lang,
  onToggleLang,
  onGoHome,
}: AdminPageProps) {
  const t = UI_COPY[lang].admin;
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const [tools, setTools] = useState<AdminTool[]>([]);
  const [loadingTools, setLoadingTools] = useState(false);
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminTool | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  function notify(msg: string) {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2500);
  }

  async function loadTools() {
    setLoadingTools(true);
    try {
      const res = await fetch("/api/admin/tools");
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      const data = (await res.json()) as { tools?: AdminTool[] };
      setTools(data.tools || []);
    } finally {
      setLoadingTools(false);
    }
  }

  useEffect(() => {
    fetch("/api/auth/me")
      .then((res) => res.json())
      .then((data: { authenticated?: boolean }) => {
        const ok = Boolean(data.authenticated);
        setAuthenticated(ok);
        if (ok) void loadTools();
      })
      .finally(() => setAuthChecked(true));
  }, []);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setLoggingIn(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json()) as {
        authenticated?: boolean;
        error?: string;
      };
      if (!res.ok || !data.authenticated) {
        setLoginError(data.error || t.loginFailed);
        return;
      }
      setPassword("");
      setAuthenticated(true);
      await loadTools();
    } catch {
      setLoginError(t.serverError);
    } finally {
      setLoggingIn(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setAuthenticated(false);
    setTools([]);
  }

  async function handleSync(tool: AdminTool) {
    setSyncingId(tool.id);
    try {
      const res = await fetch(`/api/admin/tools/${tool.id}/sync`, {
        method: "POST",
      });
      const data = (await res.json()) as { tool?: AdminTool; error?: string };
      if (res.ok && data.tool) {
        setTools((prev) =>
          prev.map((t) => (t.id === tool.id ? data.tool! : t))
        );
        notify(t.syncedToast(tool.name, data.tool.version));
      } else {
        notify(data.error || t.syncFailed);
      }
    } finally {
      setSyncingId(null);
    }
  }

  async function handleDelete(tool: AdminTool) {
    if (!window.confirm(t.confirmDelete(tool.name, tool.slug))) return;
    const res = await fetch(`/api/admin/tools/${tool.id}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setTools((prev) => prev.filter((tItem) => tItem.id !== tool.id));
      notify(t.deletedToast(tool.name));
    }
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center text-xs text-[var(--text-secondary)]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[var(--accent)]" />
        {t.checkingSession}
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-4">
        <ThemeControls
          mode={mode}
          onToggleMode={onToggleMode}
          lang={lang}
          onToggleLang={onToggleLang}
        />

        <div
          className="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] p-6"
          style={{ boxShadow: "var(--shadow-card)" }}
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)]">
              <Shield className="h-4 w-4 text-[var(--accent)]" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-[var(--text-primary)]">
                Admin Console
              </h1>
              <p className="text-xs text-[var(--text-secondary)]">
                {t.subtitle}
              </p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            {loginError && (
              <div className="rounded-lg border border-[var(--status-danger)]/40 bg-[var(--status-danger)]/10 px-3 py-2 text-xs text-[var(--status-danger)]">
                {loginError}
              </div>
            )}
            <div>
              <label
                htmlFor="admin-password"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]"
              >
                <Lock className="h-3.5 w-3.5 text-[var(--accent)]" />
                {t.passwordLabel}
              </label>
              <input
                id="admin-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                autoFocus
                placeholder={t.passwordPlaceholder}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg-recessed)] px-3.5 py-2.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <button
              type="submit"
              disabled={loggingIn}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] py-2.5 text-xs font-bold text-[var(--accent-fg)] transition-colors duration-150 hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {loggingIn && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{t.loginBtn}</span>
            </button>
          </form>

          <button
            type="button"
            onClick={onGoHome}
            className="mt-4 flex w-full items-center justify-center gap-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t.backToHome}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--bg-topbar)]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-2 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <Shield className="h-4 w-4 text-[var(--accent)]" />
            <span className="text-sm font-bold tracking-tight text-[var(--text-primary)]">
              Admin Console
            </span>
          </div>
          <div className="flex items-center gap-2">
            <ThemeControls
              mode={mode}
              onToggleMode={onToggleMode}
              lang={lang}
              onToggleLang={onToggleLang}
            />

            <button
              type="button"
              onClick={onGoHome}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t.homeBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 py-1.5 text-xs font-bold text-[var(--accent-fg)] transition-colors duration-150 hover:bg-[var(--accent-hover)]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{t.addToolBtn}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              title={t.logoutTitle}
              aria-label={t.logoutTitle}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--status-danger)]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6">
        <div
          className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg-surface)]"
          style={{ boxShadow: "var(--shadow-card)" }}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-[var(--border)] bg-[var(--bg-recessed)] text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                <tr>
                  <th className="px-4 py-3">{t.colSlug}</th>
                  <th className="px-4 py-3">{t.colTool}</th>
                  <th className="px-4 py-3">{t.colSource}</th>
                  <th className="px-4 py-3">{t.colVersion}</th>
                  <th className="px-4 py-3">{t.colSize}</th>
                  <th className="px-4 py-3">{t.colDownloads}</th>
                  <th className="px-4 py-3">{t.colStatus}</th>
                  <th className="px-4 py-3 text-right">{t.colActions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {loadingTools ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-10 text-center text-[var(--text-secondary)]"
                    >
                      {t.loading}
                    </td>
                  </tr>
                ) : tools.length === 0 ? (
                  <tr>
                    <td
                      colSpan={8}
                      className="px-4 py-10 text-center text-[var(--text-secondary)]"
                    >
                      {t.empty}
                    </td>
                  </tr>
                ) : (
                  tools.map((tool) => (
                    <tr
                      key={tool.id}
                      className="transition-colors duration-150 hover:bg-[var(--bg-surface-hover)]"
                    >
                      <td className="px-4 py-3 font-mono font-semibold text-[var(--accent)]">
                        <a
                          href={`/d/${tool.slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="hover:underline"
                        >
                          /{tool.slug}
                        </a>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[var(--text-primary)]">
                          {tool.name}
                        </div>
                        <div className="font-mono text-[11px] text-[var(--text-muted)]">
                          {tool.filename || "—"}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[var(--text-secondary)]">
                        <div>{getSourceLabel(tool.source_type, lang)}</div>
                        {(tool.source_type === "github_release" ||
                          Boolean(tool.synced_at)) && (
                          <div className="font-mono text-[10px] text-[var(--text-muted)]">
                            {formatRelativeTime(tool.synced_at, lang)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[var(--text-primary)]">
                        {tool.version || "—"}
                      </td>
                      <td className="px-4 py-3 font-mono text-[var(--text-secondary)]">
                        {formatBytes(tool.file_size)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[var(--text-primary)]">
                        {tool.downloads}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              tool.is_active
                                ? "bg-[var(--status-ok)]/15 text-[var(--status-ok)]"
                                : "bg-[var(--bg-recessed)] text-[var(--text-muted)]"
                            }`}
                          >
                            {tool.is_active ? t.statusPublic : t.statusHidden}
                          </span>
                          {tool.is_internal === 1 && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                              <Lock className="h-2.5 w-2.5" />
                              {t.statusInternal}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1.5">
                          {canManualSync(tool) && (
                            <button
                              type="button"
                              onClick={() => handleSync(tool)}
                              disabled={syncingId === tool.id}
                              title={t.syncNowTitle}
                              className="rounded-md border border-[var(--border)] bg-[var(--bg-recessed)] p-1.5 text-[var(--accent)] hover:border-[var(--accent-border)]"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${
                                  syncingId === tool.id ? "animate-spin" : ""
                                }`}
                              />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditing(tool);
                              setModalOpen(true);
                            }}
                            title={t.editTitle}
                            className="rounded-md border border-[var(--border)] bg-[var(--bg-recessed)] p-1.5 text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(tool)}
                            title={t.deleteTitle}
                            className="rounded-md border border-[var(--border)] bg-[var(--bg-recessed)] p-1.5 text-[var(--status-danger)] hover:border-[var(--status-danger)]/50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      <AdminModal
        open={modalOpen}
        editing={editing}
        onClose={() => setModalOpen(false)}
        onSaved={(saved, isEdit) => {
          setTools((prev) =>
            isEdit
              ? prev.map((t) => (t.id === saved.id ? saved : t))
              : [saved, ...prev]
          );
          notify(
            isEdit ? t.updatedToast(saved.name) : t.addedToast(saved.name)
          );
        }}
      />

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
