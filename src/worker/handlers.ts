import { applyPatch, getWorkspace, publicWorkspace, updateWorkspace } from "../config";
import { backgroundReasons } from "./background";
import { annotateDiff } from "../diff";
import { HttpError } from "../exec";
import { SETTINGS } from "../policy/registry";
import { checkWrite, type Layer, resolveAll } from "../policy/resolve";
import { checkLocalAllowed, fetchChange, providers } from "../providers";
import { bindAccount, tenantAccounts, V2_KINDS } from "../hosts";
import { githubHandlers } from "../providers/github-app";
import { expandPath, repoRoot } from "../providers/local";
import { type ConnectorConfig, isPresetId, listModels, listPresets, presetFor, probe, testConnection } from "../connectors";
import { EDITION, IS_DEV } from "../edition";
import type { AgentDef, GroupDef } from "../engine/types";
import { outboundFetch } from "../engine/models";
import { apiAreas } from "../api";
import { currentWho } from "../auth/worker";
import { staleEntries } from "../memory";
import { redactFromPolicy } from "../engine/run";
import { acceptRepoSetup, applyDescription, cancelJob, usageNow, editRepoSetup, repoSetup, deleteJob, estimateReview, getJob, listJobs, postDescription, postReview, publicJob, setFindingState, startReview, toMarkdown } from "../review";
import { policyLayers, tenant } from "./context";
import { requireOn } from "../auth/worker";
import { refRepoKey } from "../auth/repo";
import type { Handler } from "./rpc";
import { priceList, prices, refreshPrices, type TypedPrice } from "../prices/lookup";
import type { PriceList } from "../prices/source";
import type { ConnectorsResponse, PriceListInfo } from "../shared/connections";

// What a tenant worker answers. Every handler works on this worker's tenant only;
// `ws` in params is checked against it again (getWorkspace / assertTenant).

const str = (v: unknown) => String(v ?? "");

const actor = (p: any) => (typeof p.actor === "string" && p.actor) || "user";

async function memoryStore() {
  const values = Object.fromEntries(Object.entries(resolveAll(await policyLayers())).map(([k, v]) => [k, v.value]));
  return tenant().store.memory(redactFromPolicy(values));
}

async function connector(id: string) {
  const c = await tenant().store.connectors.get(id);
  if (!c) throw new HttpError(404, `no connector "${id}"`);
  return c;
}

/** The model a connector runs on when none is named. */
const modelOf = (c: Pick<ConnectorConfig, "type" | "extra">) => str(c.extra?.test_model || c.extra?.deployment || (isPresetId(c.type) && presetFor({ type: c.type }).default_model));

const about = (l: PriceList): PriceListInfo => ({ on: l.on, at: l.at, error: l.error, models: l.models.length });

async function guardedFor() {
  const values = Object.fromEntries(Object.entries(resolveAll(await policyLayers())).map(([k, v]) => [k, v.value]));
  return outboundFetch(values);
}

