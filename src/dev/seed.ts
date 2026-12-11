import { annotateDiff, findAnchor } from "../diff";
import type { Finding, Job } from "../review";
import type { ControlStore } from "../store/control";
import { TenantStore } from "../store/tenant";
import { createTenant } from "../store/tenants";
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

export function seed(control: ControlStore, vault: Vault): string {
  const id = control.tenant("demo") ? "demo" : createTenant(control, vault, "Demo", { id: "demo", seed: (w) => (w.orgs = ["acme"]) });
  const store = new TenantStore(id, vault.tenantKey(id));
  try {
    const now = Date.now();
    store.saveReview(job("20261201-100000-demo1", now - 3 * 86_400_000, "Orders: raw SQL lookup and discounts", [{ ref: "github.com/acme/orders#42", repo: "acme/orders", number: 42, title: "Orders: raw SQL lookup and discounts", diff: DIFF_API }],
      "The change swaps the ORM lookup for a hand-built SQL string and adds a 10% discount that is charged but never stored.",
      [
        finding(0, "src/routes/orders.ts", 13, "critical", "security", "SQL injection through the order id", "The id from the URL goes straight into the query string, so `/orders/1' OR '1'='1` returns every order. Use a parameter.", '  const order = await db.query("SELECT * FROM orders WHERE id = $1", [c.req.param("id")]);'),
        finding(0, "src/routes/orders.ts", 23, "major", "bug", "The receipt and the stored total disagree", "The receipt charges `total - discount`, but the order is saved with `total`, so refunds and reports use the wrong amount."),
        finding(0, "README.md", 6, "minor", "docs", "The README says over $100; the code discounts every order", "Either check `total > 100` or fix the README."),
      ]));
    store.saveReview(job("20261203-153000-demo2", now - 86_400_000, "Checkout button rewrite", [{ ref: "github.com/acme/web#17", repo: "acme/web", number: 17, title: "Checkout button rewrite", diff: DIFF_UI }],
      "The checkout replaces one status value with three booleans and a clickable div.",
      [
        finding(0, "web/src/Checkout.tsx", 2, "major", "bug", "Three booleans allow impossible states", "`loading`, `done` and `error` can all be true at once, and `loading` never goes back to false. Keep one status value."),
        finding(0, "web/src/Checkout.tsx", 12, "major", "maintainability", "A div is not a button", "Keyboard and screen-reader users can't pay: a `<div onClick>` isn't focusable and has no role.", "  return <button type=\"button\" onClick={pay} disabled={loading}>Pay {cart.total}</button>;"),
        finding(0, "web/src/Checkout.tsx", 8, "minor", "reliability", "A failed payment leaves the button stuck", "If `api.pay` throws, nothing catches it, so the error state is never set and the spinner never stops."),
      ]));
    store.audit({ actor: "cli", action: "dev.seed" });
  } finally {
    store.close();
  }
  return id;
}
