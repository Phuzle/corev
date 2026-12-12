import { ApiError } from "@/lib/client";

// Sign-in and instance-settings calls. The same instance routes answer under
// /api/auth/setup/* during first-run setup, with the setup link's token in a header.

export interface Target {
  /** "/api/instance" for instance admins, "/api/auth/setup" with the setup link. */
  base: string;
  setup?: string;
}

export const ADMIN: Target = { base: "/api/instance" };
export const setupTarget = (token: string): Target => ({ base: "/api/auth/setup", setup: token });

type Method = "GET" | "POST" | "PUT" | "DELETE";

export async function call<T>(t: Target, path: string, init: { method?: Method; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? (init.body !== undefined ? "POST" : "GET");
  const headers: Record<string, string> = {};
  if (method !== "GET") Object.assign(headers, { "Content-Type": "application/json", "X-Corev": "1" });
  if (t.setup) headers["X-Corev-Setup"] = t.setup;
  const res = await fetch(`${t.base}${path}`, { method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {}
    throw new ApiError(res.status, msg);
  }
  return res.json() as Promise<T>;
}

/** Brand id for a provider's icon. */
export function brandOf(p: { kind: string; preset?: string; brand?: string }): string | undefined {
  if (p.brand !== undefined) return p.brand || undefined;
  if (p.kind === "oidc") return ({ google: "google", okta: "okta", entra: "microsoft", keycloak: "keycloak", authentik: "authentik" } as Record<string, string>)[p.preset ?? ""];
  return p.kind === "email" ? undefined : p.kind;
}

export const METHOD_NAMES: Record<string, string> = { github: "GitHub", gitlab: "GitLab", slack: "Slack", email: "email", dev: "dev sign-in" };
