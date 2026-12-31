import { afterAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { HEAD, post } from "../../src/cluster/transport";
import { openReply, Requests, sealReply, sealRequest } from "../../src/cluster/wire";

// What replicas say to each other, without a database.

const key = randomBytes(32);

test("a request opens once, on the replica it is for, with the body it was sent with", () => {
  const m = sealRequest(key, "a", { op: "call", tenant: "t", method: "x" });
  expect(() => new Requests(key, "b").head(m.head)).toThrow();
  expect(() => new Requests(randomBytes(32), "a").head(m.head)).toThrow();
  const a = new Requests(key, "a");
  const { id, size } = a.head(m.head);
  expect(size).toBe(Buffer.byteLength(m.body));
  expect(a.body(id, m.body)).toMatchObject({ method: "x" });
  expect(() => a.head(m.head)).toThrow("sent before");
  const other = sealRequest(key, "a", { op: "stop", tenant: "t" });
  expect(() => a.body(id, other.body)).toThrow();
  for (const bad of ["", "{}", "v1.x.y.z"]) expect(() => a.head(bad)).toThrow();
});

const id = "f".repeat(32);
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (r) => {
    expect(r.headers.get(HEAD)).toBe("h");
    const lines = [sealReply(key, id, 1, 0), new URL(r.url).pathname === "/bad" ? "not sealed" : sealReply(key, id, 2, 1), sealReply(key, id, 3, 2)];
    return new Response(`${lines.join("\n")}\n`);
  },
});
afterAll(() => void server.stop(true));

test("a stream with a line that isn't the replica's ends the stream, not the process", async () => {
  const read = async (path: string) => {
    const got: number[] = [];
    let n = 0;
    const end = await post(`http://127.0.0.1:${server.port}${path}`, { head: "h", body: "b" }, { signal: new AbortController().signal, onLine: (l) => got.push(openReply<number>(key, id, l, n++)) }).then(() => "ended", () => "failed");
    return { got, end };
  };
  expect(await read("/good")).toEqual({ got: [1, 2, 3], end: "ended" });
  expect(await read("/bad")).toEqual({ got: [1], end: "failed" });
});
