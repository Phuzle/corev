# corev-enterprise

How to run `corev-enterprise` for a team: the master key, the first admin, sign-in methods, sessions, organizations, teams, roles, policies, the IP allowlist, API tokens and the audit log. For what the two editions include and how they are licensed, see [editions](editions.md). Install steps for each method apply once corev is released; see [install](install.md).

## The master key

Every organization has its own data key. The master key wraps those data keys and seals the instance's own secrets (sign-in client secrets and the SMTP password). `corev-enterprise` won't start without one.

Give it one of these:

| Variable | Value |
| --- | --- |
| `COREV_MASTER_KEY` | 32 bytes, as base64 or as 64 hex characters |
| `COREV_MASTER_KEY_FILE` | path to a file holding the same |

Create a key:

```bash
openssl rand -base64 32 > master.key
chmod 600 master.key
```

```bash
COREV_MASTER_KEY_FILE=/etc/corev-enterprise/master.key corev-enterprise serve
```

With Docker, mount the key as a secret:

```bash
docker run -p 4985:4985 -v corev:/data \
  -e COREV_MASTER_KEY_FILE=/run/secrets/corev_master_key \
  ghcr.io/phuzle/corev-enterprise
```

The Homebrew service for `corev-enterprise` reads the key from `$(brew --prefix)/etc/corev-enterprise/master.key` and keeps its data in `$(brew --prefix)/var/corev-enterprise`. Create the key file before you start the service.

Keep the key safe and keep it the same:

- Without it, corev can't open any organization's secrets. With a different key, corev starts but can't open any organization.
- corev has no command to change the master key. A passphrase can't replace it in Enterprise.
- Back the key up apart from the data folder. See [backup](backup.md).

## First run and the first admin

While there is no instance admin, corev makes a one-time setup link when it starts. It keeps the link out of its output and log, which others may read (`docker logs`, a log shipper), and writes it to `setup-link` in the data folder, a file only corev's user can read. The log says where it is:

```text
corev: no instance admin yet. The one-time setup link is in /home/corev/.config/corev/setup-link (only this user can read it). …
```

`corev-enterprise up` also prints the link on the terminal you ran it from. With `serve` or Docker, read the file:

```bash
cat ~/.config/corev/setup-link                   # or $COREV_HOME/setup-link
docker exec <container> cat /data/setup-link     # Docker
```