export function handlers(): Record<string, Handler> {
  const ws = () => tenant().id;
  const areas = Object.assign({}, ...apiAreas().map((a) => a.handlers())) as Record<string, Handler>;
  return {
    ...areas,
    "settings.get": async () => publicWorkspace(await getWorkspace(ws())),
    /** Main starts a worker with background duties this way (src/worker/supervisor.ts revive). */
    "worker.ping": () => ({ ok: true, background: backgroundReasons() }),
    "settings.patch": async (p) => publicWorkspace(await updateWorkspace(ws(), (w) => applyPatch(w, p.patch ?? {}))),

    identity: async () => {
      const w = await getWorkspace(ws());
      const [github, gitlab] = await Promise.all([providers.github.whoami(w), providers.gitlab.whoami(w)]);
      // Gitea, Bitbucket, Azure DevOps: the first account of each kind that answers.
      const accounts = tenantAccounts();
      const v2 = await Promise.all(
        V2_KINDS.map(async (k) => {
          for (const acc of accounts.filter((a) => a.kind === k)) {
            try {
              return [k, await bindAccount(acc, accounts).whoami(w)] as const;
            } catch {}
          }
          return [k, null] as const;
        }),
      );
      return { github, gitlab, ...Object.fromEntries(v2) };
    },

    lists: async () => {
      const w = await getWorkspace(ws());
      const v1 = (["github", "gitlab", "local"] as const).flatMap((p) => providers[p].lists(w).map((l) => ({ provider: p, ...l })));
      // v2 hosts: one set of lists per account; the id carries the account ("<account>:<list>").
      const accounts = tenantAccounts();
      const v2 = accounts.flatMap((acc) => {
        const several = accounts.filter((a) => a.kind === acc.kind).length > 1;
        return bindAccount(acc, accounts)
          .lists(w)
          .map((l) => ({ provider: acc.kind, id: `${acc.id}:${l.id}`, label: several ? `${l.label} · ${acc.label || acc.host}` : l.label }));
      });
      return [...v1, ...v2];
    },

    list: async (p) => {
      const list = str(p.list);
      if ((V2_KINDS as readonly string[]).includes(str(p.provider))) {
        const colon = list.indexOf(":");
        const accounts = tenantAccounts();
        const acc = accounts.find((a) => a.kind === p.provider && a.id === list.slice(0, colon));
        if (colon < 0 || !acc) throw new HttpError(404, "no such account");
        return bindAccount(acc, accounts).list(await getWorkspace(ws()), list.slice(colon + 1));
      }
      const prov = providers[p.provider as keyof typeof providers];
      if (!prov) throw new HttpError(404, "unknown provider");
      return prov.list(await getWorkspace(ws()), list);
    },

    preview: async (p) => {
      requireOn("review.run", refRepoKey(await getWorkspace(ws()), str(p.ref)));
      const ch = await fetchChange(await getWorkspace(ws()), str(p.ref));
      const files = annotateDiff(ch.diff).files;
      return {
        ref: ch.ref, provider: ch.provider, repo: ch.repo, number: ch.number, title: ch.title, url: ch.url, author: ch.author,
        base_label: ch.base_label, head_label: ch.head_label, can_post: ch.can_post,
        additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0), files: files.length,
      };
    },

    "local.add": async (p) => {
      const path = expandPath(str(p.path));
      if (!path) throw new HttpError(400, "use an absolute path (or ~/...)");
      await checkLocalAllowed(path);
      const root = await repoRoot(path);
      await checkLocalAllowed(root);
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "local_repo.add", target: root });
      return publicWorkspace(await updateWorkspace(ws(), (w) => {
        if (!w.local_repos.includes(root)) w.local_repos.push(root);
      }));
    },

    "reviews.list": () => listJobs(ws()),
    "reviews.start": async (p) => {
      const refs = Array.isArray(p.refs) ? p.refs.map(String) : [str(p.refs)];
      const job = await startReview(ws(), refs, p.options ?? {});
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "review.start", target: job.id, detail: { refs, options: job.options } });
      return { id: job.id };
    },
    "usage.now": () => usageNow(ws()),
    "reviews.estimate": (p) => estimateReview(ws(), Array.isArray(p.refs) ? p.refs.map(String) : [str(p.refs)], p.options ?? {}),
    "reviews.cancel": async (p) => {
      await cancelJob(ws(), str(p.id));
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "review.cancel", target: str(p.id) });
      return { ok: true };
    },

    "reviews.finding": (p) => setFindingState(ws(), str(p.id), str(p.finding), p.state, str(p.reason ?? ""), str(p.actor) || "user"),
    "reviews.description.post": (p) => postDescription(ws(), str(p.id), Number(p.change) || 0, { title: p.title, description: p.description }),
    "reviews.description.apply": (p) => applyDescription(ws(), str(p.id), Number(p.change) || 0, { title: p.title, description: p.description }),

    // ---- repo setup (§5c)
    "repos.setup": (p) => repoSetup(ws(), str(p.ref), p.detect === true),
    "repos.setup.accept": (p) => acceptRepoSetup(ws(), str(p.ref), Array.isArray(p.keys) ? p.keys.map(String) : [], actor(p)),
    "repos.setup.edit": (p) => editRepoSetup(ws(), str(p.ref), p.setup ?? {}, Array.isArray(p.edited) ? p.edited.map(String) : [], actor(p)),

    // ---- memory (§5d)
    "memory.list": async (p) => {
      const m = await memoryStore();
      const scope = str(p.scope) || "tenant";
      const entries = await m.entries({ scope });
      return { tabs: await m.tabs(scope), entries, sizes: await m.sizes(scope), stale: staleEntries(entries, null, Date.now(), 90), proposals: await m.proposals({ scope, state: "pending" }) };
    },
    "memory.tab.create": async (p) => (await memoryStore()).createTab(actor(p), { scope: str(p.scope), name: str(p.name) }),
    "memory.tab.rename": async (p) => (await memoryStore()).renameTab(actor(p), str(p.id), str(p.name)),
    "memory.tab.reorder": async (p) => (await memoryStore()).reorderTabs(actor(p), str(p.scope), Array.isArray(p.ids) ? p.ids.map(String) : []),
    "memory.tab.delete": async (p) => {
      await (await memoryStore()).deleteTab(actor(p), str(p.id), { withEntries: p.withEntries === true });
      return { ok: true };
    },
    "memory.entry.create": async (p) => (await memoryStore()).createEntry(actor(p), p.entry),
    "memory.entry.update": async (p) => (await memoryStore()).updateEntry(actor(p), str(p.id), p.patch ?? {}),
    "memory.entry.delete": async (p) => {
      await (await memoryStore()).deleteEntry(actor(p), str(p.id));
      return { ok: true };
    },
    "memory.proposal.approve": async (p) => (await memoryStore()).approveProposal(actor(p), str(p.id), p.edits ?? {}),
    "memory.proposal.dismiss": async (p) => (await memoryStore()).dismissProposal(actor(p), str(p.id), p.reason ? str(p.reason) : undefined),
    "memory.export": async (p) => (await memoryStore()).exportJson(Array.isArray(p.scopes) ? p.scopes.map(String) : undefined),
    "memory.import.preview": async (p) => (await memoryStore()).previewImport(p.data, { overwrite: p.overwrite === true }),
    "memory.import": async (p) => (await memoryStore()).importJson(actor(p), p.data, { overwrite: p.overwrite === true }),

    // ---- agents and groups
    "agents.list": async () => {
      const s = tenant().store.agents;
      return { agents: await s.agents(), groups: await s.groups() };
    },
    "agents.save": async (p) => {
      const a = p.agent as AgentDef;
      if (!a || typeof a !== "object") throw new HttpError(400, "send the agent");
      await tenant().store.agents.saveAgent(a);
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "agent.save", target: a.id });
      return { ok: true };
    },
    "agents.delete": async (p) => {
      await tenant().store.agents.deleteAgent(str(p.id));
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "agent.delete", target: str(p.id) });
      return { ok: true };
    },
    "groups.save": async (p) => {
      const g = p.group as GroupDef;
      if (!g || typeof g !== "object") throw new HttpError(400, "send the group");
      try {
        await tenant().store.agents.saveGroup(g);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "group.save", target: g.id });
      return { ok: true };
    },
    "groups.delete": async (p) => {
      await tenant().store.agents.deleteGroup(str(p.id));
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "group.delete", target: str(p.id) });
      return { ok: true };
    },
    "agents.history": async (p) =>
      visibleRuns(await tenant().store.history.forAgent(str(p.id), {
        repo: p.repo ? str(p.repo) : undefined,
        model: p.model ? str(p.model) : undefined,
        effort: p.effort ? str(p.effort) : undefined,
        language: p.language ? str(p.language) : undefined,
        since: Number(p.since) || undefined,
        limit: Number(p.limit) || undefined,
      })),

    // ---- model connectors (keys are never returned)
    "connectors.list": async (): Promise<ConnectorsResponse> => {
      const connectors = await tenant().store.connectors.list();
      const { typed, listed } = await prices(tenant().store);
      // Models the page shows before anyone lists a connector's: the ones it runs on, and those with a typed price.
      const refs = new Set([...Object.keys(typed), ...connectors.map((c) => `${c.id}/${modelOf(c)}`)]);
      return {
        connectors: connectors as ConnectorsResponse["connectors"],
        presets: listPresets({ dev: IS_DEV }) as ConnectorsResponse["presets"],
        prices: typed,
        list_prices: Object.fromEntries([...refs].flatMap((r) => (listed(r) ? [[r, listed(r)!]] : []))),
        price_list: about(await priceList()),
      };
    },
    "connectors.save": async (p) => {
      const c = p.connector;
      if (!c || typeof c !== "object") throw new HttpError(400, "send the connector");
      await tenant().store.connectors.save(c);
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "connector.save", target: str(c.id), detail: { type: c.type, key_changed: c.api_key !== undefined } });
      return { ok: true };
    },
    "connectors.delete": async (p) => {
      await tenant().store.connectors.delete(str(p.id));
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "connector.delete", target: str(p.id) });
      return { ok: true };
    },
    "connectors.test": async (p) => testConnection(await connector(str(p.id)), { fetch: await guardedFor() }),
    "connectors.models": async (p) => {
      const models = await listModels(await connector(str(p.id)), { fetch: await guardedFor() });
      const { listed } = await prices(tenant().store);
      return models.map((m) => ({ ...m, list_price: listed(`${str(p.id)}/${m.id}`) }));
    },
    "connectors.probe": async (p) => {
      const r = await probe(await connector(str(p.id)), str(p.model), { fetch: await guardedFor() });
      await tenant().store.connectors.saveCapabilities(str(p.id), str(p.model), r.capabilities);
      return r;
    },
    "prices.refresh": async () => about(await refreshPrices()),
    "prices.set": async (p) => {
      const prices = { ...((await tenant().store.get<Record<string, TypedPrice>>("prices")) ?? {}) };
      const ref = str(p.model);
      if (!ref.includes("/")) throw new HttpError(400, "name the model as connector/model");
      if (p.price === null) delete prices[ref];
      else {
        const n = (k: keyof TypedPrice) => {
          const v = p.price?.[k];
          if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new HttpError(400, `the ${k.replace("_", " ")} price must be a number, 0 or more`);
          return v;
        };
        // Cache prices nobody typed follow the input price (completePrice): saved as 0, cached tokens would look free.
        prices[ref] = { input: n("input"), output: n("output"), ...(p.price?.cache_read != null ? { cache_read: n("cache_read") } : {}), ...(p.price?.cache_write != null ? { cache_write: n("cache_write") } : {}) };
      }
      await tenant().store.set("prices", prices);
      return prices;
    },
    "reviews.get": async (p) => publicJob(await getJob(ws(), str(p.id))),
    "reviews.markdown": async (p) => toMarkdown(await getJob(ws(), str(p.id))),
    "reviews.delete": async (p) => {
      await deleteJob(ws(), str(p.id));
      return { ok: true };
    },
    "reviews.post": async (p) => {
      const posted = await postReview(ws(), str(p.id), {
        change: Number(p.change) || 0,
        summary: str(p.summary),
        findings: Array.isArray(p.findings) ? p.findings : [],
      });
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "review.post", target: str(p.id), detail: posted });
      return posted;
    },

    ...githubHandlers(),

    /** Every setting, resolved for this tenant (and repo), with where each value came from. */
    "policy.resolved": async (p) => resolveAll(await policyLayers(p.repo ? str(p.repo) : undefined)),
    "policy.layer": (p) => {
      const layer = p.layer === "repo" || p.layer === "team" ? p.layer : "tenant";
      return tenant().store.policyLayer(layer, layer === "tenant" ? "" : str(p.scope));
    },
    "policy.set": async (p) => {
      // Teams sit between the org and its repos (Enterprise); scope is the team id.
      const layer = p.layer === "repo" || p.layer === "team" ? p.layer : "tenant";
      const scope = layer === "tenant" ? "" : str(p.scope);
      if (layer === "repo" && !scope) throw new HttpError(400, "name the repo");
      if (layer === "team" && (!scope || EDITION !== "enterprise")) throw new HttpError(400, EDITION === "enterprise" ? "name the team" : "teams are an Enterprise feature");
      const key = str(p.key);
      if (!SETTINGS[key]) throw new HttpError(400, `unknown setting ${key}`);
      // Layers above the one being written: instance (from main), then tenant for a repo write.
      const higher: Layer[] = (await policyLayers()).filter((l) => l.name === "instance" || (layer !== "tenant" && l.name === "tenant"));
      if (p.value === null) await tenant().store.setPolicy(layer, scope, key, null);
      else await tenant().store.setPolicy(layer, scope, key, { value: checkWrite(higher, layer, key, p.value), locked: !!p.locked }, str(p.actor) || undefined);
      await tenant().store.audit({ actor: str(p.actor) || "user", action: "policy.set", target: `${layer}${scope ? `:${scope}` : ""}:${key}`, detail: { value: p.value, locked: !!p.locked } });
      return { ok: true };
    },

    "audit.list": (p) => tenant().store.auditLog(Math.min(Number(p.limit) || 200, 1000)),
  };
}

/**
 * Agent runs of reviews the member can't see (repos outside their teams) are left out,
 * names included. History keeps only a short repo name, so this goes by the review.
 */
async function visibleRuns<T extends { review_id: string }>(rows: T[]): Promise<T[]> {
  const who = currentWho();
  if (!who?.repos) return rows;
  const seen = new Map<string, boolean>();
  for (const id of new Set(rows.map((r) => r.review_id))) {
    seen.set(
      id,
      await getJob(tenant().id, id).then(
        () => true,
        () => false,
      ),
    );
  }
  return rows.filter((r) => seen.get(r.review_id));
}
