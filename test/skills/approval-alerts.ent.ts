import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { enterprise, type TestUser } from "../enterprise/orgs-helpers";
import { makeZip } from "./zip-fixture";

// Enterprise: a member's source or skill that waits for approval reaches the admins' channel once,
// through the API, a real worker and a webhook receiver in this process. An admin's own doesn't.
// Run by approval-alerts.test.ts.

const secret = ["fake", "source", "token"].join("-");

describe("approval alerts through the API", () => {
  let e: Awaited<ReturnType<typeof enterprise>>;
  let owner: TestUser, maint: TestUser, viewer: TestUser;
  let ws = "";
  const hits: { type: string; body: string }[] = [];
  let receiver: ReturnType<typeof Bun.serve>;
  const req = (as: TestUser, method: string, path: string, body?: unknown) => e.req(method, `/api/w/${ws}${path}`, { as, body });
  const waitFor = async (n: number) => {
    for (let i = 0; i < 200 && hits.length < n; i++) await Bun.sleep(25);
    expect(hits).toHaveLength(n);
    return hits[n - 1];
  };
  // Nothing listens there: a source that may be read fails at once.
  const source = (name: string, over: object = {}) => ({ name, type: "server", url: "https://127.0.0.1:9/index.json", auth: "bearer", secret, ...over });

  beforeAll(async () => {
    receiver = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(r) {
        const body = await r.text();
        hits.push({ type: JSON.parse(body).type, body });
        return new Response("ok");
      },
    });
    e = await enterprise();
    const root = await e.user("root@corp.dev", { admin: true });
    owner = await e.user("olivia@acme.dev");
    maint = await e.user("max@acme.dev");
    viewer = await e.user("val@acme.dev");
    ws = await e.org(root, "Acme", owner);
    await e.join(ws, maint, "maintainer");
    await e.join(ws, viewer, "viewer");
    for (const key of ["guardrails.outbound_allow_private", "guardrails.outbound_allow_http"]) expect((await e.req("PUT", `/api/instance/policy/${key}`, { as: root, body: { value: true } })).status).toBe(200);
    const ch = await req(owner, "POST", "/alerts/channels", { type: "webhook", name: "Admins", config: { url: `http://127.0.0.1:${receiver.port}/hook`, secret: ["whsec", "0123456789abcdef0123"].join("_") } });
    expect(ch.status).toBe(201);
    expect((await req(owner, "POST", "/alerts/subscriptions", { channel_id: ch.body.id, events: ["agents.skill.needs_approval"] })).status).toBe(201);
  });
  afterAll(async () => {
    receiver.stop(true);
    await e.close();
  });

  test("Enterprise raises the event", async () => {
    const { body } = await req(owner, "GET", "/alerts/catalog");
    expect(body.events.find((x: any) => x.type === "agents.skill.needs_approval")).toMatchObject({ raised: true, group: "agents" });
  });

  test("a member's source: one alert with who, what and where to approve it, and no secret", async () => {
    const add = await req(maint, "POST", "/skill-sources", source("acme"));
    expect(add.body.source).toMatchObject({ approved: false });
    const hit = await waitFor(1);
    const sent = JSON.parse(hit.body);
    expect(sent.type).toBe("agents.skill.needs_approval");
    expect(hit.body).toContain("acme");
    expect(hit.body).toContain("max");
    expect(hit.body).toContain(`/w/${ws}/skills?tab=market&view=sources`);
    expect(hit.body).not.toContain(secret);
    expect(hit.body).not.toContain("index.json");

    // Approved, then moved by the member: it waits again, and the admins hear of it once more.
    const id = add.body.source.id;
    expect((await req(owner, "POST", `/skill-sources/${id}/approve`, { seen: { url: add.body.source.url } })).body).toMatchObject({ approved: true });
    expect((await req(viewer, "PUT", `/skill-sources/${id}`, source("acme"))).status).toBe(403);
    const moved = source("acme", { url: "https://127.0.0.1:19/index.json" });
    expect((await req(maint, "PUT", `/skill-sources/${id}`, { ...moved, secret: undefined })).status).toBe(400);
    expect((await req(maint, "PUT", `/skill-sources/${id}`, moved)).body.source).toMatchObject({ approved: false, allowed: false });
    await waitFor(2);
    expect((await req(owner, "POST", `/skill-sources/${id}/approve`, { seen: { url: add.body.source.url } })).status).toBe(409);
  });

  test("a member's imported skill waits and is told once; an admin's own isn't", async () => {
    const data = Buffer.from(makeZip([{ name: "pii-fields/SKILL.md", data: "---\nname: pii-fields\ndescription: Personal data.\n---\nCheck it.\n" }])).toString("base64");
    const zip = { kind: "zip", data, label: "pii.zip" };
    const { pin } = (await req(maint, "POST", "/skill-imports/preview", zip)).body;
    expect((await req(maint, "POST", "/skill-imports/save", { ...zip, pin, names: ["pii-fields"] })).status).toBe(200);
    expect((await waitFor(3)).body).toContain(`/w/${ws}/skills?state=approval`);
    expect((await req(maint, "POST", "/skill-imports/save", { ...zip, pin, names: ["pii-fields"], replace: ["pii-fields"] })).status).toBe(200);
    expect((await req(owner, "POST", "/skill-sources", source("ours"))).body.source).toMatchObject({ approved: true });
    expect((await req(owner, "POST", "/skill-imports/save", { ...zip, pin, names: ["pii-fields"], replace: ["pii-fields"] })).status).toBe(200);
    // Something that does alert marks the end of the queue.
    await req(maint, "POST", "/skill-sources", source("last"));
    expect((await waitFor(4)).body).toContain("last");
  });
});
