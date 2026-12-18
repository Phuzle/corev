---
name: feature-flags
description: Checks feature-flag usage for unsafe defaults when the flag service is down, missing kill switches, inconsistent evaluation in one request, untested branches, stale flags, key typos, client-side or authorization flags, and data changes only one branch can handle.
kind: review
languages: [typescript, javascript, python, go, rust, java, kotlin, csharp, c, cpp, ruby, php, swift]
agents: [correctness, tests]
default: auto
version: 1
---
A flag turns one deploy into two programs that run side by side for weeks and can switch at any moment without a deploy. Review three states: the default when the flag service is unreachable, the branch most users get today, and what happens when the flag is turned off again.

## What to look for

1. **Unsafe defaults.** Every SDK returns the default you pass (or `false`) when the flag is missing, the key is misspelled, the SDK hasn't initialised, or the flag service is unreachable.
   - Calls to read: LaunchDarkly `ldClient.variation("key", context, false)`, Java `boolVariation(...)`, Go `BoolVariation(...)`; OpenFeature `client.getBooleanValue("key", false)`; Unleash `isEnabled("key")`; GrowthBook `gb.isOn("key")` and `gb.getFeatureValue("key", fallback)`; Statsig `checkGate(user, "gate")`; ConfigCat `getValueAsync("key", false)`; Flagsmith `flags.is_feature_enabled("key")`.
   - The default must be the safe path: the old code for a release flag, the protective state for a guard. `variation("fraud-check-enabled", ctx, false)` or `isEnabled("rate-limiting")` fails open: an outage of the flag service turns the protection off. Default to `true`, or invert the flag (`skip-fraud-check`, default `false`).
   - SDK errors caught and mapped to the risky value: `catch { return true; }`.
   - Evaluating before the SDK is ready returns the default for every flag, so each cold start serves the default path. LaunchDarkly server SDKs: `await ldClient.waitForInitialization()` before serving.
   - Env-var flags parsed by truthiness: `bool(os.getenv("ENABLE_X"))` and `!!process.env.ENABLE_X` are true for `"false"` and `"0"`; Go `os.Getenv("ENABLE_X") != ""` likewise. Parse explicitly (`== "true"`, `strconv.ParseBool`, a typed settings field).
2. **No kill switch on a risky new path.**
   - A new payment provider, write path, cache layer, external integration or rewritten hot-path algorithm shipped with no way to turn it off without a deploy, in a codebase that flags similar changes.
   - A kill switch read once at startup (a module-level `const enabled = ...`, a Python module constant) needs a restart to flip. Evaluate it per request or per job.
3. **Inconsistent evaluation in one request, job or render.**
   - The same flag evaluated in several places for one unit of work: if targeting changes mid-request, the controller takes the new path and the serializer or the second write takes the old one. Evaluate once at the entry point and pass the value down.
   - Evaluation per item inside a loop mixes variants within one result (half a cart priced by v2) when the flag changes during the loop.
   - Unstable context keys: a fresh random key per request (`key: randomUUID()`), a key that switches from an anonymous id to the user id mid-session, or a different context at each call site. Percentage rollouts hash the key, so the same person flips between variants. Use a persistent anonymous id and one context builder.
   - Unleash gradual rollouts with `default` stickiness fall back to a random value when the context has no `userId` or `sessionId`, so each evaluation can differ.
4. **Both branches not tested.** Tests cover only the flag-on path, or only the default. Look for the codebase's override mechanism (LaunchDarkly `TestData`, OpenFeature `InMemoryProvider`, a mocked flag client, a `withFlags({...})` helper). When both branches are edited, both need a test until the flag is removed. Tests that read the real flag service or a shared environment's flag state are flaky.
5. **Stale flags.** A flag the PR or code comments call fully rolled out (or archived) is still checked, its dead branch kept and even edited. For cleanup PRs check that:
   - the branch kept is the one production runs (usually the flag-on branch);
   - every call site, test override and client-side reference is gone, including other services;
   - no new code lands in a branch that can no longer run.
6. **Key typos and duplicated literals.** An unknown key returns the default with no error, so `"new-checkout"` in one file and `"new_checkout"` in another silently leaves one path off forever. Watch for the same key as a string literal at several call sites, especially with different defaults (`true` in one, `false` in another). Prefer one constant or generated accessor per flag.
   - The LaunchDarkly React SDK camel-cases keys by default: `useFlags().newCheckout` for `new-checkout`, so `flags["new-checkout"]` is `undefined`.
