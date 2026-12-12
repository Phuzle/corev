import { randomBytes, randomUUID } from "node:crypto";
import { signJwt, type TestKey, testKey } from "./bots-helpers";

// A fake Microsoft Teams on loopback: Bot Framework's OpenID metadata and signing keys,
// the Entra token endpoint (client credentials), and a Bot Connector (the serviceUrl)
// that records the bot's replies and edits. `activity()` builds what Teams would POST to
// the bot, and `token()` signs it with the fake Bot Framework key. Every key, secret and
// id is made at runtime.

export const TEAMS_APP_ID = randomUUID();
export const TEAMS_TENANT = randomUUID();
export const TEAMS_SECRET = randomBytes(24).toString("base64url");

export interface TeamsSent {
  id: string;
  conversation: string;
  replyTo?: string;
  body: any;
  edits: any[];
}

export async function fakeTeams(o: { members?: Record<string, { email?: string; upn?: string; aad: string }> } = {}) {
  const key = testKey("bf-1", { endorsements: ["msteams", "webchat"] });
  const state = { tokens: 0, metadata: 0, badSecret: false };
  const sent: TeamsSent[] = [];
  const conversations: { body: any; id: string }[] = [];
  let n = 0;
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req): Promise<Response> {
      const url = new URL(req.url);
      const p = url.pathname;
      if (p === "/v1/.well-known/openidconfiguration") {
        state.metadata++;
        return json({ issuer: "https://api.botframework.com", jwks_uri: `${base}/v1/.well-known/keys`, id_token_signing_alg_values_supported: ["RS256"] });
      }
      if (p === "/v1/.well-known/keys") return json({ keys: [key.jwk] });
      if (/^\/[^/]+\/oauth2\/v2\.0\/token$/.test(p)) {
        const f = new URLSearchParams(await req.text());
        if (state.badSecret || f.get("client_id") !== TEAMS_APP_ID || f.get("client_secret") !== TEAMS_SECRET) return json({ error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided." }, 401);
        state.tokens++;
        return json({ token_type: "Bearer", expires_in: 3599, access_token: `bf-access-${randomBytes(8).toString("hex")}` });
      }
      // The Bot Connector.
      if (!req.headers.get("authorization")?.startsWith("Bearer bf-access-")) return json({ error: { code: "Unauthorized", message: "Authorization has been denied" } }, 401);
      const body: any = req.method === "GET" ? null : await req.json().catch(() => null);
      if (p === "/v3/conversations" && req.method === "POST") {
        const id = `a:1on1-${++n}`;
        conversations.push({ body, id });
        return json({ id });
      }
      const mem = /^\/v3\/conversations\/([^/]+)\/members\/([^/]+)$/.exec(p);
      if (mem) {
        const who = Object.entries(o.members ?? {}).find(([teamsId]) => teamsId === decodeURIComponent(mem[2]!));
        if (!who) return json({ error: { code: "MemberNotFoundInConversation" } }, 404);
        return json({ id: who[0], aadObjectId: who[1].aad, email: who[1].email, userPrincipalName: who[1].upn, tenantId: TEAMS_TENANT });
      }
      const act = /^\/v3\/conversations\/([^/]+)\/activities(?:\/([^/]+))?$/.exec(p);
      if (act) {
        const conv = decodeURIComponent(act[1]!);
        if (req.method === "POST") {
          const id = `${Date.now()}${++n}`;
          sent.push({ id, conversation: conv, ...(act[2] ? { replyTo: decodeURIComponent(act[2]) } : {}), body, edits: [] });
          return json({ id });
        }
        if (req.method === "PUT" && act[2]) {
          const m = sent.find((x) => x.id === decodeURIComponent(act[2]!));
          if (!m) return json({ error: { code: "NotFound" } }, 404);
          m.edits.push(body);
          return json({ id: m.id });
        }
      }
      return json({ error: { code: "NotFound", message: p } }, 404);
    },
  });
  const base: string = `http://127.0.0.1:${server.port}`;

  let actN = 0;
  return {
    base,
    key,
    state,
    sent,
    conversations,
    /** A Bot Framework token for an activity from `serviceUrl` (signed by the fake key unless `with` says otherwise). */
    token(claims: Record<string, unknown> = {}, signer: TestKey = key) {
      return signJwt(signer, { iss: "https://api.botframework.com", aud: TEAMS_APP_ID, serviceurl: `${base}/`, ...claims });
    },
    /** What Teams posts for a message to the bot: in a channel (mentioning it) or a 1:1 chat. */
    activity(o: { from: string; aad: string; name?: string; text?: string; channel?: boolean; value?: unknown; id?: string; tenant?: string; replyToId?: string }) {
      const conv = o.channel === false ? { id: `a:personal-${o.aad}`, conversationType: "personal", tenantId: o.tenant ?? TEAMS_TENANT } : { id: "19:general@thread.tacv2;messageid=1700000000000", conversationType: "channel", isGroup: true, tenantId: o.tenant ?? TEAMS_TENANT };
      return {
        type: "message",
        id: o.id ?? `${1700000000100 + ++actN}`,
        timestamp: new Date().toISOString(),
        serviceUrl: `${base}/`,
        channelId: "msteams",
        from: { id: o.from, name: o.name ?? "Ada", aadObjectId: o.aad },
        conversation: conv,
        recipient: { id: `28:${TEAMS_APP_ID}`, name: "corev" },
        text: o.text === undefined ? undefined : o.channel === false ? o.text : `<at>corev</at> ${o.text}`,
        textFormat: "plain",
        ...(o.value ? { value: o.value } : {}),
        ...(o.replyToId ? { replyToId: o.replyToId } : {}),
        channelData: { tenant: { id: o.tenant ?? TEAMS_TENANT }, ...(o.channel === false ? {} : { teamsChannelId: "19:general@thread.tacv2", teamsTeamId: "19:team@thread.tacv2" }) },
        ...(o.channel === false ? {} : { entities: [{ type: "mention", text: "<at>corev</at>", mentioned: { id: `28:${TEAMS_APP_ID}`, name: "corev" } }] }),
      };
    },
    view: (m: TeamsSent) => m.edits.at(-1) ?? m.body,
    close: () => server.stop(true),
  };
}

export type FakeTeams = Awaited<ReturnType<typeof fakeTeams>>;
