import { afterAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { IntegrationStore } from "../../src/integrations/store";
import { TenantStore } from "../../src/store/tenant";
import { backgroundReasons, holdBackground, setBackgroundSender } from "../../src/worker/background";
import { tempHome } from "../helpers";

const home = tempHome("corev-integrations-");
const tenant = new TenantStore("acme", randomBytes(32));
afterAll(() => {
  tenant.close();
  home.done();
});

describe("integration store", () => {
  const s = new IntegrationStore(tenant);
  // A fake bot token, built at runtime so no secret-looking literal is committed.
  const TOKEN = ["xoxb", "1234", "fake"].join("-");

  test("a record lists which secrets are set, never their values", async () => {
    const r = await s.create("slack", { name: "Acme Slack", config: { channels: { C1: { repos: ["acme/web"] } } }, created_by: "ada" });
    await s.setSecret(r.id, "bot_token", TOKEN);
    await s.setSecret(r.id, "app_token", undefined); // undefined keeps (nothing set)
    const got = (await s.get(r.id))!;
    expect(got).toMatchObject({ kind: "slack", name: "Acme Slack", enabled: true, secrets: ["bot_token"], status: { state: "off" }, created_by: "ada" });
    expect(JSON.stringify(await s.list())).not.toContain(TOKEN);
    expect(await s.secret(r.id, "bot_token")).toBe(TOKEN);
  });

  test("update keeps what isn't patched; status doesn't count as a change; remove clears secrets", async () => {
    const [r] = await s.list("slack");
    const u = await s.update(r!.id, { enabled: false });
    expect(u).toMatchObject({ name: "Acme Slack", enabled: false, config: r!.config });
    await s.setStatus(r!.id, { state: "error", detail: "invalid_auth" });
    expect((await s.get(r!.id))!.updated_at).toBe(u.updated_at);
    expect((await s.get(r!.id))!.status).toMatchObject({ state: "error", detail: "invalid_auth" });
    await s.remove(r!.id);
    expect(await s.get(r!.id)).toBeUndefined();
    expect((await tenant.secretNames()).filter((n) => n.startsWith("integration:"))).toEqual([]);
    await expect(s.require(r!.id)).rejects.toThrow("no integration");
  });
});

describe("background duties", () => {
  test("held duties are reported to main only when they change", () => {
    const sent: string[][] = [];
    setBackgroundSender((r) => sent.push(r));
    holdBackground("triggers.poll", true);
    holdBackground("triggers.poll", true);
    holdBackground("integration:slack-1", true);
    holdBackground("triggers.poll", false);
    expect(sent).toEqual([[], ["triggers.poll"], ["triggers.poll", "integration:slack-1"], ["integration:slack-1"]]);
    expect(backgroundReasons()).toEqual(["integration:slack-1"]);
    holdBackground("integration:slack-1", false);
  });
});
