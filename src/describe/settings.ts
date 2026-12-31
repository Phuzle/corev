import { HttpError } from "../exec";
import { CAP_MAX, DESCRIBE_DEFAULTS, type DescribeConfig, type DescribeMode, type DescribeSkill } from "../shared/describe";
import type { TenantStore } from "../store/tenant";

// Each repo's description setting, in the tenant's database under its repo key ("github:acme/api").

const PREFIX = "repo_describe:";
const MODES: DescribeMode[] = ["off", "approval", "auto"];
/** A skill's name, or "publisher/name" for another publisher's. */
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}(?:\/[a-z0-9][a-z0-9-]{0,63})?$/;

type Kv = Pick<TenantStore, "get" | "set" | "entries">;

function skillOf(v: unknown): DescribeSkill | null {
  if (v === null || v === undefined) return null;
  const s = (typeof v === "object" ? v : {}) as Partial<DescribeSkill>;
  if ((s.source !== "repo" && s.source !== "library") || typeof s.name !== "string" || !NAME_RE.test(s.name)) throw new HttpError(400, "pick a skill from the repo or the library");
  return { source: s.source, name: s.name };
}

/** Checks a setting from the UI. Unknown keys are dropped; a value corev can't use is refused, not guessed. */
export function checkConfig(raw: unknown): DescribeConfig {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const flag = (k: "on_open" | "on_push" | "comment" | "label") => (typeof o[k] === "boolean" ? (o[k] as boolean) : DESCRIBE_DEFAULTS[k]);
  if (!MODES.includes(o.mode as DescribeMode)) throw new HttpError(400, `mode is one of ${MODES.join(", ")}`);
  const cap = Number(o.cap_usd ?? DESCRIBE_DEFAULTS.cap_usd);
  if (!Number.isFinite(cap) || cap < 0.01 || cap > CAP_MAX) throw new HttpError(400, `the limit per PR is between $0.01 and $${CAP_MAX}`);
  const config: DescribeConfig = {
    mode: o.mode as DescribeMode,
    skill: skillOf(o.skill),
    cap_usd: Math.round(cap * 100) / 100,
    on_open: flag("on_open"),
    on_push: flag("on_push"),
    comment: flag("comment"),
    label: flag("label"),
  };
  if (config.mode !== "off" && !config.skill) throw new HttpError(400, "pick the skill corev writes with");
  return config;
}

export async function describeConfig(store: Pick<TenantStore, "get">, key: string): Promise<DescribeConfig> {
  return { ...DESCRIBE_DEFAULTS, ...(await store.get<DescribeConfig>(PREFIX + key)) };
}

export const saveDescribeConfig = (store: Pick<TenantStore, "set">, key: string, c: DescribeConfig) => store.set(PREFIX + key, c);

/** Every repo where corev writes descriptions. */
export async function describedRepos(store: Kv): Promise<Map<string, DescribeConfig>> {
  const rows = await store.entries<DescribeConfig>(PREFIX);
  return new Map(rows.map((r) => [r.key.slice(PREFIX.length), { ...DESCRIBE_DEFAULTS, ...r.value }] as const).filter(([, c]) => c.mode !== "off"));
}
