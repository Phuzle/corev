import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { newWorkspace } from "../../src/config";
import { MattermostApi } from "../../src/integrations/chat/mattermost";
import type { Layer } from "../../src/policy/resolve";
import { rest } from "../../src/providers/github";
import { glPaged } from "../../src/providers/gitlab";
import { TenantStore } from "../../src/store/tenant";
import { clearTenant, setTenant } from "../../src/worker/context";
import { Endpoint } from "../../src/worker/rpc";
import { tempHome } from "../helpers";

// GitHub, GitLab and Mattermost go out under the instance's outbound policy (a host of 127.0.0.1
// is refused unless the instance allows private addresses), and the git host token only goes to
// the configured host, whatever a Link header says.

const fakeToken = () => ["glpat", "outbound", "test"].join("-");

let home: ReturnType<typeof tempHome>;
let store: TenantStore;
let instance: Layer["entries"] = {};

beforeAll(() => {
  home = tempHome("corev-outbound-");
  store = new TenantStore("acme", randomBytes(32));
  const main: Endpoint = new Endpoint((m) => {
    if (m.t !== "req") return;
    const result = m.method === "policy.upper" ? [{ name: "instance", entries: instance } satisfies Layer] : null;
    queueMicrotask(() => main.receive({ t: "res", id: m.id, ok: true, result }));
  }, "acme");
  setTenant({ id: "acme", store, hostCredentials: false, main, emit() {}, setBusy() {} });
});
afterAll(() => {
  clearTenant();
  store.close();
  home.done();
});

const realFetch = globalThis.fetch;
let seen: string[] = [];
afterEach(() => {
  globalThis.fetch = realFetch;
  seen = [];
  instance = {};
});
const fake = (answer: (url: string) => Response) => {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    seen.push(url);
    return answer(url);
  }) as typeof fetch;
};

/** The Enterprise default: no private addresses, no plain http. */
const strict = () => {
  instance = { "guardrails.outbound_allow_private": { value: false }, "guardrails.outbound_allow_http": { value: false } };
};

describe("private addresses", () => {
  test("a GitHub host of 127.0.0.1 is refused, and nothing is sent", async () => {
    strict();
    fake(() => Response.json({ login: "x" }));
    await expect(rest("127.0.0.1", fakeToken(), "GET", "/user")).rejects.toThrow(/127\.0\.0\.1 is a loopback address/);
    await expect(rest("169.254.169.254", fakeToken(), "GET", "/user")).rejects.toThrow(/cloud metadata/);
    expect(seen).toEqual([]);
  });

  test("a GitLab host of 10.0.0.5 is refused", async () => {
    strict();
    fake(() => Response.json([]));
    const w = newWorkspace("t", "t");
    w.gitlab = { ...w.gitlab, actor: "token", token: fakeToken(), host: "10.0.0.5" };
    await expect(glPaged(w, "/projects")).rejects.toThrow(/10\.0\.0\.5 is a private address/);
    expect(seen).toEqual([]);
  });

  test("the instance can allow a range, and then the host is reached", async () => {
    instance = { "guardrails.outbound_allow_private": { value: false }, "guardrails.outbound_private_ranges": { value: ["127.0.0.0/8"] } };
    fake(() => Response.json({ login: "x" }));
    expect(await rest("127.0.0.1", fakeToken(), "GET", "/user")).toEqual({ login: "x" });
    expect(seen).toEqual(["https://127.0.0.1/api/v3/user"]);
  });

  test("a Mattermost server on loopback is refused unless the instance allows it", async () => {
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ id: "bot", username: "corev" }) });
    try {
      const api = new MattermostApi(`http://127.0.0.1:${server.port}`, "a".repeat(26));
      strict();
      await expect(api.call("GET", "/users/me")).rejects.toThrow(/plain http isn't allowed|loopback/);
      instance = { "guardrails.outbound_allow_private": { value: true }, "guardrails.outbound_allow_http": { value: true } };
      expect(await api.call("GET", "/users/me")).toMatchObject({ username: "corev" });
    } finally {
      server.stop(true);
    }
  });
});

describe("Link headers", () => {
  test("GitLab: a next link to another origin never gets the token", async () => {
    fake((url) =>
      url.startsWith("https://gitlab.acme.dev/")
        ? Response.json([{ id: 1 }], { headers: { link: '<https://attacker.example/api/v4/projects?page=2>; rel="next"' } })
        : Response.json([{ id: 2 }]),
    );
    const w = newWorkspace("t", "t");
    w.gitlab = { ...w.gitlab, actor: "token", token: fakeToken(), host: "gitlab.acme.dev" };
    await expect(glPaged(w, "/projects?per_page=1")).rejects.toThrow("GitLab (gitlab.acme.dev) sent a link to https://attacker.example; corev only sends the token to https://gitlab.acme.dev");
    expect(seen).toEqual(["https://gitlab.acme.dev/api/v4/projects?per_page=1"]);
  });

  test("GitLab: a next link on the same host is followed", async () => {
    fake((url) => (url.endsWith("page=2") ? Response.json([{ id: 2 }]) : Response.json([{ id: 1 }], { headers: { link: '<https://gitlab.acme.dev/api/v4/projects?page=2>; rel="next"' } })));
    const w = newWorkspace("t", "t");
    w.gitlab = { ...w.gitlab, actor: "token", token: fakeToken(), host: "gitlab.acme.dev" };
    expect((await glPaged(w, "/projects")).rows).toEqual([{ id: 1 }, { id: 2 }]);
  });

  test("GitHub: a full URL off the configured host's API is refused before any request", async () => {
    fake(() => Response.json({}));
    await expect(rest("github.com", fakeToken(), "GET", "https://attacker.example/user")).rejects.toThrow("corev only sends the token to https://api.github.com");
    await expect(rest("ghe.acme.dev", fakeToken(), "GET", "https://api.github.com/user")).rejects.toThrow("corev only sends the token to https://ghe.acme.dev");
    expect(seen).toEqual([]);
  });
});
