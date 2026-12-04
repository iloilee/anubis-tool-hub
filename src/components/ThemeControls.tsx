import { Moon, Sun } from "lucide-react";
import { UI_COPY, type Lang } from "../lib/i18n";
import type { ColorMode } from "../lib/themes";

interface ThemeControlsProps {
  mode: ColorMode;
  onToggleMode: () => void;
  lang: Lang;
  onToggleLang: () => void;
}

export function ThemeControls({
  mode,
  onToggleMode,
  lang,
  onToggleLang,
}: ThemeControlsProps) {
  const isDark = mode === "dark";
  const t = UI_COPY[lang].theme;

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={onToggleLang}
        aria-label={t.langAria}
        title={t.langTitle}
        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold transition-colors duration-150 hover:border-[var(--accent-border)]"
      >
        <span
          className={
            lang === "vi"
              ? "font-bold text-[var(--accent)]"
              : "text-[var(--text-secondary)]"
          }
        >
          VI
        </span>
        <span className="text-[var(--text-muted)]">/</span>
        <span
          className={
            lang === "en"
              ? "font-bold text-[var(--accent)]"
              : "text-[var(--text-secondary)]"
          }
        >
          EN
        </span>
      </button>

      <button
        type="button"
        onClick={onToggleMode}
        aria-label={t.toggleAria}
        title={isDark ? t.toLightTitle : t.toDarkTitle}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent-border)]"
      >
        {isDark ? (
          <>
            <Sun className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span className="hidden sm:inline">{t.light}</span>
          </>
        ) : (
          <>
            <Moon className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span className="hidden sm:inline">{t.dark}</span>
          </>
        )}
      </button>
    </div>
  );
}
