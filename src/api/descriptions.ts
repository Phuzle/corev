import type { Context } from "hono";
import { requireOn, visible } from "../auth/worker";
import { getWorkspace } from "../config";
import { apply, describe, dismiss, edit, gateOf, keep, list, remove, replace, restore, view } from "../describe/service";
import { checkConfig, describeConfig, describedRepos, saveDescribeConfig } from "../describe/settings";
import { repoSkillNames } from "../describe/sources";
import { HttpError } from "../exec";
import type { DescribeSettingResponse, DescriptionActionRequest, DescriptionListResponse } from "../shared/describe";
import { librarySkills } from "../skills/store";
import { triggerStore } from "../triggers";
import { anyOn, checkRepo } from "../triggers/store";
import { tenant } from "../worker/context";
import { actorOf, type ApiArea, str } from "./types";

// T-22: PR descriptions written with a skill (src/describe/): each repo's setting, and what
// people do with a draft. Refs and repo keys come in the query or the body, never in a path.

function repoOf(key: unknown) {
  const k = str(key);
  const colon = k.indexOf(":");
  return checkRepo(k.slice(0, colon), k.slice(colon + 1));
}

async function setting(key: unknown): Promise<DescribeSettingResponse> {
  const r = repoOf(key);
  if (!visible(r.key)) throw new HttpError(404, "no such repo");
  const t = tenant();
  const gate = await gateOf(r.key);
  const [config, library, mine] = await Promise.all([describeConfig(t.store, r.key), librarySkills(t.store), repoSkillNames(await getWorkspace(t.id), r.provider, r.repo)]);
  return { key: r.key, config, edit: gate.edit, auto: gate.auto, skills: { repo: mine.names, library: library.map((s) => s.ref).sort() }, repo_note: mine.note, base_label: mine.base };
}

const ACTIONS: Record<DescriptionActionRequest["action"], (p: DescriptionActionRequest, by: string) => Promise<unknown>> = {
  apply: (p, by) => apply(p.ref, by, p.seen),
  edit: (p, by) => edit(p.ref, str(p.text), by, p.seen),
  dismiss: (p, by) => dismiss(p.ref, by),
  restore: (p, by) => restore(p.ref, by),
  keep: (p, by) => keep(p.ref, by),
  replace: (p) => replace(p.ref),
  remove: (p, by) => remove(p.ref, by),
};

export const descriptions: ApiArea = {
  routes(app, call) {
    const body = async (c: Context) => (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    // The repo's skills are read from the host.
    app.get("/api/w/:ws/repos/describe", async (c) => c.json(await call(c, "descriptions.settings.get", { key: c.req.query("key") }, 60_000)));
    app.put("/api/w/:ws/repos/describe", async (c) => c.json(await call(c, "descriptions.settings.save", await body(c))));
    app.get("/api/w/:ws/descriptions", async (c) => c.json(await call(c, "descriptions.list")));
    app.get("/api/w/:ws/descriptions/one", async (c) => c.json(await call(c, "descriptions.get", { ref: c.req.query("ref") })));
    app.post("/api/w/:ws/descriptions/draft", async (c) => c.json(await call(c, "descriptions.draft", await body(c), 60_000)));
    app.post("/api/w/:ws/descriptions/act", async (c) => c.json(await call(c, "descriptions.act", await body(c), 60_000)));
  },
  handlers: () => ({
    "descriptions.settings.get": (p) => setting(p.key),

    "descriptions.settings.save": async (p) => {
      const { key } = repoOf(p.key);
      requireOn("repos.manage", key);
      const config = checkConfig(p.config);
      const { store } = tenant();
      const before = await describeConfig(store, key);
      if (config.mode === "auto" && before.mode !== "auto" && !(await gateOf(key)).auto.allowed) throw new HttpError(403, "Automatic is off by policy: an admin can allow it with the review.auto_description setting");
      await saveDescribeConfig(store, key, config);
      if (before.mode === "off" && config.mode !== "off") {
        const s = triggerStore();
        const t = await s.get(key);
        // What an old poll knew is stale unless something kept polling: PRs open now don't all get a draft.
        if (!t || !t.poll || !anyOn(t)) await s.forgetPoll(key);
      }
      await store.audit({ actor: actorOf(p), action: "description.setting", target: key, detail: { before, config } });
      return { ok: true, config };
    },

    "descriptions.list": async (): Promise<DescriptionListResponse> => ({
      items: await list(),
      repos: [...(await describedRepos(tenant().store))].filter(([key]) => visible(key)).map(([key, c]) => ({ key, mode: c.mode as "approval" | "auto" })),
    }),
    "descriptions.get": (p) => view(str(p.ref)),

    /** A draft asked for by hand, on any PR of a repo with the setting on. */
    "descriptions.draft": (p) => describe(str(p.ref), "person"),

    "descriptions.act": async (p) => {
      const action = str(p.action) as DescriptionActionRequest["action"];
      if (!Object.hasOwn(ACTIONS, action)) throw new HttpError(400, `action is one of ${Object.keys(ACTIONS).join(", ")}`);
      const ref = str(p.ref);
      await ACTIONS[action]({ action, ref, text: p.text as string, seen: typeof p.seen === "number" ? p.seen : undefined }, actorOf(p));
      return view(ref);
    },
  }),
};
