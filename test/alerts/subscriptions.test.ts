import { describe, expect, test } from "bun:test";
import { EVENT_TYPES, EVENTS, assertEvent, createEvent, isEventType } from "../../src/alerts/events";
import {
  checkEdit,
  globToRegExp,
  isValidPattern,
  match,
  patternMatches,
  SubscriptionLockedError,
  validateSubscription,
  type Subscription,
} from "../../src/alerts/subscriptions";
import { sample, T0 } from "./helpers";

const sub = (id: string, events: string[], over: Partial<Subscription> = {}): Subscription => ({
  id,
  channel_id: `ch_${id}`,
  events,
  filters: {},
  scope: { tenant: "acme" },
  ...over,
});

describe("events", () => {
  test("the catalogue has every plan §7 event, each with a label, group and severity", () => {
    expect(EVENT_TYPES).toHaveLength(24);
    for (const t of EVENT_TYPES) {
      expect(EVENTS[t].label.length).toBeGreaterThan(3);
      expect(t.startsWith(`${EVENTS[t].group}.`)).toBe(true);
      expect(["info", "warning", "critical"]).toContain(EVENTS[t].severity);
    }
    expect(isEventType("review.critical_finding")).toBe(true);
    expect(isEventType("review.nope")).toBe(false);
    expect(isEventType("toString")).toBe(false);
  });

  test("createEvent fills the default severity and time", () => {
    const e = createEvent("limits.budget.100", { tenant: "acme", data: { scope: "tenant", metric: "cost", period: "month", used: 10, limit: 10 } }, () => T0);
    expect(e.severity).toBe("critical");
    expect(e.at).toBe("2026-12-10T09:30:00.000Z");
    expect(createEvent("review.started", { tenant: "acme", data: { review_id: "r" }, severity: "warning" }).severity).toBe("warning");
    expect(() => createEvent("nope" as never, { tenant: "acme", data: {} as never })).toThrow('unknown alert event "nope"');
  });

  test("assertEvent rejects malformed events", () => {
    expect(() => assertEvent(sample("review.started"))).not.toThrow();
    expect(() => assertEvent({ ...sample("review.started"), severity: "huge" })).toThrow("bad severity");
    expect(() => assertEvent({ ...sample("review.started"), tenant: "" })).toThrow("tenant is required");
    expect(() => assertEvent({ ...sample("review.started"), at: "yesterday" })).toThrow('"at"');
    expect(() => assertEvent({ ...sample("review.started"), type: "x.y" })).toThrow("unknown alert event");
  });
});

