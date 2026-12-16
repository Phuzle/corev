import { annotateDiff, findAnchor } from "../diff";
import type { AgentRun } from "../engine/types";
import type { Finding, Job } from "../review";
import type { ControlStore } from "../store/control";
import { TenantStore } from "../store/tenant";
import { createTenant } from "../store/tenants";
import { seedPrs } from "./prs-seed";
import type { Vault } from "../vault";

// `corev dev seed`: a Demo workspace with finished reviews, so every screen has
// something to show without an API key. Fake repos, fake findings.

const DIFF_API = `diff --git a/src/routes/orders.ts b/src/routes/orders.ts
index 3f2a1c0..8b7d2e4 100644
--- a/src/routes/orders.ts
+++ b/src/routes/orders.ts
@@ -12,10 +12,16 @@ export const orders = new Hono();
 orders.get("/:id", async (c) => {
-  const order = await db.order.find(c.req.param("id"));
+  const order = await db.query(\`SELECT * FROM orders WHERE id = '\${c.req.param("id")}'\`);
   if (!order) return c.notFound();
   return c.json(order);
 });

 orders.post("/", async (c) => {
   const body = await c.req.json();
-  const total = body.items.reduce((n, i) => n + i.price * i.qty, 0);
+  let total = 0;
+  for (const i of body.items) total += i.price * i.qty;
+  const discount = total * 0.1;
+  await sendReceipt(body.email, total - discount);
   return c.json(await db.order.create({ ...body, total }), 201);
 });
diff --git a/README.md b/README.md
index 1111111..2222222 100644
--- a/README.md
+++ b/README.md
@@ -3,3 +3,4 @@
 Orders service.

 Run \`bun dev\`.
+Discounts: 10% on every order over $100.
`;

const DIFF_UI = `diff --git a/web/src/Checkout.tsx b/web/src/Checkout.tsx
index aaaaaaa..bbbbbbb 100644
--- a/web/src/Checkout.tsx
+++ b/web/src/Checkout.tsx
@@ -1,9 +1,14 @@
 export function Checkout({ cart }: { cart: Cart }) {
-  const [state, setState] = useState<"idle" | "paying" | "done" | "error">("idle");
+  const [loading, setLoading] = useState(false);
+  const [done, setDone] = useState(false);
+  const [error, setError] = useState(false);
   async function pay() {
-    setState("paying");
+    setLoading(true);
     await api.pay(cart);
-    setState("done");
+    setDone(true);
   }
-  return <button onClick={pay} disabled={state === "paying"}>Pay</button>;
+  return <div onClick={pay}>Pay {cart.total}</div>;
 }
`;

function finding(change: number, path: string, line: number, severity: Finding["severity"], category: Finding["category"], title: string, body: string, suggestion = ""): Finding {
  return { id: `f${change}-${path}-${line}`, change, path, old_path: path, side: "RIGHT", line, start_line: 0, severity, category, title, body, suggestion, inline: true, snippet: [], agents: ["general"] };
}

function job(id: string, created: number, title: string, changes: { ref: string; repo: string; number: number; title: string; diff: string }[], summary: string, findings: Finding[]): Job {
  const ann = changes.map((c) => annotateDiff(c.diff));
  for (const f of findings) {
    const a = findAnchor(ann[f.change].anchors, f.path, f.side, f.line, f.start_line);
    f.snippet = a.snippet;
    f.inline = a.ok;
  }
  return {
    id, ws: "demo", title, state: "done", created, finished: created + 94_000, progress: 0, model: "mock/mock", group: "quick", usage: { input_tokens: 21_400, output_tokens: 1_900 },
    prompt_chars: ann.reduce((n, a) => n + a.text.length, 0), notes: [], error: null, summary, findings,
    changes: changes.map((c, i) => ({
      ref: c.ref, provider: "github", repo: c.repo, number: c.number, title: c.title, url: `https://github.com/${c.repo}/pull/${c.number}`, author: "dev-sam",
      base_label: "main", head_label: "feature", head_sha: "b".repeat(40), base_sha: "a".repeat(40), can_post: false, files: ann[i].files, summary: "",
    })),
    anchors: ann.map((a) => a.anchors),
  };
}

