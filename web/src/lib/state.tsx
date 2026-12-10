import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, type Identity, type Meta, type Workspace, ws } from "./api";

/** Hash routes: #/ (inbox), #/list/<provider>/<list>, #/review/<id>, #/settings/<tab> */
export type Route =
  | { name: "home" }
  | { name: "list"; provider: string; list: string }
  | { name: "review"; id: string }
  | { name: "settings"; tab: string };

function parseHash(h: string): Route {
  const p = h.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  if (p[0] === "list" && p[1] && p[2]) return { name: "list", provider: p[1], list: p[2] };
  if (p[0] === "review" && p[1]) return { name: "review", id: p[1] };
  if (p[0] === "settings") return { name: "settings", tab: p[1] ?? "workspace" };
  return { name: "home" };
}

export function href(r: Route) {
  switch (r.name) {
    case "list":
      return `#/list/${r.provider}/${r.list}`;
    case "review":
      return `#/review/${r.id}`;
    case "settings":
      return `#/settings/${r.tab}`;
    default:
      return "#/";
  }
}

interface AppState {
  route: Route;
  go: (r: Route) => void;
  wsId: string;
  setWs: (id: string) => void;
  meta: Meta | undefined;
  workspace: Workspace | undefined;
  identity: Identity | undefined;
  bundle: string[];
  toggleBundle: (ref: string) => void;
  clearBundle: () => void;
}

const Ctx = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash));
  const [wsId, setWsId] = useState(() => new URLSearchParams(location.search).get("ws") ?? localStorage.getItem("corev.ws") ?? "personal");
  const [bundle, setBundle] = useState<string[]>([]);

  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  const meta = useQuery({ queryKey: ["meta"], queryFn: () => api<Meta>("/api/meta") });
  // Fall back to the first workspace if the remembered one is gone.
  useEffect(() => {
    const first = meta.data?.workspaces[0];
    if (first && !meta.data!.workspaces.some((w) => w.id === wsId)) setWsId(first.id);
  }, [meta.data, wsId]);
  useEffect(() => localStorage.setItem("corev.ws", wsId), [wsId]);

  const workspace = useQuery({ queryKey: ["ws", wsId], queryFn: () => api<Workspace>(ws(wsId)), enabled: !!meta.data?.workspaces.some((w) => w.id === wsId) });
  const identity = useQuery({ queryKey: ["identity", wsId, workspace.data?.github.actor, workspace.data?.gitlab.actor], queryFn: () => api<Identity>(`${ws(wsId)}/identity`), enabled: !!workspace.data, staleTime: 60_000 });

  const go = useCallback((r: Route) => {
    location.hash = href(r);
  }, []);
  const setWs = useCallback((id: string) => {
    setWsId(id);
    setBundle([]);
    location.hash = "#/";
  }, []);
  const toggleBundle = useCallback((ref: string) => setBundle((b) => (b.includes(ref) ? b.filter((x) => x !== ref) : [...b, ref].slice(0, 6))), []);
  const clearBundle = useCallback(() => setBundle([]), []);

  const value = useMemo(
    () => ({ route, go, wsId, setWs, meta: meta.data, workspace: workspace.data, identity: identity.data, bundle, toggleBundle, clearBundle }),
    [route, go, wsId, setWs, meta.data, workspace.data, identity.data, bundle, toggleBundle, clearBundle],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppStateProvider");
  return v;
}