7. **Client-side flags guarding things that matter.**
   - Users can read and override flags evaluated in browsers and mobile apps (devtools, a proxy, edited local storage). They must not gate permissions, prices, limits or data access unless the server checks too.
   - Code, copy, endpoints and data for unreleased features ship in the bundle even when hidden, and client-side SDKs send flag keys and values to the browser (a key like `acme-acquisition-banner` leaks the news).
   - `NEXT_PUBLIC_*` and other build-time env flags are inlined into the bundle and need a rebuild to change.
8. **Flags as authorization.**
   - `if (await flags.isEnabled("bulk-export", { userId }))` as the only check on a privileged action turns the flag dashboard into an access-control system with no roles, review or audit, edited by whoever runs rollouts.
   - Targeting rules built from email lists or user-id allowlists are the usual sign.
   - A flag may hide a feature in addition to a permission check, never instead of one.
9. **Personal data in targeting context.** Emails, names, phone numbers or IPs sent as context attributes are stored and shown in the vendor's dashboard. Target by opaque key and coarse attributes (plan, country, account age), or mark attributes private (LaunchDarkly `_meta: { privateAttributes: ["email"] }`). The privacy skill covers the rest.
10. **Data only one branch can handle.** During rollout both branches share the database, caches and queues, and a rollback turns the old one back on. Check that:
    - data written by the new branch (a new column, enum value, JSON shape, cache format, message version) can be read by the old branch, and the reverse;
    - a migration that drops or renames something the old branch uses doesn't ship while the flag can still be off;
    - cache keys and message schemas are versioned when the branches serialise differently.
    The data-migrations skill covers expand/contract in general.
11. **Flag checks in hot loops.**
    - Per-row evaluation over thousands of items costs CPU even with in-memory SDKs, and a network call per check with remote evaluation (Flagsmith without `enable_local_evaluation`, a home-grown flag service over HTTP).
    - Evaluate once before the loop; this also removes the mixed-variant problem in item 3.
12. **Nested flag combinations.** `if (flagA) { if (flagB) ... }` across several flags multiplies the paths (three flags, eight combinations), most untested and some invalid. Use one multivariate flag or a prerequisite flag, or list and test the valid combinations.

## How to report

Say which state is wrong (default, partial rollout, rollback, cleanup) and what a user or the system sees in it.

- **critical**: a security hole, data loss or outage from flag handling. A client-side flag as the only gate on a privileged action; a guard (fraud check, rate limit, auth step) that fails open when the flag service is unreachable; data written by the new branch that the old branch corrupts or can't read after rollback; a truthiness-parsed env flag that turns on a destructive path everywhere.
- **major**: a default that sends traffic to the unproven path; a key typo; inconsistent evaluation that drives a write or a price; unstable context keys in a percentage rollout; an edited branch with no test; a risky path with no kill switch where the codebase uses them; a flag as the only server-side permission check; emails or phone numbers in targeting context.
- **minor**: a stale flag with its dead branch; duplicated key literals with the same default; per-item evaluation with an in-memory SDK; nested flags with no note on valid combinations.
- **nit**: flag naming conventions, branch order. Usually skip.

Good finding:

> **critical** · `src/payments/checkout.ts:31`: `ldClient.variation("fraud-check-enabled", context, false)` fails open. When LaunchDarkly is unreachable, or before the SDK has initialised after a deploy, every order skips `fraud.screen()`. Default to `true` so the check stays on unless someone turns it off.

Good suggestion (one evaluation per request, a safe default, the value passed down):

```ts
const usePricingV2 = await ldClient.variation(FLAGS.PRICING_V2, context, false);
const quote = usePricingV2 ? pricingV2.quote(cart) : pricingV1.quote(cart);
await orders.saveQuote(cart.id, quote, { pricingVersion: usePricingV2 ? 2 : 1 });
return res.json(present(quote, { usePricingV2 }));
```

## Not a finding

- A release flag that defaults to `false`: off is the old, safe path.
- Two reads of the same flag that only affect display, with in-memory evaluation and a stable key. Percentage rollouts are deterministic per context key in LaunchDarkly, GrowthBook and Statsig, and in Unleash when the context has a `userId` or `sessionId`.
- Client-side flags that only change presentation (layout, copy, which component renders) while the server enforces the rules.
- Long-lived operational flags (kill switches, `maintenance-mode`, circuit breakers, per-tenant configuration) and experiments still collecting data: not stale.
- Keys read from a constants module, enum or generated client: the duplicated-literal check doesn't apply.
- Startup-only env flags for infrastructure (`ENABLE_PROFILING`, `LOG_FORMAT`) where a restart is the expected way to change them.
- Tests that pin a flag to the value the case needs: not every test must run both branches.
