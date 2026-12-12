import { DiscordError, type DiscordRest } from "./discord-api";

// Discord's Gateway (v10, JSON) over Bun's WebSocket: no public URL needed.
//   1. GET /gateway/bot gives the wss:// URL (and how many sessions may start).
//   2. The gateway says Hello (op 10) with a heartbeat interval; corev heartbeats (op 1)
//      with the last sequence number and expects an ACK (op 11) before the next one, or
//      the connection is a zombie: close it and resume.
//   3. Identify (op 2) with the intents corev needs, or Resume (op 6) a dropped session
//      at its resume_gateway_url with the session id and last sequence.
//   4. Dispatches (op 0) carry events: READY, RESUMED, MESSAGE_CREATE, INTERACTION_CREATE.
//   5. Reconnect (op 7): close and resume. Invalid Session (op 9): resume if it says so,
//      else identify again after 1–5 s.
// Close codes 4004 (bad token) and 4010–4014 (shard, version, intents) stop the loop with
// an error status; anything else reconnects with exponential backoff and jitter.

/** GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES. Message content isn't needed: Discord
 *  always sends the content of messages that mention the bot, and of DMs. */
export const DISCORD_INTENTS = (1 << 0) | (1 << 9) | (1 << 12);

const FATAL_CLOSE: Record<number, string> = {
  4004: "Discord refused the bot token",
  4010: "invalid shard",
  4011: "sharding is required: corev's bot is in too many servers for one connection",
  4012: "invalid gateway version",
  4013: "invalid intents",
  4014: "the bot asked for intents it isn't allowed (Developer Portal → Bot → Privileged Gateway Intents)",
};
/** These close codes end the session: identify anew instead of resuming. */
const NEW_SESSION = new Set([4007, 4009]);

export type GatewayState = { state: "connecting" | "connected" | "error"; detail?: string };

export interface GatewayOptions {
  token: string;
  rest: DiscordRest;
  /** Only Discord's own gateway hosts unless talking to a fake Discord (dev). */
  allowAnyUrl?: boolean;
  onDispatch(type: string, data: any): void | Promise<void>;
  onStatus(s: GatewayState): void;
  minBackoffMs?: number;
  maxBackoffMs?: number;
  helloTimeoutMs?: number;
}

type Closed = { reason: string; fatal?: boolean; now?: boolean };

export class DiscordGateway {
  private stopped = false;
  private ws: WebSocket | null = null;
  private loop: Promise<void> | null = null;
  private wake: (() => void) | null = null;
  private session: { id: string; resumeUrl: string } | null = null;
  private seq: number | null = null;
  /** Connections made so far, and how many were resumes (tests). */
  connections = 0;
  resumes = 0;
  /** The bot's own user and application, from READY. */
  self: { id: string; username: string; application?: string } | null = null;

  constructor(private o: GatewayOptions) {}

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

