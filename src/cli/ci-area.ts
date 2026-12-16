import type { ApiArea } from "../api/types";
import { str } from "../api/types";
import type { MethodRule } from "../auth/methods-types";
import { allowed, currentWho } from "../auth/worker";
import { EDITION } from "../edition";
import { repoKey } from "../engine/setup";
import { HttpError } from "../exec";
import { SETTINGS } from "../policy/registry";
import { getJob } from "../review";
import { policy, tenant } from "../worker/context";
import { type CiCheck, type CiGate, FAIL_POLICY_KEY, failLevel } from "./format";

// Running corev from CI (Integrations → CI): `corev review` uses the ordinary review routes
// (start, get, markdown, post) and these two:
//   GET /api/w/:ws/ci/check            who the token or person is here, and what they may do
//                                       (`corev review --check`, the CI page's test command)
//   GET /api/w/:ws/ci/gate/:id?fail_on  whether this org lets CI fail a job on this review's
//                                       findings (policy `ci.fail_jobs`), and at what level

export const ciCliArea: ApiArea = {
  routes(app, call) {
    app.get("/api/w/:ws/ci/check", async (c) => c.json(await call(c, "ci.cli.check")));
    app.get("/api/w/:ws/ci/gate/:id", async (c) => c.json(await call(c, "ci.cli.gate", { id: c.req.param("id"), fail_on: c.req.query("fail_on") ?? "" })));
  },
  handlers: () => ({
    "ci.cli.check": (): CiCheck => {
      const who = currentWho();
      return {
        workspace: tenant().id,
        edition: EDITION,
        actor: who?.kind === "personal" || !who ? "you" : who.name,
        kind: who?.kind ?? "personal",
        can: { run: allowed("review.run"), post: allowed("review.post"), view: allowed("review.view") },
      };
    },
    "ci.cli.gate": async (p): Promise<CiGate> => {
      const asked = failLevel(str(p.fail_on) || "critical");
      if (asked === undefined) throw new HttpError(400, "fail_on takes critical, major (high), minor (medium), nit (low) or none");
      const job = await getJob(tenant().id, str(p.id));
      // Until the registry has the key (see the M7 CI hand-over), failing jobs is allowed.
      const known = !!SETTINGS[FAIL_POLICY_KEY];
      const repos = [...new Set(job.changes.filter((c) => c.repo).map((c) => repoKey(c)))];
      let allowedToFail = true;
      if (known) for (const r of repos.length ? repos : [undefined]) if ((await policy<boolean>(FAIL_POLICY_KEY, r)) === false) allowedToFail = false;
      return {
        fail_on: allowedToFail ? asked : "none",
        allowed: allowedToFail,
        reason: allowedToFail ? null : `this ${EDITION === "enterprise" ? "organization" : "workspace"} doesn't let CI fail jobs on findings (policy ${FAIL_POLICY_KEY})`,
      };
    },
  }),
};

/** What calling each CI method takes (merged into src/auth/methods.ts). */
export const CI_CLI_PERMS: Record<string, MethodRule> = {
  "ci.cli.check": "member",
  "ci.cli.gate": "review.view",
};
