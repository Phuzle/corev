import { accountOf, disconnect, finishConnect, startConnect } from "../accounts/github";
import { type Person, personOf } from "../accounts/person";
import { recentActs } from "../prs/act";
import { forgetPrivate } from "../review";
import type { GitAccountsResponse } from "../shared/accounts";
import { type ApiArea, str } from "./types";

// A person's own git accounts (T-21). Every method works on the caller's own and nobody else's:
// there is no id to pass.

export const accounts: ApiArea = {
  routes(app, call) {
    const at = "/api/w/:ws/me/git-accounts";
    app.get(at, async (c) => c.json(await call(c, "accounts.list")));
    // Connecting starts and ends in src/server.ts: both need the address people open corev at.
    app.delete(`${at}/github`, async (c) => c.json(await call(c, "accounts.github.disconnect", {}, 60_000)));
  },

  handlers: () => ({
    "accounts.list": async (p): Promise<GitAccountsResponse> => {
      const me = personOf(p, "see your git accounts");
      return { accounts: [await accountOf(me)], recent: await recentActs(me) };
    },
    "accounts.github.connect": (p) => startConnect(personOf(p, "connect your GitHub account"), str(p.origin)),
    "accounts.github.finish": (p) => finishConnect(personOf(p, "connect your GitHub account"), str(p.state), str(p.code), str(p.error)),
    "accounts.github.disconnect": async (p) => ({ ok: await disconnect(personOf(p, "disconnect your GitHub account")) }),
    /** Main calls this when someone leaves the org: their account and private reviews go with them. */
    "accounts.forget": async (p) => {
      const gone: Person = { id: str(p.user), name: "" };
      await forgetPrivate(gone.id);
      return { ok: await disconnect(gone, str(p.by) || "corev") };
    },
  }),
};