describe("match", () => {
  test("exact types, group wildcards, nested prefixes and *", () => {
    const e = sample("auth.signin.failed");
    expect(match(e, [sub("a", ["auth.signin.failed"])])).toEqual(["ch_a"]);
    expect(match(e, [sub("a", ["auth.*"])])).toEqual(["ch_a"]);
    expect(match(e, [sub("a", ["auth.signin.*"])])).toEqual(["ch_a"]);
    expect(match(e, [sub("a", ["*"])])).toEqual(["ch_a"]);
    expect(match(e, [sub("a", ["review.*", "auth.member.*"])])).toEqual([]);
    expect(match(e, [sub("a", ["auth"])])).toEqual([]);
    expect(match(e, [sub("a", ["auth.signin"])])).toEqual([]);
    expect(patternMatches("limits.budget.*", "limits.budget.80")).toBe(true);
    expect(patternMatches("limits.budget.*", "limits.budgets")).toBe(false);
  });

  test("only the event's tenant", () => {
    expect(match(sample("review.started"), [sub("a", ["*"], { scope: { tenant: "other" } })])).toEqual([]);
  });

  test("repo globs: * within a segment, ** across, case-insensitive", () => {
    const e = (repo?: string) => sample("review.critical_finding", { repo });
    const s = (repos: string[]) => [sub("a", ["review.*"], { filters: { repos } })];
    expect(match(e("acme/api"), s(["acme/*"]))).toEqual(["ch_a"]);
    expect(match(e("ACME/Api"), s(["acme/api"]))).toEqual(["ch_a"]);
    expect(match(e("acme/platform/api"), s(["acme/*"]))).toEqual([]);
    expect(match(e("acme/platform/api"), s(["acme/**"]))).toEqual(["ch_a"]);
    expect(match(e("acme/api"), s(["*/api"]))).toEqual(["ch_a"]);
    expect(match(e("acme/web"), s(["*/api", "acme/w?b"]))).toEqual(["ch_a"]);
    expect(match(e("other/api"), s(["acme/*"]))).toEqual([]);
    expect(match(e("acme.io/api"), s(["acme/*"]))).toEqual([]);
    // A repo filter means "only about these repos": events with no repo don't match.
    expect(match(e(undefined), s(["acme/*"]))).toEqual([]);
    expect(globToRegExp("a/**/b").test("a/b")).toBe(true);
    expect(globToRegExp("a/**/b").test("a/x/y/b")).toBe(true);
  });

  test("min_severity", () => {
    const subs = [sub("w", ["*"], { filters: { min_severity: "warning" } }), sub("c", ["*"], { filters: { min_severity: "critical" } }), sub("i", ["*"])];
    expect(match(sample("review.started"), subs)).toEqual(["ch_i"]);
    expect(match(sample("auth.signin.failed"), subs)).toEqual(["ch_w", "ch_i"]);
    expect(match(sample("review.critical_finding"), subs)).toEqual(["ch_w", "ch_c", "ch_i"]);
    expect(match(sample("review.started", { severity: "critical" }), subs)).toEqual(["ch_w", "ch_c", "ch_i"]);
  });

  test("each channel once, in subscription order", () => {
    const subs = [sub("1", ["review.*"], { channel_id: "sec" }), sub("2", ["review.critical_finding"], { channel_id: "dev" }), sub("3", ["*"], { channel_id: "sec" })];
    expect(match(sample("review.critical_finding"), subs)).toEqual(["sec", "dev"]);
  });

  test("canSee can drop a subscription", () => {
    const subs = [sub("t", ["*"]), sub("m", ["*"], { scope: { tenant: "acme", member: "lee" } })];
    const r = match(sample("review.started"), subs, { canSee: (s, e) => !s.scope.member || e.repo !== "acme/api" });
    expect(r).toEqual(["ch_t"]);
  });
});

describe("validateSubscription", () => {
  test("a good one", () => {
    expect(validateSubscription(sub("a", ["auth.*", "review.critical_finding", "*"], { filters: { repos: ["acme/*"], min_severity: "warning" }, locked: true }))).toEqual([]);
  });
  test("problems are listed", () => {
    const errs = validateSubscription({ id: "", channel_id: "", events: ["auth.*", "nope.*", "review.nope", 3], filters: { repos: [""], min_severity: "loud" }, scope: {} });
    expect(errs).toContain("id is required");
    expect(errs).toContain("channel_id is required");
    expect(errs).toContain('unknown event or pattern "nope.*"');
    expect(errs).toContain('unknown event or pattern "review.nope"');
    expect(errs).toContain('unknown event or pattern "3"');
    expect(errs).toContain("filters.repos must be a list of repo globs");
    expect(errs.some((e) => e.startsWith("filters.min_severity"))).toBe(true);
    expect(errs).toContain("scope.tenant is required");
    expect(validateSubscription(sub("a", []))).toContain("events must list at least one event or pattern");
    expect(isValidPattern(".*")).toBe(false);
    expect(isValidPattern("auth*")).toBe(false);
  });
});

