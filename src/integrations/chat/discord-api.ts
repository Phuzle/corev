// Discord's REST API (v10) over fetch, with its rate limits: each response says how many
// calls are left in its bucket (X-RateLimit-Remaining / -Reset-After); corev waits for the
// reset before the next call to that route when none are left, and a 429 is retried
// after `retry_after` (twice at most, 30 s at most each).

export const DISCORD_API = "https://discord.com/api/v10";

export class DiscordError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | null,
    readonly route: string,
    detail: string,
  ) {
    super(`${route}: ${detail}`);
  }
  /** The token or the app's setup must change: retrying won't help. */
  get fatal() {
    return this.status === 401;
  }
}

const HINTS: Record<number, string> = {
  10003: "unknown channel",
  50001: "the bot can't see that channel: add it to the channel (or give it View Channel)",
  50013: "the bot lacks a permission there (Send Messages, Embed Links, Read Message History)",
  50007: "can't DM that user (they block DMs from server members)",
  40060: "the interaction was already answered",
  10062: "the interaction expired (answer within 3 s)",
};

export class DiscordRest {
  /** route key → when calls may resume (epoch ms). */
  private holds = new Map<string, number>();
  private globalUntil = 0;

  constructor(
    private token: string,
    readonly base = DISCORD_API,
  ) {}

  /** The bucket a route shares: its major parameter (channel, webhook) keeps its id. */
  private routeKey(method: string, path: string) {
    return `${method} ${path.replace(/\/(\d{15,22})/g, (m, id, off) => (path.slice(0, off).match(/\/(channels|webhooks|guilds|interactions)$/) ? m : "/:id"))}`;
  }

  async call<T = any>(method: string, path: string, body?: unknown, opts: { auth?: boolean } = {}): Promise<T> {
    const key = this.routeKey(method, path);
    for (let attempt = 0; ; attempt++) {
      const wait = Math.max(this.globalUntil, this.holds.get(key) ?? 0) - Date.now();
      if (wait > 0) await Bun.sleep(Math.min(wait, 30_000));
      const res = await fetch(`${this.base}${path}`, {
        method,
        headers: {
          ...(opts.auth === false ? {} : { authorization: `Bot ${this.token}` }),
          "user-agent": "DiscordBot (https://corev.dev, 1)",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const remaining = res.headers.get("x-ratelimit-remaining");
      const resetAfter = Number(res.headers.get("x-ratelimit-reset-after"));
      if (remaining === "0" && Number.isFinite(resetAfter)) this.holds.set(key, Date.now() + resetAfter * 1000);
      if (this.holds.size > 500) this.holds.delete(this.holds.keys().next().value!);
      if (res.status === 429) {
        const b = (await res.json().catch(() => ({}))) as { retry_after?: number; global?: boolean };
        const after = Math.min(30, Math.max(0.05, Number(b.retry_after ?? res.headers.get("retry-after") ?? 1)));
        if (b.global || res.headers.get("x-ratelimit-global")) this.globalUntil = Date.now() + after * 1000;
        else this.holds.set(key, Date.now() + after * 1000);
        if (attempt >= 2) throw new DiscordError(429, null, key, "Discord is rate-limiting corev");
        continue;
      }
      if (res.status === 204) return undefined as T;
      const data = (await res.json().catch(() => null)) as any;
      if (!res.ok) {
        const code = typeof data?.code === "number" ? data.code : null;
        const detail = res.status === 401 ? "Discord refused the bot token" : (code !== null && HINTS[code]) || (typeof data?.message === "string" ? data.message : `HTTP ${res.status}`);
        throw new DiscordError(res.status, code, key, detail);
      }
      return data as T;
    }
  }
}
