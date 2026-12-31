import http from "node:http";

// One request to another replica. node:http, because fetch would send it through HTTP_PROXY.

/** The connection was never made, so the other replica did nothing: safe to try elsewhere. */
export class NotSent extends Error {}
/** It couldn't open the message. Anyone on the network can answer this, so it alone proves nothing. */
export class Refused extends Error {}

const UNSENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "EHOSTDOWN", "EADDRNOTAVAIL"]);

/** The header with the sealed head of a message (./wire.ts). */
export const HEAD = "x-corev-replica";

/** Longest reply read into memory. */
const MAX = 128 * 1024 * 1024;

/** Posts `body` and returns the reply. With `onLine`, hands over each line as it comes and returns "" at the end. */
export function post(url: string, { head, body }: { head: string; body: string }, o: { signal: AbortSignal; onLine?: (line: string) => void }): Promise<string> {
  return new Promise((resolve, reject) => {
    if (o.signal.aborted) return reject(new Error("stopped"));
    const req = http.request(url, { method: "POST", agent: false, headers: { "content-type": "text/plain", "content-length": Buffer.byteLength(body), [HEAD]: head } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return fail(res.statusCode === 401 ? new Refused("it couldn't open the message") : new Error(`it answered ${res.statusCode}`));
      }
      let buf = "";
      res.setEncoding("utf8");
      res.on("data", (d: string) => {
        if (over) return;
        buf += d;
        if (buf.length > MAX) return fail(new Error("its answer is too long"));
        if (!o.onLine) return;
        const lines = buf.split("\n");
        buf = lines.pop()!;
        try {
          for (const l of lines) if (l) o.onLine(l);
        } catch (e) {
          // Not from the replica it should be, or changed on the way.
          fail(e as Error);
        }
      });
      res.on("end", () => finish(() => resolve(o.onLine ? "" : buf)));
      res.on("close", () => fail(new Error("the connection closed early")));
      res.on("error", fail);
    });
    const stop = () => fail(new Error("stopped waiting for it"));
    let over = false;
    const finish = (then: () => void) => {
      if (over) return;
      over = true;
      o.signal.removeEventListener("abort", stop);
      then();
    };
    const fail = (e: Error) =>
      finish(() => {
        req.destroy();
        reject(UNSENT.has((e as { code?: string }).code ?? "") ? new NotSent(e.message) : e);
      });
    o.signal.addEventListener("abort", stop);
    req.on("error", fail);
    req.end(body);
  });
}
