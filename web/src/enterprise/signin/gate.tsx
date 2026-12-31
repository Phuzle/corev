import type { BlockedOrg } from "@shared/signin";
import { toast } from "sonner";
import type { Meta } from "@/app/meta";
import { type SignInMode, SignInScreen } from "./signin-screen";

// Enterprise: what to show before the router. Nobody signed in → the sign-in screen (or the
// first-run setup, or an email-link landing); signed in but the org in the URL keeps this
// session out (IP allowlist, required provider) → the "this org requires…" screen.

export type EnterpriseMeta = Meta & { me?: (NonNullable<Meta["me"]> & { method?: string; blocked_orgs?: BlockedOrg[] }) | null };

/** Set by the provider callback when a sign-in fails (src/enterprise/signin/routes.ts). */
const ERROR_COOKIE = "corev_signin_error";

function takeError(): string {
  const raw = document.cookie.split("; ").find((c) => c.startsWith(`${ERROR_COOKIE}=`));
  if (!raw) return "";
  document.cookie = `${ERROR_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
  try {
    return decodeURIComponent(raw.slice(ERROR_COOKIE.length + 1));
  } catch {
    return "";
  }
}

/** Read once per page load: the cookie is cleared as it is read. */
const callbackError = typeof document === "undefined" ? "" : takeError();

const tokenOf = (path: string, prefix: string) => {
  const m = path.match(new RegExp(`^/${prefix}/([A-Za-z0-9_-]{16,200})/?$`));
  return m ? m[1]! : null;
};

export function enterpriseMode(meta: EnterpriseMeta, loc: Location = window.location): SignInMode | null {
  const path = loc.pathname;
  const q = new URLSearchParams(loc.search);
  const me = meta.me;
  if (!me) {
    const setup = tokenOf(path, "setup");
    if (setup) return { kind: "setup", token: setup };
    const link = path === "/signin" ? q.get("email_token") : null;
    if (link) return { kind: "email-link", token: link };
    const invite = tokenOf(path, "invite") ?? undefined;
    const back = path === "/" || path === "/signin" ? undefined : path + loc.search;
    return { kind: "pick", error: callbackError || undefined, returnTo: back, invite };
  }
  const blocked = me.blocked_orgs ?? [];
  const ws = path.match(/^\/w\/([^/]+)/)?.[1];
  const hit = ws ? blocked.find((b) => b.id === decodeURIComponent(ws)) : undefined;
  if (hit) return { kind: "blocked", org: hit, returnTo: path + loc.search };
  if (blocked.length > 0 && meta.workspaces.length === 0 && (path === "/" || path === "/signin")) return { kind: "blocked", org: blocked[0]!, returnTo: "/" };
  return null;
}

/** Signed in on a sign-in-only URL (/signin, a used setup link): go home before the router
 * reads the URL, saying why if a sign-in just failed. Safe to call on every render. */
export function leaveSignInUrls(meta: EnterpriseMeta) {
  if (!meta.me) return;
  const p = window.location.pathname;
  if (p !== "/signin" && !p.startsWith("/setup/")) return;
  window.history.replaceState(null, "", "/");
  if (p.startsWith("/setup/") && !meta.me.instance_admin) queueMicrotask(() => toast.info("Sign out first", { description: "Then open the setup link again." }));
  if (callbackError) queueMicrotask(() => toast.error("Couldn't sign in", { description: callbackError }));
}

export function EnterpriseSignIn({ mode }: { mode: SignInMode }) {
  return <SignInScreen key={mode.kind} mode={mode} />;
}
