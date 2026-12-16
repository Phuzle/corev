import { ROLES, type Role } from "../../auth/rbac";
import type { ControlStore } from "../../store/control";
import { eq } from "drizzle-orm";
import { validCidr } from "../../auth/client-ip";

// An org's sign-in policy, read from control.db `org_settings` (written by the orgs work).
// Shape agreed in the M6 notes: { required_provider, allowed_domains, auto_join_role, ip_allowlist }.

export interface OrgSignInPolicy {
  required_provider: string | null;
  allowed_domains: string[];
  auto_join_role: Exclude<Role, "owner"> | null;
  ip_allowlist: string[];
}

const DOMAIN = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

export async function orgSignInPolicy(control: ControlStore, tenant: string): Promise<OrgSignInPolicy> {
  const { db, t } = control.orm;
  const [r] = await db.select({ data: t.org_settings.data }).from(t.org_settings).where(eq(t.org_settings.tenant, tenant));
  return policyOf(r?.data);
}

function policyOf(data: string | undefined): OrgSignInPolicy {
  const r = data === undefined ? null : { data };
  let d: any = {};
  try {
    d = r ? JSON.parse(r.data) : {};
  } catch {}
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const role = d?.auto_join_role;
  return {
    required_provider: typeof d?.required_provider === "string" && d.required_provider ? d.required_provider : null,
    allowed_domains: list(d?.allowed_domains)
      .map((x) => x.trim().toLowerCase().replace(/^@/, ""))
      .filter((x) => DOMAIN.test(x)),
    auto_join_role: typeof role === "string" && role !== "owner" && (ROLES as readonly string[]).includes(role) ? (role as Exclude<Role, "owner">) : null,
    ip_allowlist: list(d?.ip_allowlist).filter(validCidr),
  };
}

export const emailDomain = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

/** Orgs whose policy lets this verified email auto-join, signed in with `method`. */
export async function autoJoinOrgs(control: ControlStore, email: string, method: string): Promise<{ tenant: string; role: Role }[]> {
  const domain = emailDomain(email);
  const out: { tenant: string; role: Role }[] = [];
  const { db, t } = control.orm;
  for (const r of await db.select({ tenant: t.org_settings.tenant, data: t.org_settings.data }).from(t.org_settings).orderBy(t.org_settings.tenant)) {
    const p = policyOf(r.data);
    // Same match as invites (src/enterprise/orgs.ts emailAllowed): the domain or a subdomain of it.
    if (!p.auto_join_role || !p.allowed_domains.some((d) => domain === d || domain.endsWith(`.${d}`))) continue;
    if (p.required_provider && p.required_provider !== method) continue;
    out.push({ tenant: r.tenant, role: p.auto_join_role });
  }
  return out;
}