export async function seed(control: ControlStore, vault: Vault): Promise<string> {
  const id = await control.tenant("demo") ? "demo" : await createTenant(control, vault, "Demo", { id: "demo", seed: (w) => (w.orgs = ["acme"]) });
  const store = await TenantStore.open(id, await vault.tenantKey(id));
  try {
    const now = Date.now();
    await store.saveReview(job("20261201-100000-demo1", now - 3 * 86_400_000, "Orders: raw SQL lookup and discounts", [{ ref: "github.com/acme/orders#42", repo: "acme/orders", number: 42, title: "Orders: raw SQL lookup and discounts", diff: DIFF_API }],
      "The change swaps the ORM lookup for a hand-built SQL string and adds a 10% discount that is charged but never stored.",
      [
        finding(0, "src/routes/orders.ts", 13, "critical", "security", "SQL injection through the order id", "The id from the URL goes straight into the query string, so `/orders/1' OR '1'='1` returns every order. Use a parameter.", '  const order = await db.query("SELECT * FROM orders WHERE id = $1", [c.req.param("id")]);'),
        finding(0, "src/routes/orders.ts", 23, "major", "bug", "The receipt and the stored total disagree", "The receipt charges `total - discount`, but the order is saved with `total`, so refunds and reports use the wrong amount."),
        finding(0, "README.md", 6, "minor", "docs", "The README says over $100; the code discounts every order", "Either check `total > 100` or fix the README."),
      ]));
    await store.saveReview(job("20261203-153000-demo2", now - 86_400_000, "Checkout button rewrite", [{ ref: "github.com/acme/web#17", repo: "acme/web", number: 17, title: "Checkout button rewrite", diff: DIFF_UI }],
      "The checkout replaces one status value with three booleans and a clickable div.",
      [
        finding(0, "web/src/Checkout.tsx", 2, "major", "bug", "Three booleans allow impossible states", "`loading`, `done` and `error` can all be true at once, and `loading` never goes back to false. Keep one status value."),
        finding(0, "web/src/Checkout.tsx", 12, "major", "maintainability", "A div is not a button", "Keyboard and screen-reader users can't pay: a `<div onClick>` isn't focusable and has no role.", "  return <button type=\"button\" onClick={pay} disabled={loading}>Pay {cart.total}</button>;"),
        finding(0, "web/src/Checkout.tsx", 8, "minor", "reliability", "A failed payment leaves the button stuck", "If `api.pay` throws, nothing catches it, so the error state is never set and the spinner never stops."),
      ]));
    await seedHistory(store, now);
    await seedPrs(store, now);
    await store.audit({ actor: "cli", action: "dev.seed" });
  } finally {
    store.close();
  }
  return id;
}

/** A small deterministic random source, so every seed looks the same. */
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

/**
 * 30 days of agent runs (about 2 reviews a day) across a few repos, models and
 * agents, so Usage and agent history have something to chart. Rows use review
 * ids `seed-hist-<n>`; reseeding skips the ones already there.
 */
async function seedHistory(store: TenantStore, now: number) {
  const rand = rng(482);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
  const repos = [
    { repo: "acme/orders", languages: ["typescript"] },
    { repo: "acme/web", languages: ["typescript", "css"] },
    { repo: "acme/billing", languages: ["go"] },
    { repo: "acme/infra", languages: ["terraform", "yaml"] },
  ];
  // Opus is priced by default; Fable too; the Ollama model has no price on purpose (shows as unpriced).
  const models = ["anthropic/claude-opus-5-5", "anthropic/claude-opus-5-5", "anthropic/claude-fable-5-2", "ollama/qwen3-coder"];
  const groups: Record<string, { node: string; agent: string; task: AgentRun["task"] }[]> = {
    quick: [{ node: "review", agent: "general", task: "review" }],
    standard: [
      { node: "plan", agent: "lead", task: "plan" },
      { node: "correctness", agent: "correctness", task: "review" },
      { node: "security", agent: "security", task: "review" },
      { node: "performance", agent: "performance", task: "review" },
      { node: "verify", agent: "verifier", task: "verify" },
      { node: "summary", agent: "lead", task: "summarize" },
    ],
    deep: [
      { node: "plan", agent: "lead", task: "plan" },
      { node: "correctness", agent: "correctness", task: "review" },
      { node: "security", agent: "security", task: "review" },
      { node: "performance", agent: "performance", task: "review" },
      { node: "tests", agent: "tests", task: "review" },
      { node: "api", agent: "api", task: "review" },
      { node: "verify", agent: "verifier", task: "verify" },
      { node: "summary", agent: "lead", task: "summarize" },
    ],
  };
  const day = 86_400_000;
  let n = 0;
  for (let d = 30; d >= 1; d--) {
    const count = 1 + Math.floor(rand() * 3);
    for (let i = 0; i < count; i++, n++) {
      const review = `seed-hist-${n}`;
      if ((await store.history.forReview(review)).length) continue;
      const { repo, languages } = pick(repos);
      const model = pick(models);
      const group = pick(["quick", "standard", "standard", "deep"] as const);
      const effort = group === "deep" ? "high" : group === "quick" ? "low" : "medium";
      const lines = 20 + Math.floor(rand() * 600);
      const files = 1 + Math.floor(lines / 60);
      let t = now - d * day + Math.floor(rand() * 10 * 3_600_000) + 8 * 3_600_000;
      const kept = new Map<string, number>();
      const runs: AgentRun[] = groups[group]!.map((g) => {
        const failed = rand() < 0.04;
        const input = Math.round((2500 + lines * (30 + rand() * 40)) * (effort === "high" ? 1.6 : effort === "low" ? 0.6 : 1));
        const output = Math.round(input * (0.04 + rand() * 0.08));
        const ms = Math.round(4000 + lines * (40 + rand() * 80));
        const findings = g.task === "review" && !failed ? Math.floor(rand() * 5) : 0;
        if (findings) kept.set(g.agent, Math.min(findings, Math.round(findings * (0.4 + rand() * 0.6))));
        const run: AgentRun = {
          node: g.node,
          agent: g.agent,
          task: g.task,
          state: failed ? "failed" : "done",
          model,
          started: t,
          finished: t + ms,
          usage: { input_tokens: input, output_tokens: output, cache_read_tokens: Math.round(input * rand() * 0.5), cache_write_tokens: Math.round(input * 0.1) },
          tool_calls: g.task === "review" ? Math.floor(rand() * 12) : 0,
          findings,
          files,
          lines,
          languages,
          effort,
          ...(failed ? { error: "model timed out after 120 s" } : {}),
        };
        t += g.task === "review" ? 0 : ms;
        return run;
      });
      await store.history.record(review, repo, runs, new Map(), kept);
    }
  }
}
