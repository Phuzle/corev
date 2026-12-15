import { createVerify, randomBytes } from "node:crypto";
import { signJwt, testKey } from "./bots-helpers";

// A fake Google on loopback for the Google Chat app: the keys Google Chat signs its
// requests with (chat@system.gserviceaccount.com for the project-number audience, Google's
// OAuth certs for the endpoint-URL audience), the OAuth token endpoint (which checks the
// service account's signed assertion), and the Chat API's messages.create / patch.
// The service account key is generated at runtime.

export const PROJECT_NUMBER = String(100000000000 + Math.floor(Math.random() * 1e9));
export const SPACE = "AAAAspace01";

export interface GSent {
  name: string;
  space: string;
  query: string;
  body: any;
  edits: { mask: string; body: any }[];
}

export async function fakeGoogle() {
  const chatKey = testKey("chat-1");
  const googleKey = testKey("google-1");
  const sa = testKey("sa-1");
  const saEmail = `corev-bot@acme-${randomBytes(3).toString("hex")}.iam.gserviceaccount.com`;
  const serviceAccount = JSON.stringify({ type: "service_account", project_id: "acme", private_key_id: sa.kid, private_key: sa.pem, client_email: saEmail, token_uri: "https://oauth2.googleapis.com/token" });
  const state = { tokens: 0, badAssertions: 0 };
  const sent: GSent[] = [];
  let n = 0;
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req): Promise<Response> {
      const url = new URL(req.url);
      const p = url.pathname;
      if (p === "/jwk/chat") return json({ keys: [chatKey.jwk] });
      if (p === "/oauth2/v3/certs") return json({ keys: [googleKey.jwk] });
      if (p === "/token" && req.method === "POST") {
        const f = new URLSearchParams(await req.text());
        const [h, b, s] = (f.get("assertion") ?? "").split(".");
        const ok = !!s && createVerify("RSA-SHA256").update(`${h}.${b}`).verify(sa.privateKey, Buffer.from(s, "base64url"));
        const claims = ok ? JSON.parse(Buffer.from(b!, "base64url").toString()) : null;
        if (!ok || claims.iss !== saEmail || claims.scope !== "https://www.googleapis.com/auth/chat.bot" || f.get("grant_type") !== "urn:ietf:params:oauth:grant-type:jwt-bearer") {
          state.badAssertions++;
          return json({ error: "invalid_grant", error_description: "Invalid JWT Signature." }, 400);
        }
        state.tokens++;
        return json({ access_token: `ya29.fake-${randomBytes(8).toString("hex")}`, expires_in: 3599, token_type: "Bearer" });
      }
      if (!req.headers.get("authorization")?.startsWith("Bearer ya29.fake-")) return json({ error: { code: 401, message: "Request had invalid authentication credentials." } }, 401);
      const create = /^\/v1\/spaces\/([\w.-]+)\/messages$/.exec(p);
      if (create && req.method === "POST") {
        const name = `spaces/${create[1]}/messages/m${++n}`;
        sent.push({ name, space: create[1]!, query: url.search, body: await req.json(), edits: [] });
        return json({ name });
      }
      const patch = /^\/v1\/(spaces\/[\w.-]+\/messages\/[\w.-]+)$/.exec(p);
      if (patch && req.method === "PATCH") {
        const m = sent.find((x) => x.name === patch[1]);
        if (!m) return json({ error: { code: 404, message: "not found" } }, 404);
        m.edits.push({ mask: url.searchParams.get("updateMask") ?? "", body: await req.json() });
        return json({ name: m.name });
      }
      return json({ error: { code: 404, message: p } }, 404);
    },
  });
  const base: string = `http://127.0.0.1:${server.port}`;
  let t = 0;
  return {
    base,
    state,
    sent,
    serviceAccount,
    saEmail,
    /** A token as Google Chat sends with the project-number audience. */
    projectToken: (claims: Record<string, unknown> = {}, key = chatKey) => signJwt(key, { iss: "chat@system.gserviceaccount.com", aud: PROJECT_NUMBER, ...claims }),
    /** A Google ID token as Google Chat sends with the endpoint-URL audience. */
    urlToken: (aud: string, claims: Record<string, unknown> = {}) => signJwt(googleKey, { iss: "https://accounts.google.com", aud, email: "chat@system.gserviceaccount.com", email_verified: true, sub: "1234567890", ...claims }),
    /** The ID token a Workspace add-on's requests carry: its service account, the endpoint URL as audience. */
    addonToken: (aud: string, claims: Record<string, unknown> = {}) =>
      signJwt(googleKey, { iss: "https://accounts.google.com", aud, email: `service-${PROJECT_NUMBER}@gcp-sa-gsuiteaddons.iam.gserviceaccount.com`, email_verified: true, sub: "2345678901", ...claims }),
    /**
     * A classic event (from `event`) as a Workspace add-on gets it: no `type`; the payload key under
     * `chat` says what happened, and a button's parameters are in commonEventObject.
     */
    addon(ev: { type: string; eventTime: string; space: object; user: object; message: object; common?: { invokedFunction: string; parameters: Record<string, string> } }, o: { slash?: boolean } = {}) {
      const key = (<Record<string, string>>{ MESSAGE: o.slash ? "appCommandPayload" : "messagePayload", ADDED_TO_SPACE: "addedToSpacePayload", CARD_CLICKED: "buttonClickedPayload", REMOVED_FROM_SPACE: "removedFromSpacePayload" })[ev.type] ?? "widgetUpdatedPayload";
      const payload: Record<string, unknown> = { space: ev.space, ...(ev.type === "MESSAGE" || ev.type === "CARD_CLICKED" ? { message: ev.message } : {}) };
      if (o.slash) payload.appCommandMetadata = { appCommandId: "1", appCommandType: "SLASH_COMMAND" };
      return {
        commonEventObject: { hostApp: "CHAT", platform: "WEB", ...(ev.common ? { invokedFunction: ev.common.invokedFunction, parameters: ev.common.parameters } : {}) },
        authorizationEventObject: { systemIdToken: "x" },
        chat: { user: ev.user, space: ev.space, eventTime: ev.eventTime, [key]: payload },
      };
    },
    event(o: { type?: string; user: string; name?: string; email?: string; text?: string; dm?: boolean; thread?: string; fn?: string; params?: Record<string, string>; eventTime?: string; message?: string }) {
      const space = { name: `spaces/${o.dm ? `DM${o.user}` : SPACE}`, type: o.dm ? "DM" : "ROOM", spaceType: o.dm ? "DIRECT_MESSAGE" : "SPACE", singleUserBotDm: !!o.dm };
      const msgName = o.message ?? `spaces/${SPACE}/messages/in${++t}`;
      return {
        type: o.type ?? "MESSAGE",
        eventTime: o.eventTime ?? new Date().toISOString(),
        space,
        user: { name: `users/${o.user}`, displayName: o.name ?? "Ada", type: "HUMAN", ...(o.email ? { email: o.email } : {}) },
        message: { name: msgName, text: `@corev ${o.text ?? ""}`, argumentText: ` ${o.text ?? ""}`, thread: { name: o.thread ?? `${space.name}/threads/t${t}` }, sender: { name: `users/${o.user}` } },
        ...(o.fn ? { common: { invokedFunction: o.fn, parameters: o.params ?? {} }, action: { actionMethodName: o.fn, parameters: Object.entries(o.params ?? {}).map(([key, value]) => ({ key, value })) } } : {}),
      };
    },
    view: (m: GSent) => m.edits.at(-1)?.body ?? m.body,
    close: () => server.stop(true),
  };
}

export type FakeGoogle = Awaited<ReturnType<typeof fakeGoogle>>;
