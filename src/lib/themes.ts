import type { Lang } from "./i18n";

export type ColorMode = "dark" | "light";

export const LANG_STORAGE_KEY = "toolhub_lang";

export function getInitialLang(): Lang {
  if (typeof window === "undefined") return "vi";
  try {
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    return saved === "en" ? "en" : "vi";
  } catch {
    return "vi";
  }
}

export function saveLang(lang: Lang): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage errors
  }
}

export function applyDocumentLang(lang: Lang): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = lang;
  document.title =
    lang === "en"
      ? "Anubis Tools | Fast Software & IT Toolkit Hub"
      : "Anubis Tools | Kho Tải Nhanh Phần Mềm & Công Cụ IT";
}

export interface ThemeTokens {
  canvas: string;
  topbar: string;
  surface: string;
  surfaceHover: string;
  recessed: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentHover: string;
  accentFg: string;
  accentSoft: string;
  accentBorder: string;
  accentSecondary: string;
  statusOk: string;
  statusDanger: string;
  shadowCard: string;
}

export const DEFAULT_COLOR_MODE: ColorMode = "dark";
export const MODE_STORAGE_KEY = "toolhub_cobalt_mode";

export const COBALT_OPS_THEMES: Record<ColorMode, ThemeTokens> = {
  dark: {
    canvas: "#090C12",
    topbar: "#0D111A",
    surface: "#111622",
    surfaceHover: "#171E2E",
    recessed: "#0D111A",
    border: "#222B3E",
    borderStrong: "#33415C",
    textPrimary: "#F1F5F9",
    textSecondary: "#94A3B8",
    textMuted: "#64748B",
    accent: "#3B82F6",
    accentHover: "#2563EB",
    accentFg: "#FFFFFF",
    accentSoft: "rgba(59, 130, 246, 0.15)",
    accentBorder: "rgba(59, 130, 246, 0.4)",
    accentSecondary: "#38BDF8",
    statusOk: "#22C55E",
    statusDanger: "#EF4444",
    shadowCard: "0 1px 2px rgba(0, 0, 0, 0.4)",
  },
  light: {
    canvas: "#F1F5FB",
    topbar: "#FFFFFF",
    surface: "#FFFFFF",
    surfaceHover: "#F5F8FD",
    recessed: "#E6EEF8",
    border: "#CBD8EB",
    borderStrong: "#A8BCD8",
    textPrimary: "#0F172A",
    textSecondary: "#475569",
    textMuted: "#64748B",
    accent: "#1D4ED8",
    accentHover: "#1E40AF",
    accentFg: "#FFFFFF",
    accentSoft: "rgba(29, 78, 216, 0.1)",
    accentBorder: "rgba(29, 78, 216, 0.3)",
    accentSecondary: "#0284C7",
    statusOk: "#15803D",
    statusDanger: "#DC2626",
    shadowCard: "0 1px 2px rgba(15, 23, 42, 0.05)",
  },
};

export function getInitialMode(): ColorMode {
  if (typeof window === "undefined") return DEFAULT_COLOR_MODE;
  try {
    const saved = window.localStorage.getItem(MODE_STORAGE_KEY);
    if (saved === "dark" || saved === "light") return saved;
    return DEFAULT_COLOR_MODE;
  } catch {
    return DEFAULT_COLOR_MODE;
  }
}

export function saveMode(mode: ColorMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors
  }
}

export function applyTheme(mode: ColorMode): void {
  const t = COBALT_OPS_THEMES[mode];
  if (typeof document === "undefined") return;

  const root = document.documentElement;
  root.setAttribute("data-mode", mode);
  root.style.colorScheme = mode;
  root.style.setProperty("--bg-canvas", t.canvas);
  root.style.setProperty("--bg-topbar", t.topbar);
  root.style.setProperty("--bg-surface", t.surface);
  root.style.setProperty("--bg-surface-hover", t.surfaceHover);
  root.style.setProperty("--bg-recessed", t.recessed);
  root.style.setProperty("--border", t.border);
  root.style.setProperty("--border-strong", t.borderStrong);
  root.style.setProperty("--text-primary", t.textPrimary);
  root.style.setProperty("--text-secondary", t.textSecondary);
  root.style.setProperty("--text-muted", t.textMuted);
  root.style.setProperty("--accent", t.accent);
  root.style.setProperty("--accent-hover", t.accentHover);
  root.style.setProperty("--accent-fg", t.accentFg);
  root.style.setProperty("--accent-soft", t.accentSoft);
  root.style.setProperty("--accent-border", t.accentBorder);
  root.style.setProperty("--accent-secondary", t.accentSecondary);
  root.style.setProperty("--status-ok", t.statusOk);
  root.style.setProperty("--status-danger", t.statusDanger);
  root.style.setProperty("--shadow-card", t.shadowCard);
}
