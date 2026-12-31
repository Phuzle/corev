import { raise } from "../alerts/worker";
import type { Actor } from "../auth/rbac";
import { getWorkspace } from "../config";
import { EDITION } from "../edition";
import { HttpError } from "../exec";
import { policyLayers } from "../worker/context";
import { resolve } from "../policy/resolve";
import { githubToken } from "../providers/github";
import { skillModel, skillReviewer } from "../review";
import { Publisher, type Who } from "../skills/publish";
import { cleanDetails, cleanFixtures } from "../skills/publish/prepare";
import { tenant } from "../worker/context";
import { type ApiArea, str } from "./types";

// Publishing a workspace skill to corev-skills (T-25). Every method takes skills.publish and works
// as the person calling: only a signed-in person has a GitHub account to publish from.

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TIMEOUT = 180_000;

function name(p: any): string {
  const n = str(p?.name);
  if (!NAME_RE.test(n) || n.length > 64) throw new HttpError(400, "only a skill you wrote here can be published");
  return n;
}

/** The person. An API token, a chat user or corev itself can't publish. */
function person(p: any): Who {
  const who = p?.who as Actor | undefined;
  if (EDITION === "personal" && (!who || who.kind === "personal")) return { id: "personal", name: who?.name ?? "user" };
  if (who?.kind !== "user") throw new HttpError(403, "sign in to corev yourself to publish a skill");
  return { id: who.id, name: who.name };
}

/** Personal: the GitHub connection is its one person's own, unless it is an App. */
async function workspaceToken(host: string): Promise<string | null> {
  const w = await getWorkspace(tenant().id);
  if (w.github.host !== host || (w.github.actor !== "gh" && w.github.actor !== "token")) return null;
  return githubToken(w);
}

const value = async <T>(key: string) => resolve<T>(await policyLayers(), key);

const publisher = () =>
  new Publisher({
    store: tenant().store,
    policy: () => value<boolean>("skills.publish_public"),
    reviewer: skillReviewer(),
    model: skillModel,
    secretPatterns: async () => (await value<string[]>("guardrails.redact_patterns")).value ?? [],
    ...(EDITION === "personal" ? { workspaceToken } : {}),
  });

export const skillPublish: ApiArea = {
  routes(app, call) {
    const at = "/api/w/:ws/skills/:name/publish";
    const body = async (c: any) => (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    app.get(at, async (c) => c.json(await call(c, "skills.publish.state", { name: c.req.param("name") }, 60_000)));
    for (const step of ["checks", "draft", "plan", "open", "ask"] as const) {
      app.post(`${at}/${step}`, async (c) => c.json(await call(c, `skills.publish.${step}`, { ...(await body(c)), name: c.req.param("name") }, TIMEOUT)));
    }
    app.put("/api/w/:ws/skill-publish/account", async (c) => c.json(await call(c, "skills.publish.connect", { token: (await body(c)).token }, 60_000)));
    app.delete("/api/w/:ws/skill-publish/account", async (c) => c.json(await call(c, "skills.publish.disconnect")));
  },

  handlers: () => ({
    "skills.publish.state": (p) => publisher().state(name(p), person(p)),
    "skills.publish.checks": (p) => (person(p), publisher().checks(name(p), { fresh: p.fresh === true })),
    "skills.publish.draft": (p) => (person(p), publisher().draft(name(p))),
    "skills.publish.plan": (p) => publisher().plan(name(p), person(p), cleanDetails(p.details), cleanFixtures(p.fixtures)),
    "skills.publish.open": (p) => publisher().open(name(p), person(p), cleanDetails(p.details), cleanFixtures(p.fixtures), { digest: str(p.digest), confirmed: p.confirmed === true }),
    "skills.publish.connect": (p) => publisher().connect(person(p), str(p.token)),
    "skills.publish.disconnect": async (p) => {
      await publisher().disconnect(person(p));
      return { ok: true };
    },
    "skills.publish.ask": async (p) => {
      if (EDITION !== "enterprise") throw new HttpError(409, "turn it on in Policies");
      const who = person(p);
      const reason = str(p.reason).replace(/\s+/g, " ").trim().slice(0, 500);
      if (await publisher().ask(name(p), who, reason)) raise("agents.skill.publish_asked", { data: { skill: name(p), ...(reason ? { reason } : {}) }, actor: { name: who.name } });
      return { ok: true };
    },
    /** Main calls this when someone leaves the org: their token goes with them. */
    "skills.publish.forget": async (p) => {
      await publisher().disconnect({ id: str(p.user), name: str(p.by) || "corev" });
      return { ok: true };
    },
  }),
};
