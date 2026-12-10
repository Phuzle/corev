import { applyPatch, getWorkspace, publicWorkspace, updateWorkspace } from "../config";
import { annotateDiff } from "../diff";
import { HttpError } from "../exec";
import { SETTINGS } from "../policy/registry";
import { checkWrite, type Layer, resolveAll } from "../policy/resolve";
import { fetchChange, providers } from "../providers";
import { appManifest, finishAppManifest } from "../providers/github";
import { expandPath, repoRoot } from "../providers/local";
import { deleteJob, getJob, listJobs, postReview, publicJob, startReview, toMarkdown } from "../review";
import { policyLayers, tenant } from "./context";
import type { Handler } from "./rpc";

// What a tenant worker answers. Every handler works on this worker's tenant only;
// `ws` in params is checked against it again (getWorkspace / assertTenant).

const str = (v: unknown) => String(v ?? "");

export function handlers(): Record<string, Handler> {
  const ws = () => tenant().id;
  return {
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
      const job = await startReview(ws(), refs);
      tenant().store.audit({ actor: str(p.actor) || "user", action: "review.start", target: job.id, detail: { refs } });
      return { id: job.id };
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
