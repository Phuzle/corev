import { describe, expect, test } from "bun:test";
import { replay } from "./replay";

// The provider tests lean on replay() to catch a wrong request; make sure it does.
describe("replay harness", () => {
  const failsDone = (r: ReturnType<typeof replay>) => {
    let failed = false;
    try {
      r.done();
    } catch {
      failed = true;
    }
    return failed;
  };
  const init = (auth: string, body?: unknown): RequestInit => ({
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: auth },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(1000),
  });

  test("passes on the exact request", async () => {
    const r = replay([{ method: "POST", url: "https://h/x", body: { a: 1 }, json: { ok: true } }], "token t");
    expect(await (await r.fetch("https://h/x", init("token t", { a: 1 }))).json()).toEqual({ ok: true });
    expect(failsDone(r)).toBe(false);
  });

  test("fails on a wrong auth header, body, URL, missing signal or unused route", async () => {
    let r = replay([{ url: "https://h/x", json: {} }], "token t");
    await r.fetch("https://h/x", init("token other"));
    expect(failsDone(r)).toBe(true);

    r = replay([{ method: "POST", url: "https://h/x", body: { a: 1 }, json: {} }], "token t");
    await r.fetch("https://h/x", init("token t", { a: 1, approve: true }));
    expect(failsDone(r)).toBe(true);

    r = replay([{ url: "https://h/x", json: {} }], "token t");
    expect((await r.fetch("https://h/y", init("token t"))).status).toBe(599);
    expect(failsDone(r)).toBe(true);

    r = replay([{ url: "https://h/x", json: {} }], "token t");
    await r.fetch("https://h/x", { headers: { Authorization: "token t" } });
    expect(failsDone(r)).toBe(true);

    r = replay([{ url: "https://h/x", json: {} }], "token t");
    expect(failsDone(r)).toBe(true);
  });
});
