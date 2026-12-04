import { useEffect, useState } from "react";
import type { Lang } from "./lib/i18n";
import {
  applyDocumentLang,
  applyTheme,
  getInitialLang,
  getInitialMode,
  saveLang,
  saveMode,
  type ColorMode,
} from "./lib/themes";
import { AdminPage } from "./pages/AdminPage";
import { HomePage } from "./pages/HomePage";

function getRoute(): "home" | "admin" {
  if (typeof window === "undefined") return "home";
  return window.location.pathname.startsWith("/admin") ? "admin" : "home";
}

export function App() {
  const [route, setRoute] = useState<"home" | "admin">(getRoute);
  const [mode, setMode] = useState<ColorMode>(() => getInitialMode());
  const [lang, setLang] = useState<Lang>(() => getInitialLang());

  useEffect(() => {
    applyTheme(mode);
    saveMode(mode);
  }, [mode]);

  useEffect(() => {
    applyDocumentLang(lang);
    saveLang(lang);
  }, [lang]);

  useEffect(() => {
    const onPopState = () => setRoute(getRoute());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  function navigate(target: "home" | "admin") {
    const path = target === "admin" ? "/admin" : "/";
    if (window.location.pathname !== path) {
      window.history.pushState(null, "", path);
    }
    setRoute(target);
  }

  function handleToggleMode() {
    setMode((prev) => (prev === "dark" ? "light" : "dark"));
  }

  function handleToggleLang() {
    setLang((prev) => (prev === "vi" ? "en" : "vi"));
  }

  if (route === "admin") {
    return (
      <AdminPage
        mode={mode}
        onToggleMode={handleToggleMode}
        lang={lang}
        onToggleLang={handleToggleLang}
        onGoHome={() => navigate("home")}
      />
    );
  }

  return (
    <HomePage
      mode={mode}
      onToggleMode={handleToggleMode}
      lang={lang}
      onToggleLang={handleToggleLang}
      onGoAdmin={() => navigate("admin")}
    />
  );
}

export default App;
