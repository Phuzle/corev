import { applyPatch, getWorkspace, publicWorkspace, updateWorkspace } from "../config";
import { annotateDiff } from "../diff";
import { HttpError } from "../exec";
import { SETTINGS } from "../policy/registry";
import { checkWrite, type Layer, resolveAll } from "../policy/resolve";
import { fetchChange, providers } from "../providers";
import { appManifest, finishAppManifest } from "../providers/github";
import { expandPath, repoRoot } from "../providers/local";
import { listModels, listPresets, probe, testConnection } from "../connectors";
import { IS_DEV } from "../edition";
import type { AgentDef, GroupDef } from "../engine/types";
import { outboundFetch } from "../engine/models";
import { AREAS } from "../api";
import { staleEntries } from "../memory";
import { redactFromPolicy } from "../engine/run";
import { acceptRepoSetup, applyDescription, cancelJob, usageNow, editRepoSetup, repoSetup, deleteJob, estimateReview, getJob, listJobs, postDescription, postReview, publicJob, setFindingState, startReview, toMarkdown } from "../review";
import { policyLayers, tenant } from "./context";
import type { Handler } from "./rpc";

// What a tenant worker answers. Every handler works on this worker's tenant only;
// `ws` in params is checked against it again (getWorkspace / assertTenant).

const str = (v: unknown) => String(v ?? "");

const actor = (p: any) => (typeof p.actor === "string" && p.actor) || "user";

async function memoryStore() {
  const values = Object.fromEntries(Object.entries(resolveAll(await policyLayers())).map(([k, v]) => [k, v.value]));
  return tenant().store.memory(redactFromPolicy(values));
}

function connector(id: string) {
  const c = tenant().store.connectors.get(id);
  if (!c) throw new HttpError(404, `no connector "${id}"`);
  return c;
}

async function guardedFor() {
  const values = Object.fromEntries(Object.entries(resolveAll(await policyLayers())).map(([k, v]) => [k, v.value]));
  return outboundFetch(values);
}