  /** For tests: drop the socket without a clean close, as a network failure would. */
  drop() {
    try {
      this.ws?.close(4900, "dropped");
    } catch {}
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

  private checkUrl(raw: unknown): string {
    if (typeof raw !== "string") throw new Error("Discord gave no gateway URL");
    const u = new URL(raw);
    if (this.o.allowAnyUrl) {
      if (u.protocol !== "ws:" && u.protocol !== "wss:") throw new Error("bad gateway URL");
    } else if (u.protocol !== "wss:" || !(u.hostname === "discord.gg" || u.hostname.endsWith(".discord.gg") || u.hostname.endsWith(".discord.com"))) {
      throw new Error(`unexpected gateway host ${u.hostname}`);
    }
    const q = new URL(raw);
    q.searchParams.set("v", "10");
    q.searchParams.set("encoding", "json");
    return q.toString();
  }

  private async run() {
    let attempt = 0;
    while (!this.stopped) {
      let closed: Closed;
      try {
        let url: string;
        if (this.session) url = this.checkUrl(this.session.resumeUrl);
        else {
          const g = await this.o.rest.call<{ url: string; session_start_limit?: { remaining: number; reset_after: number } }>("GET", "/gateway/bot");
          const lim = g.session_start_limit;
          if (lim && lim.remaining <= 0) {
            closed = { reason: `Discord's daily session starts are used up: retrying in ${Math.ceil(lim.reset_after / 60_000)} min` };
            this.o.onStatus({ state: "connecting", detail: closed.reason });
            await this.sleep(Math.min(lim.reset_after, 3600_000));
            continue;
          }
          url = this.checkUrl(g.url);
        }
        if (this.stopped) break;
        closed = await this.connect(url, () => (attempt = 0));
      } catch (e) {
        closed = e instanceof DiscordError && e.fatal ? { reason: e.message, fatal: true } : { reason: (e as Error).message };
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

  private connect(url: string, ready: () => void): Promise<Closed> {
    return new Promise<Closed>((resolve) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      this.connections++;
      let result: Closed = { reason: "the gateway closed" };
      let settled = false;
      let beat: ReturnType<typeof setTimeout> | null = null;
      let acked = true;
      const send = (op: number, d: unknown) => {
        try {
          ws.send(JSON.stringify({ op, d }));
        } catch {}
      };
      const close = (code: number, why: string) => {
        try {
          ws.close(code, why);
        } catch {}
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(helloTimer);
        if (beat) clearTimeout(beat);
        if (this.ws === ws) this.ws = null;
        resolve(result);
      };
      const helloTimer = setTimeout(() => {
        result = { reason: "Discord didn't say hello" };
        close(4900, "no hello");
        finish();
      }, this.o.helloTimeoutMs ?? 30_000);
      const heartbeat = (interval: number, first: boolean) => {
        beat = setTimeout(
          () => {
            if (!acked) {
              // No ACK since the last beat: a zombie connection. Resume on a new one.
              result = { reason: "Discord stopped answering heartbeats", now: true };
              close(4900, "zombie");
              finish();
              return;
            }
            acked = false;
            send(1, this.seq);
            heartbeat(interval, false);
          },
          first ? Math.round(interval * Math.random()) : interval,
        );
      };
      ws.onmessage = (ev) => {
        let m: any;
        try {
          m = JSON.parse(typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer));
        } catch {
          return;
        }
        if (!m || typeof m !== "object") return;
        if (typeof m.s === "number") this.seq = m.s;
        switch (m.op) {
          case 10: {
            clearTimeout(helloTimer);
            const interval = Math.max(1000, Number(m.d?.heartbeat_interval) || 41_250);
            heartbeat(interval, true);
            if (this.session && this.seq !== null) {
              this.resumes++;
              send(6, { token: this.o.token, session_id: this.session.id, seq: this.seq });
            } else {
              this.session = null;
              send(2, { token: this.o.token, intents: DISCORD_INTENTS, properties: { os: process.platform, browser: "corev", device: "corev" } });
            }
            return;
          }
          case 11:
            acked = true;
            return;
          case 1:
            send(1, this.seq);
            return;
          case 7:
            result = { reason: "Discord asked to reconnect", now: true };
            close(4900, "reconnect");
            finish();
            return;
          case 9: {
            const resumable = m.d === true;
            if (!resumable) {
              this.session = null;
              this.seq = null;
            }
            // Discord asks for a pause of 1–5 s before identifying again.
            result = { reason: resumable ? "session invalid, resuming" : "session invalid, starting a new one", now: resumable };
            if (!resumable) setTimeout(() => close(4900, "invalid session"), 1000 + Math.random() * 4000);
            else close(4900, "invalid session");
            return;
          }
          case 0: {
            if (m.t === "READY") {
              this.session = { id: String(m.d?.session_id ?? ""), resumeUrl: String(m.d?.resume_gateway_url ?? url) };
              this.self = { id: String(m.d?.user?.id ?? ""), username: String(m.d?.user?.username ?? "corev"), ...(m.d?.application?.id ? { application: String(m.d.application.id) } : {}) };
              ready();
              this.o.onStatus({ state: "connected" });
            } else if (m.t === "RESUMED") {
              ready();
              this.o.onStatus({ state: "connected" });
            }
            Promise.resolve()
              .then(() => this.o.onDispatch(String(m.t), m.d))
              .catch((e) => console.error("[discord] handling an event:", (e as Error).message));
            return;
          }
        }
      };
      ws.onerror = () => {
        if (result.reason === "the gateway closed") result = { reason: "the gateway connection failed" };
      };
      ws.onclose = (ev) => {
        if (FATAL_CLOSE[ev.code]) result = { reason: FATAL_CLOSE[ev.code]!, fatal: true };
        else if (NEW_SESSION.has(ev.code)) {
          this.session = null;
          this.seq = null;
          result = { reason: `the session ended (${ev.code})`, now: true };
        } else if (!settled && result.reason === "the gateway closed" && ev.code !== 1000) result = { reason: `the gateway closed (${ev.code}${ev.reason ? ` ${ev.reason}` : ""})` };
        finish();
      };
    });
  }
}
