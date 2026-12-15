import { HttpError } from "../exec";
import { guardedFetch, OUTBOUND_DEFAULTS, type OutboundPolicy } from "../policy/outbound";
import { azure, azureAccountFor } from "../providers/azure";
import { bitbucket } from "../providers/bitbucket";
import { gitea } from "../providers/gitea";
import { accountFor, type Fetch, type HostAccount, type HostProvider, type HostRef } from "../providers/host";
import type { Provider } from "../providers/types";
import type { V2HostKind } from "../shared/hosts";
import { inWorker, policy, tenant } from "../worker/context";
import { hostAccounts, isV2Kind, V2_KINDS } from "./accounts";

// The v2 git hosts (Gitea / Forgejo, Bitbucket, Azure DevOps) behind the v1
// `Provider` shape, so review.ts and the M5 dispatch in providers/index.ts can
// use them like GitHub and GitLab. Each call picks the tenant's account for the
// change's host and goes out through the outbound URL policy (checked on every
// request and redirect, after DNS); the providers add a 60s timeout and size caps.

export { isV2Kind, V2_KINDS } from "./accounts";

export const HOSTS: Record<V2HostKind, HostProvider> = { gitea, bitbucket, azure };

let fetchOverride: Fetch | null = null;
let accountsOverride: HostAccount[] | null = null;

/** Tests: replay recorded responses instead of the network, and use these accounts outside a worker. Pass null to undo. */
export function setHostTesting(o: { fetch?: Fetch | null; accounts?: HostAccount[] | null }) {
  if (o.fetch !== undefined) fetchOverride = o.fetch;
  if (o.accounts !== undefined) accountsOverride = o.accounts;
}

/** The tenant's v2 accounts with their secrets (inside a worker; none elsewhere). */
export function tenantAccounts(): HostAccount[] {
  if (accountsOverride) return accountsOverride;
  return inWorker() ? hostAccounts(tenant().store) : [];
}

/** The instance's outbound URL policy, as this worker sees it. */
export async function outboundPolicy(): Promise<OutboundPolicy> {
  if (!inWorker()) return OUTBOUND_DEFAULTS;
  const [priv, ranges, http] = await Promise.all([
    policy<boolean>("guardrails.outbound_allow_private"),
    policy<string[]>("guardrails.outbound_private_ranges"),
    policy<boolean>("guardrails.outbound_allow_http"),
  ]);
  return { allowPrivate: priv === true ? true : ranges?.length ? ranges : false, allowHttp: http === true };
}

/** The fetch every v2 host call uses. */
export async function hostFetch(): Promise<Fetch> {
  if (fetchOverride) return fetchOverride;
  return guardedFetch((input, init) => fetch(input, init), await outboundPolicy());
}

/** "codeberg.org/acme/widgets" from "codeberg.org/acme/widgets#12": how v2 changes name their repo. */
export { repoIdOf } from "../providers/host";

/** A link or short form for any v2 host, or null. */
export function parseHostRef(input: string, accounts: HostAccount[] = tenantAccounts()): HostRef | null {
  for (const k of V2_KINDS) {
    const r = HOSTS[k].parseRef(input.trim(), accounts);
    if (r) return r;
  }
  return null;
}

/** The account that acts for a change: the one for its host (for Azure, its organization too). */
export function pickAccount(ref: HostRef, accounts: HostAccount[]): HostAccount {
  const acc = ref.kind === "azure" ? azureAccountFor(accounts, ref) : accountFor(accounts, ref.kind, ref.host);
  if (!acc) throw new HttpError(400, `no ${HOSTS[ref.kind as V2HostKind].label} account for ${ref.host} yet: add one in Connectors → Git hosts`);
  return acc;
}

/** A v1-shaped provider that acts as one account. */
export function bindAccount(acc: HostAccount, accounts: HostAccount[] = [acc]): Provider {
  const hp = HOSTS[acc.kind as V2HostKind];
  if (!hp) throw new HttpError(400, `${acc.kind} isn't a v2 host`);
  const parse = (ref: string) => {
    const r = hp.parseRef(ref, accounts.includes(acc) ? accounts : [acc, ...accounts]);
    if (!r) throw new HttpError(400, `not a ${hp.label} pull request: ${ref}`);
    return r;
  };
  const p: Provider = {
    id: hp.kind,
    whoami: async () => hp.whoami(acc, await hostFetch()),
    lists: () => hp.lists(acc),
    list: async (_w, list) => hp.list(acc, list, await hostFetch()),
    fetch: async (_w, ref) => hp.fetch(acc, parse(ref), await hostFetch()),
    post: async (_w, input) => hp.post(acc, input, await hostFetch()),
  };
  const { updateDescription, open, comments, reply, checks, checkLog, branchChecks, parseWebhook } = hp;
  if (updateDescription) p.updateDescription = async (_w, ref, u) => updateDescription.call(hp, acc, ref, u, await hostFetch());
  if (open) p.open = async (_w, repo, opts) => open.call(hp, acc, repo, await hostFetch(), opts);
  if (comments) p.comments = async (_w, ref, since) => comments.call(hp, acc, ref, since, await hostFetch());
  if (reply) p.reply = async (_w, ref, id, body) => reply.call(hp, acc, ref, id, body, await hostFetch());
  if (checks) p.checks = async (_w, ref, sha) => checks.call(hp, acc, ref, sha, await hostFetch());
  if (checkLog) p.checkLog = async (_w, ref, id, max) => checkLog.call(hp, acc, ref, id, await hostFetch(), max);
  if (branchChecks) p.branchChecks = async (_w, repo, branch, n) => branchChecks.call(hp, acc, repo, branch, n, await hostFetch());
  if (parseWebhook) p.parseWebhook = parseWebhook.bind(hp);
  const { pulls, pullsByRef } = hp;
  if (pulls) p.pulls = async (_w, q) => pulls.call(hp, acc, q, await hostFetch());
  if (pullsByRef) p.pullsByRef = async (_w, refs) => pullsByRef.call(hp, acc, refs, await hostFetch());
  if (hp.prGaps) p.prGaps = hp.prGaps;
  return p;
}

/** A v2 change reference resolved to its provider (bound to the right account), or null when it isn't one. */
export function resolveHostRef(input: string): { ref: HostRef; provider: Provider } | null {
  const accounts = tenantAccounts();
  const ref = parseHostRef(input, accounts);
  if (!ref) return null;
  return { ref, provider: bindAccount(pickAccount(ref, accounts), accounts) };
}

/** A v2 repo ("codeberg.org/acme/widgets", "dev.azure.com/org/project/repo") resolved to its provider. */
export function resolveHostRepo(kind: V2HostKind, repo: string): { ref: HostRef; provider: Provider } {
  const accounts = tenantAccounts();
  const ref = HOSTS[kind].parseRef(`${repo.trim()}#1`, accounts);
  if (!ref) throw new HttpError(400, `not a ${HOSTS[kind].label} repo: ${repo} (use host/owner/repo)`);
  return { ref, provider: bindAccount(pickAccount(ref, accounts), accounts) };
}

/** The provider for a stored change of a v2 host, bound to the account for its ref. */
export function hostProviderFor(kind: string, ref: string): Provider | undefined {
  if (!isV2Kind(kind)) return undefined;
  return resolveHostRef(ref)?.provider;
}
