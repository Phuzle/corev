import { INTEGRATION_PERMS } from "../integrations/areas";
import type { MethodRule } from "./methods-types";

// Every tenant worker method and what calling it takes. The main process checks this
// before each call (src/server.ts `call`), so a route can't forget its check; methods
// missing here are refused in Enterprise (test/auth/methods.test.ts keeps it complete).
//   "member":  any member of the tenant (read-only setup data the UI needs)
//   "webhook": never a person: the /hooks route, or the main process itself (alerts.raise)
// Repo-scoped checks (review.run on this repo) happen in the worker, with `can(who, …, repo)`.

export type { MethodRule };

const of = (rule: MethodRule, names: string[]) => Object.fromEntries(names.map((n) => [n, rule]));

export const METHOD_PERMS: Record<string, MethodRule> = {
  ...of("member", [
    "identity", "lists", "list", "settings.get", "agents.list", "agents.history", "agents.stats", "connectors.list", "connectors.models", "prices.check", "prices.entries",
    "skills.list", "skills.get", "skills.route", "repos.list", "policy.resolved", "policy.layer", "governance.registry", "governance.scopes",
    "usage.now", "governance.usage.history", "governance.alerts.catalog", "hosts.list", "hosts.resolve", "triggers.list", "triggers.events",
    "github.installations", "github.login.state", "governance.guardrails.try",
    "skills.sources.list", "skills.sources.offers", "skills.installs.list", "skills.updates.list",
    // One skill's text, for a checksum the workspace lists already (src/skills/sources, marketText).
    "skills.sources.text",
  ]),
  ...of("review.view", ["reviews.list", "reviews.get", "reviews.diff", "reviews.cost", "reviews.markdown", "governance.guardrails.events"]),
  // T-02 PR pages: reads need review.view (the worker keeps members to their teams' repos);
  // PR groups are changed, and bundle-reviewed, with review.run; repos are added with repos.manage.
  ...of("review.view", ["prs.list", "prs.overview", "prs.get", "prs.panel", "prs.repos.list", "prs.groups.list", "prs.groups.get", "prs.groups.suggestions"]),
  ...of("review.run", ["prs.groups.create", "prs.groups.update", "prs.groups.delete", "prs.groups.bulk", "prs.groups.suggestions.dismiss", "prs.groups.review"]),
  // T-21: as the person calling, with their own account. Each also checks the PR's repo and the review.act policy.
  ...of("review.act", ["reviews.post_as_me", "prs.act.review", "prs.act.reply", "prs.act.resolve", "accounts.github.connect", "accounts.github.finish"]),
  ...of("member", ["accounts.list", "accounts.github.disconnect"]),
  ...of("webhook", ["accounts.forget"]),
  // T-21: corev's own approval rules, and making GitHub ask for them. Changes also need a signed-in person.
  ...of("review.view", ["approvals.rules"]),
  ...of("approvals.manage", ["approvals.rule.save", "approvals.rules.bulk", "approvals.enforce.list", "approvals.enforce.preview", "approvals.enforce.apply", "approvals.enforce.stop"]),
  ...of("repos.manage", ["prs.repos.add", "prs.repos.remove"]),
  ...of("review.run", ["reviews.start", "reviews.cancel", "reviews.estimate", "reviews.finding", "preview"]),
  ...of("review.post", ["reviews.post", "reviews.description.post", "ci.post"]),
  ...of("review.edit_description", ["reviews.description.apply"]),
  // T-22: descriptions written with a skill. Each also checks the PR's own repo, and the actions its policies.
  ...of("review.view", ["descriptions.list", "descriptions.get", "descriptions.settings.get"]),
  ...of("review.run", ["descriptions.draft"]),
  ...of("review.edit_description", ["descriptions.act"]),
  ...of("repos.manage", ["descriptions.settings.save"]),
  ...of("repos.manage", ["reviews.delete", "repos.setup", "repos.setup.accept", "repos.setup.edit", "local.add", "triggers.save", "triggers.remove", "triggers.secret", "triggers.allow", "triggers.poll"]),
  ...of("agents.manage", ["agents.save", "agents.delete", "groups.save", "groups.delete"]),
  ...of("skills.manage", ["skills.save", "skills.delete", "skills.enable", "skills.import.preview"]),
  // T-18 third-party skill sources. Approving a source or a skill version is an admin's call.
  ...of("skills.manage", ["skills.sources.accounts", "skills.sources.test", "skills.sources.deploykey", "skills.sources.review", "skills.sources.files", "skills.imports.review", "skills.imports.files", "skills.sources.add", "skills.sources.update", "skills.sources.remove", "skills.sources.hostkeys", "skills.sources.check", "skills.sources.preview", "skills.sources.install", "skills.installs.uninstall", "skills.installs.review", "skills.imports.preview", "skills.imports.save", "skills.updates.apply", "skills.updates.dismiss"]),
  ...of("policy.manage", ["skills.sources.approve", "skills.installs.approve", "skills.allow_revoked"]),
  // T-25: publishing to corev-skills, as the person's own GitHub account.
  ...of("skills.publish", ["skills.publish.state", "skills.publish.checks", "skills.publish.draft", "skills.publish.plan", "skills.publish.open", "skills.publish.connect", "skills.publish.disconnect", "skills.publish.ask"]),
  ...of("webhook", ["skills.publish.forget"]),
  ...of("memory.view", ["memory.list", "memory.export"]),
  ...of("memory.manage", ["memory.entry.create", "memory.entry.update", "memory.entry.delete", "memory.tab.create", "memory.tab.delete", "memory.tab.rename", "memory.tab.reorder", "memory.import", "memory.import.preview"]),
  ...of("memory.approve", ["memory.proposal.approve", "memory.proposal.dismiss"]),
  ...of("connectors.manage", [
    "settings.patch", "connectors.save", "connectors.delete", "connectors.test", "connectors.probe", "prices.set", "prices.refresh",
    "hosts.add", "hosts.update", "hosts.remove", "hosts.test",
    "github.finish", "github.manifest", "github.pick", "github.remove", "github.login.start", "github.login.cancel", "github.logout",
  ]),
  ...of("policy.manage", ["policy.set"]),
  ...of("integrations.manage", [
    "governance.alerts.channels", "governance.alerts.channel.create", "governance.alerts.channel.update", "governance.alerts.channel.delete", "governance.alerts.channel.test",
    "governance.alerts.subscriptions", "governance.alerts.subscription.create", "governance.alerts.subscription.update", "governance.alerts.subscription.delete",
    "governance.alerts.delivery", "governance.alerts.log", "governance.alerts.retry",
    "integrations.email.get", "integrations.email.save", "integrations.email.remove", "integrations.email.verify", "integrations.email.test", "integrations.email.sender", "integrations.email.log",
  ]),
  ...of("audit.view", ["audit.list"]),
  ...of("webhook", ["triggers.webhook", "alerts.raise", "worker.ping"]),
  // System → Maintenance (src/api/system.ts): main runs these in every worker; no person calls them directly.
  ...of("webhook", ["system.check", "system.vacuum", "system.prune", "system.retention"]),
  // M7 integrations: each part lists its own methods (src/integrations/areas.ts).
  ...INTEGRATION_PERMS,
};
