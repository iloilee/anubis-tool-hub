import { Moon, Sun } from "lucide-react";
import type { ColorMode } from "../lib/themes";

interface ThemeControlsProps {
  mode: ColorMode;
  onToggleMode: () => void;
}

export function ThemeControls({ mode, onToggleMode }: ThemeControlsProps) {
  const isDark = mode === "dark";

  return (
    <button
      type="button"
      onClick={onToggleMode}
      aria-label="Chuyển chế độ Sáng / Tối"
      title={isDark ? "Chuyển sang chế độ Sáng" : "Chuyển sang chế độ Tối"}
      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--accent-border)]"
    >
      {isDark ? (
        <>
          <Sun className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span className="hidden sm:inline">Sáng</span>
        </>
      ) : (
        <>
          <Moon className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span className="hidden sm:inline">Tối</span>
        </>
      )}
    </button>
  );
}
