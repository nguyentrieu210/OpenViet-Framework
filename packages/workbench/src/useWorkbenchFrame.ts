import { useCallback, useEffect, useMemo, useState } from "react";
import { useAppearance } from "./components/Appearance";
import { readPreferences, savePreferences, type WorkbenchMode, type WorkbenchTheme } from "./preferences";

interface Options {
  preferenceScope: string;
  navKey?: string;
  active?: boolean;
  isManaged?: boolean;
  lightDefault?: boolean;
  entryMode?: WorkbenchMode;
}

export function useWorkbenchFrame({
  preferenceScope, navKey, active = true, isManaged = false, lightDefault = true, entryMode,
}: Options) {
  const appearance = useAppearance();
  const [sidebarQuery, setSidebarQuery] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [businessNav, setBusinessNav] = useState<Record<string, { sidebarWidth: number; sidebarCollapsed: boolean }>>({});
  const [shellPreferences, setPreferences] = useState(() => ({
    ...readPreferences(preferenceScope, lightDefault, isManaged),
    ...(appearance?.theme ? { theme: appearance.theme } : {}),
    ...(entryMode ? { mode: entryMode } : {}),
  }));
  useEffect(() => {
    const theme = appearance?.theme;
    if (theme) setPreferences(prev => prev.theme === theme ? prev : { ...prev, theme });
  }, [appearance?.theme]);
  const preferences = useMemo(() => {
    if (!navKey) return shellPreferences;
    const overrides = businessNav[navKey] ?? readPreferences(preferenceScope + ':' + navKey, isManaged, navKey === ':storefront');
    return { ...shellPreferences, sidebarWidth: overrides.sidebarWidth, sidebarCollapsed: overrides.sidebarCollapsed };
  }, [navKey, businessNav, shellPreferences, preferenceScope, isManaged]);
  const setMode = useCallback(
    (next: WorkbenchMode) =>
      setPreferences((prev) => ({ ...prev, mode: next })),
    [],
  );
  const setTheme = useCallback(
    (theme: WorkbenchTheme) => {
      appearance?.choose(theme);
      setPreferences((prev) => ({ ...prev, theme }));
    },
    [appearance],
  );
  const changeNav = (sidebarWidth: number, sidebarCollapsed: boolean) => {
    if (!navKey) setPreferences(prev => ({ ...prev, sidebarWidth, sidebarCollapsed }));
    else {
      setBusinessNav(prev => ({ ...prev, [navKey]: { sidebarWidth, sidebarCollapsed } }));
      savePreferences(preferenceScope + ':' + navKey, { ...preferences, sidebarWidth, sidebarCollapsed }, isManaged);
    }
  };
  const toggleSidebar = () => changeNav(preferences.sidebarWidth, !preferences.sidebarCollapsed);
  const setSidebarWidth = (width: number) => changeNav(width, preferences.sidebarCollapsed);
  const closeMobile = useCallback(() => setMobileNavOpen(false), []);

  useEffect(() => {
    if (entryMode) setMode(entryMode);
    if (entryMode === "studio") setPreferences(prev => ({ ...prev, sidebarCollapsed: false }));
  }, [entryMode, setMode]);

  useEffect(() => {
    savePreferences(preferenceScope, shellPreferences, isManaged);
  }, [preferenceScope, shellPreferences, isManaged]);

  useEffect(() => {
    if (!active) return;
    const body = document.body;
    const previous = body.getAttribute("arco-theme");
    body.setAttribute(
      "arco-theme",
      preferences.theme === "dark" ? "dark" : "light",
    );
    return () => {
      if (previous === null) body.removeAttribute("arco-theme");
      else body.setAttribute("arco-theme", previous);
    };
  }, [preferences.theme, active]);

  // A retained, hidden Workbench must not intercept the public/account page keyboard.
  useEffect(() => {
    if (!active) {
      setPaletteOpen(false);
      setSessionOpen(false);
      setMobileNavOpen(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if ((paletteOpen || !document.querySelector("dialog[open]")) && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, paletteOpen]);

  return {
    preferences, setMode, setTheme, toggleSidebar, setSidebarWidth,
    mobileNavOpen, setMobileNavOpen, closeMobile, sidebarQuery, setSidebarQuery,
    paletteOpen, setPaletteOpen, sessionOpen, setSessionOpen,
  };
}
