import type { Context } from "hono";
import { HttpError } from "../exec";
import { getAccountView, hostAccount, listAccounts, recordCheck, removeAccount, saveAccount } from "../hosts/accounts";
import { HOSTS, outboundPolicy, hostFetch, parseHostRef, pickAccount, tenantAccounts } from "../hosts";
import { HOST_KINDS, type HostAccountInput, type HostAccountsResponse, type HostAccountView, type HostCheck, type V2HostKind } from "../shared/hosts";
import { tenant } from "../worker/context";
import { actorOf, type ApiArea, str } from "./types";

// Connectors → Git hosts → More hosts: accounts on Gitea / Forgejo, Bitbucket and
// Azure DevOps. Tokens and passwords are write-only: sealed in the tenant's
// secrets, never returned. Test asks the host who the account acts as.

const TEST_MS = 75_000;

async function test(id: string, actor: string): Promise<HostCheck> {
  const t = tenant();
  const acc = await hostAccount(t.store, id);
  let check: HostCheck;
  try {
    const who = await HOSTS[acc.kind as V2HostKind].whoami(acc, await hostFetch());
    check = { at: Date.now(), ok: true, login: who.login || null, via: who.via, error: null };
  } catch (e) {
    check = { at: Date.now(), ok: false, login: null, via: null, error: e instanceof Error ? e.message : String(e) };
  }
  await recordCheck(t.store, id, check);
  await t.store.audit({ actor, action: "host_account.tested", target: id, detail: { ok: check.ok, login: check.login } });
  return check;
}

function input(p: Record<string, unknown>): Partial<HostAccountInput> {
  const b = (p.body ?? {}) as Record<string, unknown>;
  const out: Partial<HostAccountInput> = {};
  if (b.kind !== undefined) out.kind = str(b.kind) as V2HostKind;
  if (b.host !== undefined) out.host = str(b.host);
  if (b.api_base !== undefined) out.api_base = b.api_base === null ? null : str(b.api_base);
  if (b.label !== undefined) out.label = str(b.label);
  if (b.auth !== undefined) out.auth = str(b.auth) as "token" | "basic";
  if (b.username !== undefined) out.username = b.username === null ? null : str(b.username);
  if (typeof b.secret === "string") out.secret = b.secret;
  return out;
}

/** Saves, then tests the account so the card can say who it acts as. A failed test still saves. */
async function saveAndTest(p: Record<string, unknown>, id?: string): Promise<HostAccountView> {
  const t = tenant();
  const actor = actorOf(p);
  const v = await saveAccount(t.store, { ...input(p), ...(id ? { id } : {}) }, await outboundPolicy(), actor);
  if (v.has_secret && !v.checked) await test(v.id, actor);
  return await getAccountView(t.store, v.id);
}

export const hosts: ApiArea = {
  routes(app, call) {
    const body = async (c: Context) => (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>;
    app.get("/api/w/:ws/hosts", async (c) => c.json(await call(c, "hosts.list")));
    app.post("/api/w/:ws/hosts", async (c) => c.json(await call(c, "hosts.add", { body: await body(c) }, TEST_MS), 201));
    app.patch("/api/w/:ws/hosts/:id", async (c) => c.json(await call(c, "hosts.update", { id: c.req.param("id"), body: await body(c) }, TEST_MS)));
    app.delete("/api/w/:ws/hosts/:id", async (c) => c.json(await call(c, "hosts.remove", { id: c.req.param("id") })));
    app.post("/api/w/:ws/hosts/:id/test", async (c) => c.json(await call(c, "hosts.test", { id: c.req.param("id") }, TEST_MS)));
    // Which account would act for a link: lets the UI say "needs a Codeberg account" before a run.
    app.post("/api/w/:ws/hosts/resolve", async (c) => c.json(await call(c, "hosts.resolve", { ref: (await body(c)).ref })));
  },

  handlers: () => ({
    "hosts.list": async (): Promise<HostAccountsResponse> => ({ accounts: await listAccounts(tenant().store), kinds: HOST_KINDS }),
    "hosts.add": (p) => saveAndTest(p),
    "hosts.update": (p) => saveAndTest(p, str(p.id)),
    "hosts.remove": async (p) => {
      await removeAccount(tenant().store, str(p.id), actorOf(p));
      return { ok: true };
    },
    "hosts.test": (p) => test(str(p.id), actorOf(p)),
    "hosts.resolve": (p) => {
      const accounts = tenantAccounts();
      const ref = parseHostRef(str(p.ref), accounts);
      if (!ref) throw new HttpError(400, "not a Gitea/Forgejo, Bitbucket or Azure DevOps pull request link");
      let account: string | null = null;
      try {
        account = pickAccount(ref, accounts).id;
      } catch {}
      return { kind: ref.kind, host: ref.host, ref: ref.ref, owner: ref.owner, number: ref.number, account };
    },
  }),
};
