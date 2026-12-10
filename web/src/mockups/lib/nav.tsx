// Tiny hash router for the mockups: #/<screen>?edition=…&theme=…&frame=1
import { useTheme } from "next-themes";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Edition } from "../data";

export type Params = Record<string, string>;

interface Nav {
  screen: string;
  params: Params;
  edition: Edition;
  /** True inside the mobile-width preview iframe. */
  framed: boolean;
  go: (screen: string, params?: Params) => void;
  href: (screen: string, params?: Params) => string;
  setEdition: (e: Edition) => void;
  toggleTheme: () => void;
}

const NavContext = createContext<Nav | null>(null);

function parse(): { screen: string; params: Params } {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  return { screen: path || "index", params: Object.fromEntries(new URLSearchParams(query)) };
}

function build(screen: string, params: Params = {}) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "")).toString();
  return `#/${screen}${q ? `?${q}` : ""}`;
}

const EDITION_KEY = "corev-mockups-edition";

function readEdition(): Edition {
  try {
    return localStorage.getItem(EDITION_KEY) === "enterprise" ? "enterprise" : "personal";
  } catch {
    return "personal";
  }
}

export function NavProvider({ children }: { children: ReactNode }) {
  const [loc, setLoc] = useState(parse);
  const [storedEdition, setStoredEdition] = useState<Edition>(readEdition);
  const { resolvedTheme, setTheme } = useTheme();

  useEffect(() => {
    const on = () => {
      setLoc(parse());
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  const urlEdition = loc.params.edition as Edition | undefined;
  const edition: Edition = urlEdition === "enterprise" || urlEdition === "personal" ? urlEdition : storedEdition;

  const go = useCallback((screen: string, params: Params = {}) => {
    // Keep the mockup-only params (theme, frame, edition) while moving around.
    const keep: Params = {};
    for (const k of ["theme", "frame", "edition", "accent"]) if (loc.params[k] && !(k in params)) keep[k] = loc.params[k];
    location.hash = build(screen, { ...keep, ...params });
  }, [loc.params]);

  const href = useCallback((screen: string, params: Params = {}) => {
    const keep: Params = {};
    for (const k of ["theme", "frame", "edition", "accent"]) if (loc.params[k] && !(k in params)) keep[k] = loc.params[k];
    return build(screen, { ...keep, ...params });
  }, [loc.params]);

  const setEdition = useCallback((e: Edition) => {
    try {
      localStorage.setItem(EDITION_KEY, e);
    } catch {
      /* private mode */
    }
    setStoredEdition(e);
    if (loc.params.edition) location.hash = build(loc.screen, { ...loc.params, edition: e });
  }, [loc]);

  const toggleTheme = useCallback(() => {
    const next = resolvedTheme === "dark" ? "light" : "dark";
    if (loc.params.theme) location.hash = build(loc.screen, { ...loc.params, theme: next });
    else setTheme(next);
  }, [loc, resolvedTheme, setTheme]);

  const value = useMemo<Nav>(() => ({
    screen: loc.screen,
    params: loc.params,
    edition,
    framed: loc.params.frame === "1",
    go,
    href,
    setEdition,
    toggleTheme,
  }), [loc, edition, go, href, setEdition, toggleTheme]);

  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}

export function useNav() {
  const v = useContext(NavContext);
  if (!v) throw new Error("useNav outside NavProvider");
  return v;
}

/** Theme forced by the URL (?theme=dark), used for side-by-side previews. */
export function urlTheme(): string | undefined {
  const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const t = q.get("theme");
  return t === "dark" || t === "light" ? t : undefined;
}