describe("checkEdit: locked subscriptions", () => {
  const TENANT = { tenant: "acme" };
  const TEAM = { tenant: "acme", team: "backend" };
  const OTHER_TEAM = { tenant: "acme", team: "web" };
  const MEMBER = { tenant: "acme", member: "lee" };
  const locked = sub("sec", ["auth.*", "review.critical_finding"], { channel_id: "slack-sec", locked: true, filters: { repos: ["acme/*"], min_severity: "warning" } });
  const edit = (over: Partial<Subscription>) => ({ ...locked, ...over, filters: { ...locked.filters, ...over.filters } });
  const refused = (fn: () => void, reason: string) => {
    let err: unknown;
    try {
      fn();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(SubscriptionLockedError);
    expect((err as SubscriptionLockedError).reason as string).toBe(reason);
    expect((err as SubscriptionLockedError).code).toBe("subscription_locked");
    return (err as Error).message;
  };

  test("a lower scope can't remove it, with a clear message", () => {
    const msg = refused(() => checkEdit(locked, TEAM, null), "remove");
    expect(msg).toBe('Subscription sec is locked at the tenant level, so it can\'t be removed from the team "backend" level.');
    refused(() => checkEdit(locked, MEMBER, null), "remove");
  });

  test("a lower scope can't narrow it", () => {
    expect(refused(() => checkEdit(locked, TEAM, edit({ events: ["review.critical_finding"] })), "events")).toContain("(auth.*)");
    refused(() => checkEdit(locked, TEAM, edit({ events: ["auth.signin.*", "review.critical_finding"] })), "events");
    refused(() => checkEdit(locked, TEAM, edit({ filters: { repos: ["acme/api"] } })), "repos");
    refused(() => checkEdit(locked, TEAM, edit({ filters: { min_severity: "critical" } })), "severity");
    refused(() => checkEdit(locked, TEAM, edit({ channel_id: "slack-quiet" })), "channel");
    refused(() => checkEdit(locked, TEAM, edit({ locked: false })), "unlock");
    refused(() => checkEdit(locked, MEMBER, edit({ scope: MEMBER })), "scope");
  });

  test("a lower scope may widen it", () => {
    expect(() => checkEdit(locked, TEAM, edit({ events: ["auth.*", "review.*"] }))).not.toThrow();
    expect(() => checkEdit(locked, TEAM, edit({ events: ["*"] }))).not.toThrow();
    expect(() => checkEdit(locked, TEAM, edit({ filters: { repos: ["acme/*", "tools/*"] } }))).not.toThrow();
    expect(() => checkEdit(locked, TEAM, { ...locked, filters: { min_severity: "warning" } })).not.toThrow();
    expect(() => checkEdit(locked, TEAM, edit({ filters: { repos: ["**"] } }))).not.toThrow();
    expect(() => checkEdit(locked, TEAM, edit({ filters: { min_severity: "info" } }))).not.toThrow();
  });

  test("a repo filter can't be added to a locked all-repos subscription", () => {
    const all = sub("all", ["*"], { locked: true });
    refused(() => checkEdit(all, TEAM, { ...all, filters: { repos: ["acme/*"] } }), "repos");
  });

  test("the owning scope (or a higher one) can do anything", () => {
    expect(() => checkEdit(locked, TENANT, null)).not.toThrow();
    expect(() => checkEdit(locked, TENANT, edit({ events: ["auth.signin.failed"], locked: false }))).not.toThrow();
    const teamSub = sub("t", ["review.*"], { scope: TEAM, locked: true });
    expect(() => checkEdit(teamSub, TEAM, null)).not.toThrow();
    expect(() => checkEdit(teamSub, TENANT, null)).not.toThrow();
    refused(() => checkEdit(teamSub, OTHER_TEAM, null), "remove");
    refused(() => checkEdit(teamSub, { tenant: "acme", team: "backend", member: "lee" }, null), "remove");
  });

  test("unlocked subscriptions aren't checkEdit's business", () => {
    const open = sub("o", ["*"]);
    expect(() => checkEdit(open, MEMBER, null)).not.toThrow();
  });

  test("another tenant is refused outright", () => {
    expect(() => checkEdit(locked, { tenant: "evil" }, null)).toThrow("belongs to another tenant");
    expect(() => checkEdit(locked, TENANT, edit({ scope: { tenant: "evil" } }))).toThrow("can't move to another tenant");
  });
});