export function handlers(): Record<string, Handler> {
  const ws = () => tenant().id;
  const areas = Object.assign({}, ...AREAS.map((a) => a.handlers())) as Record<string, Handler>;
  return {
    ...areas,
    "settings.get": () => publicWorkspace(getWorkspace(ws())),
    "settings.patch": (p) => publicWorkspace(updateWorkspace(ws(), (w) => applyPatch(w, p.patch ?? {}))),

    identity: async () => {
      const w = getWorkspace(ws());
      const [github, gitlab] = await Promise.all([providers.github.whoami(w), providers.gitlab.whoami(w)]);
      return { github, gitlab };
    },

    lists: () => {
      const w = getWorkspace(ws());
      return (["github", "gitlab", "local"] as const).flatMap((p) => providers[p].lists(w).map((l) => ({ provider: p, ...l })));
    },

    list: (p) => {
      const prov = providers[p.provider as keyof typeof providers];
      if (!prov) throw new HttpError(404, "unknown provider");
      return prov.list(getWorkspace(ws()), str(p.list));
    },

    preview: async (p) => {
      const ch = await fetchChange(getWorkspace(ws()), str(p.ref));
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
      const root = await repoRoot(path);
      tenant().store.audit({ actor: str(p.actor) || "user", action: "local_repo.add", target: root });
      return publicWorkspace(updateWorkspace(ws(), (w) => {
        if (!w.local_repos.includes(root)) w.local_repos.push(root);
      }));
    },

    "reviews.list": () => listJobs(ws()),
    "reviews.start": async (p) => {
      const refs = Array.isArray(p.refs) ? p.refs.map(String) : [str(p.refs)];
      const job = await startReview(ws(), refs, p.options ?? {});
      tenant().store.audit({ actor: str(p.actor) || "user", action: "review.start", target: job.id, detail: { refs, options: job.options } });
      return { id: job.id };
    },
    "usage.now": () => usageNow(ws()),
    "reviews.estimate": (p) => estimateReview(ws(), Array.isArray(p.refs) ? p.refs.map(String) : [str(p.refs)], p.options ?? {}),
    "reviews.cancel": (p) => {
      cancelJob(ws(), str(p.id));
      tenant().store.audit({ actor: str(p.actor) || "user", action: "review.cancel", target: str(p.id) });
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
      const entries = m.entries({ scope });
      return { tabs: m.tabs(scope), entries, sizes: m.sizes(scope), stale: staleEntries(entries, null, Date.now(), 90), proposals: m.proposals({ scope, state: "pending" }) };
    },
    "memory.tab.create": async (p) => (await memoryStore()).createTab(actor(p), { scope: str(p.scope), name: str(p.name) }),
    "memory.tab.rename": async (p) => (await memoryStore()).renameTab(actor(p), str(p.id), str(p.name)),
    "memory.tab.reorder": async (p) => (await memoryStore()).reorderTabs(actor(p), str(p.scope), Array.isArray(p.ids) ? p.ids.map(String) : []),
    "memory.tab.delete": async (p) => {
      (await memoryStore()).deleteTab(actor(p), str(p.id), { withEntries: p.withEntries === true });
      return { ok: true };
    },
    "memory.entry.create": async (p) => (await memoryStore()).createEntry(actor(p), p.entry),
    "memory.entry.update": async (p) => (await memoryStore()).updateEntry(actor(p), str(p.id), p.patch ?? {}),
    "memory.entry.delete": async (p) => {
      (await memoryStore()).deleteEntry(actor(p), str(p.id));
      return { ok: true };
    },
    "memory.proposal.approve": async (p) => (await memoryStore()).approveProposal(actor(p), str(p.id), p.edits ?? {}),
    "memory.proposal.dismiss": async (p) => (await memoryStore()).dismissProposal(actor(p), str(p.id), p.reason ? str(p.reason) : undefined),
    "memory.export": async (p) => (await memoryStore()).exportJson(Array.isArray(p.scopes) ? p.scopes.map(String) : undefined),
    "memory.import.preview": async (p) => (await memoryStore()).previewImport(p.data, { overwrite: p.overwrite === true }),
    "memory.import": async (p) => (await memoryStore()).importJson(actor(p), p.data, { overwrite: p.overwrite === true }),

    // ---- agents and groups
    "agents.list": () => {
      const s = tenant().store.agents;
      return { agents: s.agents(), groups: s.groups() };
    },
    "agents.save": (p) => {
      const a = p.agent as AgentDef;
      if (!a || typeof a !== "object") throw new HttpError(400, "send the agent");
      tenant().store.agents.saveAgent(a);
      tenant().store.audit({ actor: str(p.actor) || "user", action: "agent.save", target: a.id });
      return { ok: true };
    },
    "agents.delete": (p) => {
      tenant().store.agents.deleteAgent(str(p.id));
      tenant().store.audit({ actor: str(p.actor) || "user", action: "agent.delete", target: str(p.id) });
      return { ok: true };
    },
    "groups.save": (p) => {
      const g = p.group as GroupDef;
      if (!g || typeof g !== "object") throw new HttpError(400, "send the group");
      try {
        tenant().store.agents.saveGroup(g);
      } catch (e) {
        throw new HttpError(400, (e as Error).message);
      }
      tenant().store.audit({ actor: str(p.actor) || "user", action: "group.save", target: g.id });
      return { ok: true };
    },
    "groups.delete": (p) => {
      tenant().store.agents.deleteGroup(str(p.id));
      tenant().store.audit({ actor: str(p.actor) || "user", action: "group.delete", target: str(p.id) });
      return { ok: true };
    },
    "agents.history": (p) =>
      tenant().store.history.forAgent(str(p.id), {
        repo: p.repo ? str(p.repo) : undefined,
        model: p.model ? str(p.model) : undefined,
        effort: p.effort ? str(p.effort) : undefined,
        language: p.language ? str(p.language) : undefined,
        since: Number(p.since) || undefined,
        limit: Number(p.limit) || undefined,
      }),

    // ---- model connectors (keys are never returned)
    "connectors.list": () => ({ connectors: tenant().store.connectors.list(), presets: listPresets({ dev: IS_DEV }), prices: tenant().store.get("prices") ?? {} }),
    "connectors.save": (p) => {
      const c = p.connector;
      if (!c || typeof c !== "object") throw new HttpError(400, "send the connector");
      tenant().store.connectors.save(c);
      tenant().store.audit({ actor: str(p.actor) || "user", action: "connector.save", target: str(c.id), detail: { type: c.type, key_changed: c.api_key !== undefined } });
      return { ok: true };
    },
    "connectors.delete": (p) => {
      tenant().store.connectors.delete(str(p.id));
      tenant().store.audit({ actor: str(p.actor) || "user", action: "connector.delete", target: str(p.id) });
      return { ok: true };
    },
    "connectors.test": async (p) => testConnection(connector(str(p.id)), { fetch: await guardedFor() }),
    "connectors.models": async (p) => listModels(connector(str(p.id)), { fetch: await guardedFor() }),
    "connectors.probe": async (p) => {
      const r = await probe(connector(str(p.id)), str(p.model), { fetch: await guardedFor() });
      tenant().store.connectors.saveCapabilities(str(p.id), str(p.model), r.capabilities);
      return r;
    },
    "prices.set": (p) => {
      const prices = { ...(tenant().store.get<Record<string, unknown>>("prices") ?? {}) };
      const ref = str(p.model);
      if (!ref.includes("/")) throw new HttpError(400, "name the model as connector/model");
      if (p.price === null) delete prices[ref];
      else {
        const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);
        prices[ref] = { input: n(p.price?.input), output: n(p.price?.output), cache_read: n(p.price?.cache_read), cache_write: n(p.price?.cache_write) };
      }
      tenant().store.set("prices", prices);
      return prices;
    },
    "reviews.get": (p) => publicJob(getJob(ws(), str(p.id))),
    "reviews.markdown": (p) => toMarkdown(getJob(ws(), str(p.id))),
    "reviews.delete": (p) => {
      deleteJob(ws(), str(p.id));
      return { ok: true };
    },
    "reviews.post": async (p) => {
      const posted = await postReview(ws(), str(p.id), {
        change: Number(p.change) || 0,
        summary: str(p.summary),
        findings: Array.isArray(p.findings) ? p.findings : [],
      });
      tenant().store.audit({ actor: str(p.actor) || "user", action: "review.post", target: str(p.id), detail: posted });
      return posted;
    },

    "github.manifest": (p) => appManifest(getWorkspace(ws()), str(p.origin), str(p.org).trim()),
    "github.finish": (p) => finishAppManifest(str(p.code), str(p.state)),
    "github.remove": () =>
      publicWorkspace(updateWorkspace(ws(), (w) => {
        w.github.app = undefined;
        if (w.github.actor === "app") w.github.actor = "gh";
      })),

    /** Every setting, resolved for this tenant (and repo), with where each value came from. */
    "policy.resolved": async (p) => resolveAll(await policyLayers(p.repo ? str(p.repo) : undefined)),
    "policy.layer": (p) => tenant().store.policyLayer(p.layer === "repo" ? "repo" : "tenant", p.layer === "repo" ? str(p.scope) : ""),
    "policy.set": async (p) => {
      const layer = p.layer === "repo" ? "repo" : "tenant";
      const scope = layer === "repo" ? str(p.scope) : "";
      if (layer === "repo" && !scope) throw new HttpError(400, "name the repo");
      const key = str(p.key);
      if (!SETTINGS[key]) throw new HttpError(400, `unknown setting ${key}`);
      // Layers above the one being written: instance (from main), then tenant for a repo write.
      const higher: Layer[] = (await policyLayers()).filter((l) => l.name === "instance" || (layer === "repo" && l.name === "tenant"));
      if (p.value === null) tenant().store.setPolicy(layer, scope, key, null);
      else tenant().store.setPolicy(layer, scope, key, { value: checkWrite(higher, layer, key, p.value), locked: !!p.locked }, str(p.actor) || undefined);
      tenant().store.audit({ actor: str(p.actor) || "user", action: "policy.set", target: `${layer}${scope ? `:${scope}` : ""}:${key}`, detail: { value: p.value, locked: !!p.locked } });
      return { ok: true };
    },

    "audit.list": (p) => tenant().store.auditLog(Math.min(Number(p.limit) || 200, 1000)),
  };
}
