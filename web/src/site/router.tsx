// A small path router for the static site. Every route is also written out as its
// own index.html at build time (vite.site.config.ts), so deep links load directly.
import { type AnchorHTMLAttributes, type MouseEvent, useEffect, useSyncExternalStore } from "react";

export type Route = { page: "home" } | { page: "docs"; slug: string } | { page: "skills" } | { page: "skill"; name: string } | { page: "missing" };

export function parse(pathname: string): Route {
  const parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length === 0) return { page: "home" };
  if (parts[0] === "docs" && parts.length <= 2) return { page: "docs", slug: parts[1] ?? "" };
  if (parts[0] === "skills" && parts.length === 1) return { page: "skills" };
  if (parts[0] === "skills" && parts.length === 2) return { page: "skill", name: parts[1] };
  return { page: "missing" };
}

const subscribe = (l: () => void) => {
  addEventListener("popstate", l);
  return () => removeEventListener("popstate", l);
};

export function useLocation() {
  const path = useSyncExternalStore(subscribe, () => location.pathname);
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  return { path, hash, route: parse(path) };
}

export function navigate(to: string) {
  const url = new URL(to, location.href);
  const samePage = url.pathname === location.pathname;
  history.pushState(null, "", url);
  dispatchEvent(new PopStateEvent("popstate"));
  if (url.hash) scrollToHash(url.hash);
  else if (!samePage) scrollTo({ top: 0 });
}

export function scrollToHash(hash: string, smooth = true) {
  requestAnimationFrame(() => {
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    el?.scrollIntoView({ behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  });
}

/** Scrolls to the URL's #anchor once a page has rendered (first load, back and forward). */
export function useHashScroll(dep: unknown) {
  useEffect(() => {
    if (location.hash) scrollToHash(location.hash, false);
  }, [dep]);
}

/** An <a> that changes the page without a reload when it stays on this site. */
export function Link({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const internal = href.startsWith("/") || href.startsWith("#");
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || !internal || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(href);
  };
  return <a href={href} onClick={handle} {...rest} />;
}
