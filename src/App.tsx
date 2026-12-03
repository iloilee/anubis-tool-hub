import { useEffect, useState } from "react";
import {
  applyTheme,
  getInitialMode,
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

  useEffect(() => {
    applyTheme(mode);
    saveMode(mode);
  }, [mode]);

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

  if (route === "admin") {
    return (
      <AdminPage
        mode={mode}
        onToggleMode={handleToggleMode}
        onGoHome={() => navigate("home")}
      />
    );
  }

  return (
    <HomePage
      mode={mode}
      onToggleMode={handleToggleMode}
      onGoAdmin={() => navigate("admin")}
    />
  );
}

export default App;
