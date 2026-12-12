import { checkSocketUrl, SlackError, slackCall } from "./api";

// Slack Socket Mode over Bun's WebSocket: no public URL, so it works on a laptop.
//   1. apps.connections.open with the app-level token (xapp-…) gives a one-time wss:// URL.
//   2. Slack says {"type":"hello"} once the socket is ready.
//   3. Every event arrives in an envelope ({ envelope_id, type, payload }); corev acks it
//      at once ({ envelope_id }), or Slack retries it, then handles it.
//   4. {"type":"disconnect"} means "reconnect now" (refresh_requested, warning), or that
//      Socket Mode was turned off for the app (link_disabled: stop).
// A socket that closes otherwise is reopened with exponential backoff and jitter; a token
// Slack refuses (invalid_auth, revoked…) stops the loop with an error status instead.

export type SocketState = { state: "connecting" | "connected" | "error"; detail?: string };

export interface SocketOptions {
  appToken: string;
  /** The Web API base (slack.com, or a fake Slack in dev). */
  base: string;
  /** An envelope that carries work; already acked. */
  onEnvelope(type: string, payload: any, envelope: { retry_attempt?: number }): void | Promise<void>;
  onStatus(s: SocketState): void;
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** How long to wait for "hello" after the socket opens. */
  helloTimeoutMs?: number;
}

type Closed = { reason: string; now?: boolean; fatal?: boolean };

export class SocketMode {
  private stopped = false;
  private ws: WebSocket | null = null;
  private wake: (() => void) | null = null;
  private loop: Promise<void> | null = null;
  /** Connections made so far (tests watch reconnects). */
  connections = 0;

  constructor(private o: SocketOptions) {}

  start() {
    this.loop ??= this.run();
  }

  async stop() {
    this.stopped = true;
    this.wake?.();
    try {
      this.ws?.close(1000, "corev stopping");
    } catch {}
    await this.loop?.catch(() => {});
  }

  private backoff(attempt: number) {
    const min = this.o.minBackoffMs ?? 1000;
    const max = this.o.maxBackoffMs ?? 60_000;
    const exp = Math.min(max, min * 2 ** Math.min(attempt, 16));
    return Math.round(exp / 2 + Math.random() * (exp / 2));
  }

  private sleep(ms: number) {
    return new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        this.wake = null;
        resolve();
      }, ms);
      this.wake = () => {
        clearTimeout(t);
        this.wake = null;
        resolve();
      };
    });
  }

  private async run() {
    let attempt = 0;
    while (!this.stopped) {
      let closed: Closed;
      try {
        const opened = await slackCall<{ url: string }>("apps.connections.open", this.o.appToken, {}, { base: this.o.base });
        const url = checkSocketUrl(opened.url, this.o.base);
        if (this.stopped) break;
        closed = await this.connect(url, () => (attempt = 0));
      } catch (e) {
        closed = e instanceof SlackError && e.fatal ? { reason: e.message, fatal: true } : { reason: (e as Error).message };
      }
      if (this.stopped) break;
      if (closed.fatal) {
        this.o.onStatus({ state: "error", detail: closed.reason });
        return;
      }
      const wait = closed.now ? 0 : this.backoff(attempt++);
      this.o.onStatus({ state: "connecting", detail: wait ? `reconnecting in ${Math.max(1, Math.round(wait / 1000))} s: ${closed.reason}` : `reconnecting: ${closed.reason}` });
      if (wait) await this.sleep(wait);
    }
  }

  /** One socket, until it closes. `ready` runs on hello. */
  private connect(url: string, ready: () => void): Promise<Closed> {
    return new Promise<Closed>((resolve) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      this.connections++;
      let result: Closed = { reason: "the socket closed" };
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(helloTimer);
        if (this.ws === ws) this.ws = null;
        resolve(result);
      };
      const helloTimer = setTimeout(() => {
        result = { reason: "Slack didn't say hello" };
        try {
          ws.close(4000, "no hello");
        } catch {}
        finish();
      }, this.o.helloTimeoutMs ?? 30_000);
      ws.onmessage = (ev) => {
        let m: any;
        try {
          m = JSON.parse(typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer));
        } catch {
          return;
        }
        if (!m || typeof m !== "object") return;
        if (m.type === "hello") {
          clearTimeout(helloTimer);
          ready();
          this.o.onStatus({ state: "connected", detail: m.connection_info?.app_id ? `socket open (app ${m.connection_info.app_id})` : "socket open" });
          return;
        }
        if (m.type === "disconnect") {
          result = m.reason === "link_disabled" ? { reason: "Socket Mode is turned off for this Slack app", fatal: true } : { reason: `Slack asked to reconnect (${String(m.reason ?? "no reason")})`, now: true };
          try {
            ws.close(1000, "reconnecting");
          } catch {}
          finish();
          return;
        }
        if (typeof m.envelope_id === "string") {
          // Ack first: Slack retries anything not acked within 3 seconds.
          try {
            ws.send(JSON.stringify({ envelope_id: m.envelope_id }));
          } catch {}
          Promise.resolve()
            .then(() => this.o.onEnvelope(String(m.type), m.payload, { retry_attempt: m.retry_attempt }))
            .catch((e) => console.error("[slack] handling an event:", (e as Error).message));
        }
      };
      ws.onerror = () => {
        result = { reason: "the socket failed" };
      };
      ws.onclose = (ev) => {
        if (!settled && ev.code !== 1000 && result.reason === "the socket closed") result = { reason: `the socket closed (${ev.code}${ev.reason ? ` ${ev.reason}` : ""})` };
        finish();
      };
    });
  }
}