The link uses the public URL once one is set (see [sign-in settings](#sign-in-settings)), and before that the first `--allow-host` name when `--public-port` is 443 or 80. A new link is made at each start and the old one stops working. A link expires after 24 hours: restart corev for a new one. The file is deleted once someone becomes the admin.

On the setup page you add at least one sign-in method (and the instance email, for email sign-in), then sign in. Whoever signs in through the link becomes the instance admin and the link stops working. Anyone with the link can claim the instance: don't copy it anywhere others can read.

Instance admins manage the instance from the **Instance** group in the sidebar: **Organizations**, **Users**, **Sign-in providers** and **Instance email**, plus the **System** page (capacity and the instance audit log). Instance admins are not members of an organization unless someone adds them.

## Users and instance admins

**Instance → Users** lists everyone with an account on this server: how they sign in, their organizations and when they last signed in. Only instance admins see it.

**Make or remove an admin.** An instance admin can make anyone whose account is on an instance admin too, and remove one. The person's roles in organizations don't change. The last instance admin whose account is on can't be removed, also not by two admins removing each other at the same moment.

**Turn an account off** when someone shouldn't be able to use this server at all. At once:

- They're signed out everywhere, and can't sign in by any method, accept an invite or use a setup link.
- Their API tokens are revoked in every organization, for good, and the apps they connected over MCP are disconnected.
- A linked chat account can't act as them any more.
- Their organizations, teams and roles stay as they are. Reviews they already started run on, because those belong to the organization.

You can't turn off your own account, or the last instance admin's. **Turn on** gives back sign-in with the same organizations and roles, and instance admin if they were one. Tokens and connected apps don't come back: they make new ones.

To take away access to one organization only, suspend or remove the person there (see [members and invites](#members-and-invites)).

Over the API, with an instance admin's session: `GET /api/instance/users`, and `PUT /api/instance/users/<id>` with `{"instance_admin": true}` or `{"disabled": true}`. Every change is in the instance [audit log](#audit-log).

### When no admin can sign in

Run this on the server, as the user corev runs as and with the same settings (`COREV_HOME`, and `COREV_DATABASE_URL` with PostgreSQL):

```bash
corev-enterprise admin reset
docker exec <container> corev-enterprise admin reset     # Docker
```

It prints a new one-time setup link and writes it to `setup-link` in the data folder. corev can keep running. Open the link in a browser where you're signed out of corev, repair the sign-in method if that was the problem, and sign in: you become an instance admin. Existing admins stay admins and nobody is signed out.

The link works once, for 24 hours, also after a restart; running the command again replaces it. There is no way to do this over the network: it needs access to the server's data. Anyone with that access can use it, so protect the server and its database accordingly. The reset is in the instance audit log, with `cli` as the actor.

If corev listens on another port and has no public URL set, add `--port=<port>`.

## Sign-in methods

There are no passwords. People sign in with a provider or an email link or code. Set them up in **Instance → Sign-in providers**.

Each redirect provider needs a client ID and client secret from the provider, and the provider needs corev's callback URL:

```text
<public URL>/api/auth/<provider id>/callback
```

The page shows the exact callback URL for each provider. The provider id is `github`, `gitlab` or `slack` for those three, and the id you choose for an OpenID Connect provider (2 to 32 lowercase letters, digits or dashes). Every redirect sign-in uses PKCE with S256.

| Method | Where to create the app | Scopes corev asks for | Options |
| --- | --- | --- | --- |
| GitHub | An OAuth app on github.com or GitHub Enterprise Server | `read:user user:email`, plus `read:org` when you limit sign-in to orgs | GitHub Enterprise URL; allowed GitHub orgs (only their members may sign in) |
| GitLab | An OAuth application on gitlab.com or a self-managed GitLab | `read_user` | GitLab URL |
| Slack | A Slack app with Sign in with Slack (OpenID Connect) | `openid email profile` | Slack team ID, to allow only one workspace |
| OpenID Connect | Any issuer with discovery, the authorization code flow and PKCE | `openid email profile` by default; `openid` and `email` are always included | Issuer URL, scopes, trust email |
| Email | The instance's SMTP server (**Instance → Instance email**) | none | A link, a 6-digit code, or both; expiry 5 to 60 minutes (default 15) |

OpenID Connect has presets that fill in the issuer pattern and scopes:

| Preset | Issuer | Notes |
| --- | --- | --- |
| Google Workspace | `https://accounts.google.com` | Create an OAuth client (Web application) in Google Cloud. |
| Okta | `https://<your-org>.okta.com` | An OIDC Web App integration; the org or a custom authorization server URL. The preset asks for `groups` too. |
| Microsoft Entra ID | `https://login.microsoftonline.com/<tenant-id>/v2.0` | A Web platform app. Entra sends no `email_verified` claim, so the preset turns on "trust email". |
| Keycloak | `https://<host>/realms/<realm>` | A confidential client with the standard flow on. |
| Authentik | `https://<host>/application/o/<slug>/` | A confidential OAuth2/OpenID provider and an application for it. |

Use **Test** on an OpenID Connect or Slack provider to check that corev can read the issuer's discovery document before anyone signs in. Provider URLs must use `https` (plain `http` only to this machine).

What a sign-in checks:

- The email must be verified by the provider. "Trust email" accepts the `email` claim without `email_verified`; turn it on only for an issuer whose directory controls every address.
- A sign-in finds the person by provider and subject, else by the same verified email (and links the new method to that account), else creates an account if sign-up allows it.
- Sign-up is **restricted** by default: a new account needs an invite, an email domain that auto-joins an org, or the setup link. **Open** lets anyone with a verified email in, with no org until someone adds them.

Email sign-in sends a one-time link and/or code. A new request ends the old ones, a link or code works once, and five wrong codes end a code. Sign-in is rate-limited: 30 sign-in requests and 20 failures per IP per 10 minutes, 5 emails and 10 wrong codes per address per 15 minutes.

## Sign-in settings

In **Instance → Sign-in providers**:

| Setting | Default | Range |
| --- | --- | --- |
| Public URL | the address the request came in on | scheme and host only, like `https://corev.example.com` |
| Session lifetime | 7 days | 1 to 90 days |
| Idle timeout | 12 hours | 1 hour to 30 days |
| Sign-up | restricted | restricted or open |

Set the public URL when corev runs behind a proxy or on a public name. Callback URLs, invite links and email links are built from it.

## Sessions and cookies

A session is a random token in the `corev_sid` cookie: `HttpOnly`, `SameSite=Lax`, and `Secure` when corev is served over TLS (directly, behind a trusted proxy, or when the public URL starts with `https`). corev stores only the token's SHA-256. A session ends at its lifetime, after the idle timeout, at sign-out, or when revoked. Signing in replaces the browser's previous session.

Each person sees their sessions under **My sessions** in the user menu (device, IP, method, last seen) and can end any of them, or all but the current one. When someone signs in from a browser corev hasn't seen for them, corev records it in the audit log, raises the `auth.signin.new_device` alert in their orgs, and emails them if instance email is set up.

Writes from the page also need the `X-Corev: 1` header, which another site can't send. See [threat model](threat-model.md).

## Behind a TLS proxy

Run corev on plain HTTP behind a reverse proxy that terminates TLS, and tell corev three things:

```bash
COREV_TRUST_PROXY=1 corev-enterprise serve \
  --host=0.0.0.0 \
  --public-port=443 \
  --allow-host=corev.example.com
```

- `COREV_TRUST_PROXY=1`: take the client's IP from the rightmost `X-Forwarded-For` entry (the one your proxy adds) and treat `X-Forwarded-Proto: https` as TLS, so cookies get `Secure`. Set it only when every request reaches corev through that proxy: otherwise clients can choose their own IP.
- `--allow-host` (or `COREV_ALLOWED_HOSTS`, comma-separated): corev answers only requests whose `Host` header it knows. The proxy must pass the original `Host` header.
- `--public-port=443` (or `COREV_PUBLIC_PORT`): the port browsers use, so a `Host` without a port is accepted.

Also set the public URL in the sign-in settings to `https://corev.example.com`. See [running](running.md) and [configuration](configuration.md) for the other flags.

## Organizations

An organization is a tenant: its own database, data key and worker process, its own connectors, git hosts, agents, skills, memory, reviews and audit log.

- **Create**: instance admins only, in **Instance → Organizations**. Name it and pick the first Owner: an existing user, an email address (they join when they first sign in with it), or yourself.
- **Rename**: instance admins, or the org's Owners.
- **Delete**: instance admins (type the org's name to confirm), or the org's Owners. Deleting removes the org's folder and everything in it.

An org's access settings:

| Setting | Where | Who can change it |
| --- | --- | --- |
| Allowed email domains (a domain also covers its subdomains) | **Organization → Invites** | `members.manage` |
| Auto-join role for those domains (never Owner) | **Organization → Invites** | `members.manage` |
| Required sign-in method | **Organization → Sign-in** | Owners (`org.manage`) |
| IP allowlist | **Organization → Sign-in** | Owners (`org.manage`) |
| Team-scoped repos | **Organization → Sign-in** | Owners (`org.manage`) |

With allowed domains set, invites and auto-join only accept those domains. Auto-join adds anyone who signs in with a verified email in those domains (and with the required method, if set) at the auto-join role.

With a required sign-in method, a session that signed in another way can't open the org; the person sees which method to use. API tokens aren't affected. corev refuses to save a required method other than the one you signed in with.

## Members and invites

Everyone in an org can see its members and teams. People with `members.manage` also see each member's sign-in identities and can:

- change a member's role, suspend or restore them, or remove them;
- invite by email: one person, one use, valid 7 days. Without instance email, corev returns the links to share yourself. A new invite to the same address replaces the pending one;
- make an invite link: a role, teams, a label, a use limit (default 25, 0 for none) and an expiry (default 7 days, or never).

corev keeps only a hash of each invite, so a link is shown once. Accepting happens after sign-in at `/invite/<token>`. An email invite only works for that address.

Rules that always apply:

- You can give a role only if you hold every permission it has. Only Owners can make Owners or change an Owner.
- An org always keeps at least one active Owner.
- Nobody changes their own role, except an Owner stepping down while another Owner remains. Nobody suspends themselves. Anyone can leave.
- Removing or suspending someone revokes their API tokens in that org.

## Teams

A team sits on top of roles inside an org. Create and edit teams in **Organization → Teams** (`members.manage`). A team can grant:

- **Repo patterns** like `github:acme/*` or `gitlab:acme/**`. `*` stays within one path segment; `**` crosses segments. Repo keys look like `github:owner/repo`, `gitlab:group/project`, `gitea:host/owner/repo` and `local:/path/to/repo`.
- **Agent groups** and **model connectors** its members may use (or all).
- **Budgets**: tokens per day, cost per month (USD) and reviews per day.

How they combine for a member:

- Owners and Admins see every repo and aren't limited by team grants.
- Everyone else sees the repos of all their teams' patterns. A member in no team, or only in teams without patterns, sees every repo unless the org turned on **team-scoped repos**, which leaves them none.
- Agent groups and connectors are the union across the member's teams; one team without a limit means no limit.
- Budgets apply to everyone, Owners included: each team's budget and the member's own budget (set on the member, `policy.manage`), beside the org's limits.
- Each team is also a policy layer. See [policies](#policies).

## Roles and permissions

Each org member has one role. The roles nest: each one has everything the one below it has. **Organization → Roles** shows the same matrix.

| Permission | Owner | Admin | Maintainer | Reviewer | Viewer |
| --- | :-: | :-: | :-: | :-: | :-: |
| `review.view` | yes | yes | yes | yes | yes |
| `memory.view` | yes | yes | yes | yes | yes |
| `review.run` | yes | yes | yes | yes | |
| `review.post` | yes | yes | yes | yes | |
| `review.act` | yes | yes | yes | yes | |
| `mcp.use` | yes | yes | yes | yes | |
| `review.autopost` | yes | yes | yes | | |
| `review.edit_description` | yes | yes | yes | | |
| `repos.manage` | yes | yes | yes | | |
| `agents.manage` | yes | yes | yes | | |
| `skills.manage` | yes | yes | yes | | |
| `skills.publish` | yes | yes | yes | | |
| `memory.manage` | yes | yes | yes | | |
| `memory.approve` | yes | yes | yes | | |
| `members.manage` | yes | yes | | | |
| `policy.manage` | yes | yes | | | |
| `approvals.manage` | yes | yes | | | |
| `connectors.manage` | yes | yes | | | |
| `integrations.manage` | yes | yes | | | |
| `audit.view` | yes | yes | | | |
| `org.manage` | yes | | | | |

What each permission allows:

| Permission | Allows |
| --- | --- |
| `review.view` | See reviews, findings, diffs, costs and guardrail events for repos in your teams |
| `review.run` | Start, estimate and cancel reviews; preview a change; mark findings |
| `review.post` | Post reviews, suggested descriptions and CI comments to the PR; file issues from findings |
| `review.act` | Connect their own GitHub account and [review, reply and resolve as themselves](git-hosts.md#review-as-yourself) (the `review.act_as_self` policy must allow it too) |
| `review.autopost` | Start runs that post without a person approving (the `posting.autopost_allowed` policy must allow it too) |
| `review.edit_description` | Apply corev's suggested title and description to the PR, and apply, edit, dismiss or remove [corev's part of a description](git-hosts.md#pr-descriptions) (the `review.edit_description` policy must allow it too) |
| `memory.view` | Read and export memory |
| `memory.manage` | Add, edit, delete and import memory |
| `memory.approve` | Approve or dismiss memory proposals |
| `repos.manage` | Repo setup, local repos, triggers (webhooks and polling), delete reviews |
| `agents.manage` | Agents and agent groups |
| `skills.manage` | The org's [skill](skills.md) library and its sources |
| `skills.publish` | [Publish a skill](skills.md#publish-a-skill) from their own GitHub account (the `skills.publish_public` policy must allow it too) |
| `connectors.manage` | Org settings, model connectors and prices, git host accounts, the GitHub App |
| `integrations.manage` | Alert channels and subscriptions, org email, chat apps, issue trackers, the MCP call log |
| `policy.manage` | Policies at org, team and repo level; member budgets; MCP settings |
| `approvals.manage` | [Approval rules](#approval-rules), and enforcing them on GitHub |
| `members.manage` | Members, teams, invites, allowed domains and auto-join; see and revoke anyone's API tokens |
| `audit.view` | The org audit log |
| `mcp.use` | corev's MCP server |
| `org.manage` | Rename or delete the org; its required sign-in method, IP allowlist and team-scoped repos |

Checks that take a repo (`review.*`, setup, triggers) also need the repo to be in the member's teams. Every call into an org's worker is checked against a table of methods and the permission each needs; a method missing from the table is refused.

Instance admin is not a role: it is a flag on the person, for the instance settings above. See [users and instance admins](#users-and-instance-admins).

## Approval rules

**Organization → Approval rules** says who has to approve a pull request before it merges. corev's own reviews never count: only people approve.

A rule has:

- where it applies: the organization, the repositories of one team, or one repository;
- the branches pull requests merge into, such as `main` or `release/*` (a `*` stands for any text without a `/`), and optionally files: the rule then applies only when one of them changes;
- how many approvals it needs, 1 to 6, from anyone who can write to the repository or from teams and people you pick;
- **Ask again after new commits** (on by default): only approvals of the latest commit count, and only those given since the pull request was last pointed at another branch;
- **Count the author's own approval** (off by default). GitHub never lets authors approve, so they do it in corev, and it counts for this rule only.

Every rule that applies has to be met. The review panel of a pull request shows each one, who approved, and which approvals don't count and why. Everyone can read the rules; changing them needs `approvals.manage` and a signed-in person, and each change is in the audit log.

What counts:

- corev reads approvals from GitHub, so it doesn't matter where someone approved. Each person counts once, and a dismissed approval doesn't count.
- For teams and people you pick, corev matches the GitHub account someone signed in with or [connected](git-hosts.md#review-as-yourself), by GitHub's number for it and not by name. An approval from an account it can't match doesn't count. Members who left, are suspended or are Viewers don't count either.
- Someone who asks for changes doesn't hold back a rule, and someone who pushed commits to another person's pull request can still approve it.

Approval rules work with GitHub for now.

### Enforce on GitHub

On its own a rule shows what is missing but stops nobody. **Enforce on GitHub** makes GitHub hold back the merge, one repository at a time. It needs the workspace's own [GitHub App](git-hosts.md#github-app) with two more permissions, Administration and Checks (both read and write), which an owner accepts on GitHub.

Before it writes anything, corev shows what it will change and how many open pull requests will have to wait. It then:

1. puts its checks on the open pull requests. Each branch or pattern your rules name has one of its own, such as `corev/approvals (main)` and `corev/approvals (release/*)`;
2. adds a ruleset for each of them, such as `corev approvals (main)`. It requires that branch's check, from corev's app only, and a pull request, and it blocks force pushes and deleting the branch.

It touches no other ruleset, and keeps rules and checks that other people add to its own. **Stop** deletes its rulesets, unless other people added something to one. If corev has no access to the repository any more, **Stop** asks whether to drop its record only; you then delete the rulesets on GitHub yourself. If someone changes or deletes one on GitHub, or your rules name other branches, the page says so and offers to put it right.

Know before you turn it on:

- If corev is down or can't reach GitHub, the check can't turn green and merges wait. A check that is already green stays green until corev can reach GitHub again. An admin can turn the rulesets off on GitHub.
- Nobody can push straight to these branches, force push or delete them, also branches like `release/1` that a pattern covers.
- Creating a branch isn't checked. Anyone who can write to the repository can make a new branch that your rules cover, with anything in it: one behind a pattern such as `release/*`, or one a rule names that doesn't exist yet.
- corev looks for changes every 45 seconds, and sooner with a [webhook](git-hosts.md#triggers), so a check can be that far behind. When someone loses access to the repository, their approvals stop counting within about ten minutes for a rule that asks for anyone who can write. Teams and people you pick count while they are active members of the organization in corev, whatever their access on GitHub.
- When corev can't count a pull request's approvals for more than a moment, its check goes back to waiting.
- A green check for one branch says nothing about another: a commit that is green for `release/*` still waits on `main`. Branches behind the same pattern share a check, though. Anyone who can write to the repository can make a branch such as `release/tmp`, get a green check there, sometimes without any approval, and merge the same commit into `release/1` before corev looks. Name the branches that matter one by one, such as `main` and `release/1`, and each gets its own check.
- Two branches or patterns that differ only in upper and lower case can't both be enforced, because GitHub may take their checks for the same one. GitHub allows 75 rulesets in a repository.
- corev can check up to 3,000 open pull requests in a repository, and up to 5,000 reviews and 5,000 events (labels, assignments and so on) on one. Above that, checks go back to waiting.
- If someone sets a commit status with the same name as corev's check, GitHub may ask for both. That can hold up a merge, never let one through; a new commit clears it.
- A branch with GitHub's merge queue can't be enforced yet.
- If you forget the GitHub App, or change the GitHub address, GitHub would wait forever. corev refuses both until you stop enforcing. Before you delete an organization or remove corev, stop enforcing too, or delete the rulesets on GitHub.

## Policies

Policies set the defaults and limits of reviews, posting, models, guardrails and data. They resolve through layers, highest first:

```text
instance → organization → team → repo → run
```

- At each layer a value is a default (lower layers may change it) or **locked** (lower layers can't, and writes below are refused).
- Values from different layers combine per setting: the lower value wins, lists add up, text adds up, or the smallest or largest wins. A team can't raise an org's cap, and a repo can't lower an org's floor.
- Each setting lists the layers that may set it. Some are instance-only (capacity, outbound requests), some stop at the org (memory auto-accept, data retention).
- The team layer applies to the acting member's teams, in team-name order.
- The run layer is what someone picks in the run dialog.

Edit them on **Governance → Policies** (`policy.manage`), with a scope switch for org, team and repo. The instance layer is shown there read-only; instance admins set it through the API (`PUT /api/instance/policy/<key>`) and capacity on the **System** page. Every change is audited. The full list of settings is in [configuration](configuration.md).

## Limits and guardrails

**Governance → Limits & guardrails** holds the policy keys that cap spend and protect code. In Enterprise they work at the instance, org, team and repo layers like any policy.

| Group | Keys | What they do |
| --- | --- | --- |
| Budgets | `limits.daily_tokens`, `limits.monthly_cost_usd`, `limits.reviews_per_day` | A run doesn't start once one is reached; a warning at 80%. Team and member budgets apply too. |
| Run size | `limits.run_budget_tokens`, `limits.max_files`, `limits.max_bundle`, `limits.max_agents` | Caps per run |
| Concurrency | `limits.concurrent_reviews`, `limits.concurrent_model_calls`, `limits.concurrent_sandboxes` | Per org, within the instance's capacity |
| Redaction | `guardrails.redact_secrets` (on), `guardrails.redact_emails` (off), `guardrails.redact_patterns` | Masks values in diffs and files before a model sees them |
| Never send | `guardrails.never_send_paths` | Files never read or sent to a model, on top of the built-in list (`.env*`, keys, certificates, credential files) |
| Suggestions | `guardrails.forbidden_suggestions` | Findings whose suggestion matches a pattern are dropped |
| Repo scope | `guardrails.repo_scope` | Repos posting is allowed for; empty means any |
| Posting | `posting.enabled`, `posting.autopost_allowed` (off), `posting.min_severity`, `posting.max_comments` | What may be posted, and whether without approval |
| Models | `models.local_only`, `models.allowed_connectors`, `models.default` | Which connectors and models may run |
| Outbound | `guardrails.outbound_allow_private` (off), `guardrails.outbound_private_ranges`, `guardrails.outbound_allow_http` (off) | Instance only. Whether connectors, git hosts and webhooks may reach private networks or plain `http`. Cloud metadata addresses are always refused. |
| Local repos | `repos.local_paths` (empty) | Instance only, set under **Governance → Policies** at the instance level. Folders on the server under which orgs may add and review local git repos. Empty means local repos are off. |

In Enterprise the outbound settings start off: a connector at `http://10.0.0.5` is refused until an instance admin allows plain `http` and that range. See [threat model](threat-model.md) for what each guardrail covers and what it doesn't.

## IP allowlist

An org's Owners can limit where the org is opened from: a list of IPv4 and IPv6 addresses and CIDR ranges (up to 200), in **Organization → Sign-in**.

- It applies to every request into the org: sessions, API tokens and MCP clients. Outside the list, the org is hidden from that session (it shows as blocked, with the reason).
- corev refuses to save a list that doesn't contain your own current address.
- Behind a proxy, set `COREV_TRUST_PROXY=1` (see [above](#behind-a-tls-proxy)); otherwise corev sees the proxy's address for everyone.

## API tokens

API tokens let CI, the CLI and MCP clients act in one org. Make them in **Organization → API tokens**.

```bash
export COREV_SERVER=https://corev.example.com
export COREV_TOKEN=corev_<id>_<secret>
corev review https://github.com/acme/web/pull/42
```

- A token has a name, scopes and an expiry (default 90 days, 1 to 3650, or never). Scopes are permission names from the table above, at most what you hold.
- It acts as you, in that org only. What it can do is its scopes narrowed by your role today, within your teams' repos and grants, under your budgets. Demoting you narrows your tokens; removing or suspending you revokes them, and turning your account off revokes them in every org.
- Only people make tokens; a token can't make another.
- The token is shown once. corev stores its SHA-256 and shows only the `corev_<id>` prefix afterwards.
- Everyone sees and revokes their own tokens; `members.manage` sees and revokes everyone's in the org.
- Requests with a revoked or expired token are refused and logged as `token.rejected` (at most once a minute per token and reason).

For CI setup see [ci](ci.md). MCP clients can use a token with the `mcp.use` scope, or sign in through corev's OAuth flow; see [mcp](mcp.md).

## Audit log

corev records who did what, with the actor, target, time and IP. Secret values never go into the log.

- **Organization → Audit log** (`audit.view`): the org's sign-ins, members, teams, invites, tokens and settings, merged with its own log of connectors, agents, policies, reviews started and posted, memory changes and guardrail events. Filter by person, action, time and text, and download it as CSV.
- **System → Audit log** (instance admins): the instance's log, across orgs: sign-ins and failed sign-ins, instance settings, instance admins added and removed, accounts turned off and on, admin resets, organizations created and deleted, capacity changes and worker exits.

corev never prunes either log.
