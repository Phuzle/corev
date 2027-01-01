# Git hosts

How corev connects to GitHub, GitLab, Gitea and Forgejo, Bitbucket, Azure DevOps and local git repos: what each one needs, how corev posts its reviews there, how reviews start on their own (polling and webhooks), and how CI results feed into a review. All of it is set up per workspace (per organization in Enterprise) on the **Git hosts** page.

## What corev does on a git host

corev reads the change (title, description, diff, files at the base and head commits) and, when you post, writes comments. On every host it:

- posts comments only. Its agents never approve, request changes, vote, merge, or touch reviewers, labels or state. A person can [review from corev as themselves](#review-as-yourself).
- starts the review with a line saying an AI agent wrote it, and which model.
- puts comments the host refuses as line comments into the summary, so nothing is dropped silently.
- makes one other edit, to a pull request's description, in two ways. **Apply to PR** on a suggested description replaces the title and description when you click it. [PR descriptions](#pr-descriptions) add a part of corev's own and leave the author's text alone. Both need the **Allow Apply to PR** policy (`review.edit_description`), which is off by default.

| Host | Sign-in | Posts | Triggers | CI-aware |
| --- | --- | --- | --- | --- |
| GitHub, GitHub Enterprise Server | `gh` CLI, token, or your own GitHub App | one comment-only review | polling, webhooks | checks, statuses, Actions logs |
| GitLab, self-managed GitLab | `glab` CLI or token | discussion threads and a summary note | polling, webhooks | pipelines, job logs |
| Gitea, Forgejo, Codeberg | token, or user name and password | one comment-only review | polling, webhooks | commit statuses (no logs) |
| Bitbucket Cloud and Data Center | access token, or user name and password/API token | inline comments and a summary comment | polling, webhooks | Cloud Pipelines logs; commit statuses |
| Azure DevOps Services and Server | personal access token (Server: basic auth too) | one thread per comment and a summary thread | polling, webhooks | Azure Pipelines logs; statuses |
| Local git repo | none | nothing: copy the review as Markdown | none | none |

A workspace's **Allowed orgs and groups** (on the **Repositories** page) apply on every host: corev refuses to fetch, review or post anything owned by someone else.

### The review panel on a pull request

Opening a pull request on the **Pull requests** page shows where its review stands: what the host's own rule still needs before a merge, who reviewed and how, corev's runs on it, and the review threads with their file, line and link. On GitHub you can also [review, reply and resolve from it](#review-as-yourself), with your own account; on other hosts, use the link to do that there.

What each host can tell corev:

| Host | Needed to merge | People | Threads |
| --- | --- | --- | --- |
| GitHub | whether a review is still required, not how many | yes | open and resolved |
| GitLab | approvals left and the rules they belong to. Community Edition has no approval rules. | yes | open and resolved |
| Gitea, Forgejo | approvals given and needed on the base branch | yes | open and resolved, from the first 10 reviews with comments. Older servers don't say which are resolved. |
| Bitbucket Cloud | the repo's merge checks for the base branch. Reading them takes a token with **Repositories: Admin**. | yes | open and resolved, for comments on the diff |
| Bitbucket Data Center | what the server says holds the merge back, for corev's account | yes | open and resolved. Older servers don't say which are resolved. |
| Azure DevOps | the branch policies that block a merge | yes, with required reviewers | open and resolved |

When a host doesn't offer something, or the token may not read it, that part of the panel says so and why, and the other parts still show. corev shows up to 50 people and 200 threads, and says when there are more. Links go only to the pull request's own host. The host's answer is kept for a minute, and closed or merged pull requests show no merge rule.

The panel is open to whoever may see the pull request. In Enterprise that means members whose teams have the repo, and a run that also covers a repo they can't see isn't listed.

### Review as yourself

On GitHub, **Your review** on the review panel approves, requests changes or comments, and each thread has **Reply** and **Resolve**. They use your own GitHub account, so GitHub shows them as yours and counts them like any other review.

- It needs the workspace's own [GitHub App](#github-app), installed on the repository. Apps created before corev had this can't connect people: **Git hosts → GitHub** says so and how to create the app again.
- The first time, corev asks you to connect your account on GitHub. See it, or disconnect it, under **Your git accounts** in the menu with your name.
- corev uses your account only when you click. No agent, trigger, chat command, API token or MCP client can, and nobody else can either, admins included.
- It reaches only what both you and the app can: repositories where the app is installed and you have access.
- Your review goes on the commit you were looking at. If new commits came meanwhile, nothing is posted and corev shows you what changed.
- GitHub doesn't let anyone approve their own pull request or request changes on it; you can comment. In Enterprise an [approval rule](enterprise.md#approval-rules) can count your own approval, in corev only.

The **Review as yourself** policy (`review.act_as_self`, on by default) turns this off for an organization, a team or a repo. Enterprise also needs the `review.act` permission. Each action is in the audit log with who did it.

### Reviews only you can see

In corev-enterprise, **Review → Only for me** on the panel (or the switch in **New review**) runs a review of one pull request that nobody else sees, whatever their role. It raises no alerts, files no issues, adds nothing to memory, and later reviews don't build on it. The audit log still says that you started one, and its cost counts in usage and budgets like any other.

**Post as yourself** puts it on the pull request with your GitHub account. It still starts with the line that says an AI agent wrote it. From then on everyone who can see the repository sees the review in corev. A private review you never post is deleted when you leave the organization, or after the organization's usual retention.

## GitHub

Open **Git hosts → GitHub** and pick **Who acts on GitHub**:

| Actor | Posts as | Needs |
| --- | --- | --- |
| **gh CLI** (default) | you | a `gh` login. Works where the org blocks third-party apps. |
| **Token** | you | a fine-grained token: Pull requests read & write, Contents read. |
| **GitHub App** | `<app>[bot]` | your own app, created from this page and installed on the repos to review. |
| **Off** | | GitHub isn't used in this workspace. |

### gh CLI

Each workspace runs `gh` with its own home folder, so it doesn't see the `gh` login in your terminal. Click **Log in with GitHub**: corev runs `gh auth login --web` for that workspace, shows a one-time code, and you approve it on GitHub. If you're logged in to several accounts, set **gh account**.

In corev Personal you can instead turn on **Settings → Use this computer's logins**. The workspace then uses the `gh` and `glab` logins you already have on this computer, plus `GH_TOKEN`, `GITHUB_TOKEN`, `GITLAB_TOKEN` and `GL_TOKEN` if set. Organizations in Enterprise can't use the server's own logins.

`gh` must be installed on the computer running corev. In Docker there is no `gh` login: use a token or a GitHub App.

### Token

Paste a fine-grained personal access token with:

| Permission | Access | For |
| --- | --- | --- |
| Pull requests | Read and write | reading PRs, posting reviews |
| Contents | Read | files and the repo tree |
| Checks, Commit statuses, Actions | Read | CI-aware reviews (optional) |

The token is stored encrypted and never shown again.

### GitHub App

Click **Create GitHub App**. corev uses GitHub's [manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest): GitHub creates a private app in your account, or in the org you name under **Create it in**, and hands its private key back to your corev. No corev server sits in between. GitHub then sends you on to install the app; pick the repos it may see.

The app asks for these permissions:

| Permission | Access |
| --- | --- |
| Pull requests | Read and write |
| Issues | Read and write, for [GitHub Issues](integrations.md#issue-trackers) |
| Contents, Metadata | Read |
| Checks, Commit statuses, Actions | Read |

The app's own webhook is off. Reviews start when you ask, by polling, or through a repo webhook you add (see [Triggers](#triggers)). Under **Repos corev reviews** you can narrow which of the app's repos show up in your lists and can be polled.

The app also lets people [connect their own account](#review-as-yourself). GitHub sends them back to the address corev had when the app was created: if that address changes, create the app again.

To let corev-enterprise [enforce approval rules on GitHub](enterprise.md#enforce-on-github), tick **Let corev enforce approval rules** when you create the app. It then also asks for Administration (read and write), and for Commit statuses with write. You can add both to an existing app later.

An app made with an older corev may lack some of these. Add them to the app on GitHub (app settings → Permissions & events), then accept the new permissions on each installation: Checks, Commit statuses and Actions for CI-aware reviews, Issues for GitHub Issues.

### GitHub Enterprise Server

Set **Host** to your server's name. corev then calls `https://<host>/api/v3`. All three actors work there.

### How posting works

corev posts one review with GitHub's `COMMENT` event, with the findings as line comments. If GitHub refuses the review because a line isn't in the diff, corev posts the summary again with every comment listed in it.

## GitLab

Open **Git hosts → GitLab** and pick:

| Actor | Posts as | Needs |
| --- | --- | --- |
| **glab CLI** (default) | you | a `glab auth login` |
| **Token** | you | a personal, group or project access token with the `api` scope |
| **Off** | | GitLab isn't used in this workspace |

As with `gh`, a workspace's `glab` runs with its own home folder. Paste a token, or in Personal turn on **Settings → Use this computer's logins**. Saving a token switches GitLab to it.

For self-managed GitLab, set **Host**. corev calls `https://<host>/api/v4`.

### How posting works

GitLab has no review object. Each finding becomes a discussion thread on its line in the diff, and the summary is one note. Before posting, corev checks that the merge request's head, base and start commits still match the reviewed ones; if someone pushed in between, it posts nothing and asks you to re-run. A line comment GitLab refuses becomes a general thread saying where it belongs.

GitLab runs a line that starts with a slash, such as `/approve`, as a command of whoever wrote it. corev puts a space before any such line in what it sends, so nothing it posts can approve, merge or assign.

## Gitea and Forgejo

Under **Git hosts → Gitea / Forgejo**, add an account. Codeberg (`codeberg.org`) is known without setup; for your own server enter its **Host**.

| Field | |
| --- | --- |
| Host | e.g. `codeberg.org`, `git.example.com:3000` |
| API base | only when it isn't `https://<host>/api/v1`: plain http, another port, or a sub-path install |
| Access token | Settings → Applications → Generate token |
| User name and password or token | basic auth, if you don't use a token |

Token scopes:

| Scope | For |
| --- | --- |
| `read:user` | the account check |
| `read:issue` | the review lists |
| `read:repository` | reading PRs, files and what the base branch requires |
| `write:repository` | posting |

corev posts one review with the `COMMENT` event. Gitea takes a review's comments all or none: if it refuses them, corev posts the summary with every comment listed in it.

Links like `https://codeberg.org/owner/repo/pulls/12` and short forms like `codeberg.org/owner/repo#12` both work.

## Bitbucket

Under **Git hosts → Bitbucket**, add an account. Leave **Server URL** empty for Bitbucket Cloud; for Data Center, set it to the server's base URL.

| | Cloud | Data Center |
| --- | --- | --- |
| Access token | a workspace, project or repository access token with Pull requests: Write | an HTTP access token |
| Basic auth | your Atlassian email and an API token, or user name and app password | user name and password or token |

Cloud permissions corev uses: Account: Read, Repositories: Read, Pull requests: Read and Write. Repositories: Admin is optional and only lets the [review panel](#the-review-panel-on-a-pull-request) show the merge checks. Data Center needs Repository read, and Repository write (or being the author) for **Apply to PR**.

Bitbucket has no review object. corev posts each inline comment on its own, then one summary comment. Each inline comment starts with an AI-agent marker, since it stands alone. Comments Bitbucket refuses are listed in the summary.

## Azure DevOps

Under **Git hosts → Azure DevOps**, add an account.

| Field | |
| --- | --- |
| Host | `dev.azure.com`, `<org>.visualstudio.com`, or your server |
| Organization URL | `https://dev.azure.com/your-org`, or the collection URL on Azure DevOps Server. Needed for the review lists and to tell organizations apart. |
| Personal access token | see the scopes below |
| User name and password | Azure DevOps Server with basic auth turned on. Services takes a personal access token only. |

PAT scopes:

| Scope | For |
| --- | --- |
| Code (Read) | reading PRs, files and branch policies |
| Code (Read & write) | posting |
| User Profile (Read) | the account check, when Organization URL is empty |
| Build (Read) | CI-aware reviews (optional) |

corev posts one active thread per inline comment, then a summary thread with no status, so it never blocks a "resolve all comments" branch policy. It never sets a reviewer vote. Azure DevOps refuses descriptions over 4,000 characters, so **Apply to PR** stops there.

Azure has no single diff for a pull request, so corev builds one from the last iteration's files. It reads at most 300 files and 512 KB per file; files past that are named in the diff with a note.

## Local git repos

Any git repo on the computer running corev, from any host. Add it on **Repositories → Add local repo** (an absolute path, or one starting with `~/`). corev reviews either its uncommitted changes, or its branch against the base (origin's default branch, else `main` or `master`).

Nothing is posted for local repos. Use **Copy as Markdown** on the review and paste it anywhere. In Docker, corev only sees folders you mount into the container.

In Enterprise, local repos are off until an instance admin lists the server folders they may come from (`repos.local_paths`, under **Governance → Policies** at the instance level). A repo must be inside one of those folders, after following symlinks, to be added or reviewed. Personal has no such limit.

## Several accounts and self-hosted servers

Gitea, Bitbucket and Azure DevOps take several accounts each, for example Codeberg plus your own Forgejo. corev picks the account whose host matches the change (for Azure, also its organization). Use **Test** on an account to ask the host who it acts as.

Every call to a git host (GitHub and GitLab with any **Host** too) goes through the instance's outbound policy. corev Personal may reach private addresses and plain `http://`; Enterprise refuses both unless an instance admin allows them under **Limits & guardrails** (Allow private addresses, Private ranges allowed, Allow plain http). A GitHub Enterprise Server or self-managed GitLab on a private network needs Allow private addresses, or its range under Private ranges allowed. See [configuration](configuration.md).

The workspace's GitHub and GitLab credentials go only to the **Host** set for each. A PR link or `host/owner/repo` on any other host is refused before a request is made; for another server, add it as its own account under **Connectors → Git hosts**.

corev sends a host's token only to that host: it follows pagination links and redirects only when they stay on the host you set.

## Triggers

By default a review starts only when someone asks: from the queue, a review link or ⌘K. Triggers start reviews on their own. Set them per repo: **Repositories**, open a repo (or **Add hosted repo** for one corev hasn't reviewed yet), then its Triggers section. Every trigger starts off.

| Trigger | Starts a review |
| --- | --- |
| When a PR opens | for every new pull request, and for a draft when it's marked ready. Tick the drafts box to review drafts too. |
| On new commits | on every push to an open pull request. Follow-up runs review what changed since the last run. |
| @corev comment | when someone allowed to (see below) comments `@corev review`, optionally `quick`, `standard` or `deep`, on a line of its own |
| Label | when the label you name is added to a pull request |

Each repo also sets the agent group, effort and mode for these runs: **Review only**, **Post after approval**, or **Auto-post**. Auto-post needs the **Auto-post allowed** policy; without it, or with the mode locked to something else, triggered reviews still run and wait for someone to post them.

When triggers are first turned on, corev notes the pull requests already open and reviews only what changes after that. Every decision (started, skipped and why, or denied) goes in the repo's trigger log.

### Who may use `@corev review`

- **Personal**: only host users on the repo's allowlist, added as `@username` in the Triggers section. The list holds `<host>:<login>` entries and applies in every repo of the workspace. Anyone else's command is logged as denied.
- **Enterprise**: the commenter's host login must belong to a member through a sign-in identity with that host, and that member needs `review.run` on the repo. The run then counts against that member's teams and budgets. Refusals go in the audit log.

corev ignores its own comments and quoted lines, so replying to a command doesn't repeat it.

### Polling

Polling works without a public address. corev lists the repo's open pull requests every few minutes (1 to 1,440, default 5) and sends the host's ETag, so an unchanged list costs the host nothing. Failed polls back off. Polling reads comments only when the comment trigger is on.

### Webhooks

Webhooks are instant, but the host must reach corev. Turn on **Webhook** for the repo, click **Make one** for a secret (shown once), and give the host:

- the **Webhook URL**: `https://<corev's public address>/hooks/<workspace>/<host>`, where `<host>` is `github`, `gitlab`, `gitea`, `bitbucket` or `azure`
- the secret
- content type `application/json`

**Rotate** makes a new secret; the old one stops working at once. Deliveries without a valid signature are refused (401) and logged. Redeliveries of the same delivery id are ignored. Bodies over 1 MiB are refused.

How each host's delivery is checked:

| Host | Header | Check |
| --- | --- | --- |
| GitHub | `X-Hub-Signature-256` | `sha256=` + hex HMAC-SHA256 of the raw body with the secret |
| GitLab | `X-Gitlab-Token` | equals the secret |
| Gitea, Forgejo | `X-Gitea-Signature` or `X-Forgejo-Signature` | hex HMAC-SHA256 of the raw body |
| Bitbucket Cloud and Data Center | `X-Hub-Signature` | `sha256=` + hex HMAC-SHA256 of the raw body |
| Azure DevOps | `Authorization` (basic auth) | the service hook's password equals the secret. A secret containing `:` must equal the whole `user:password`. |

All comparisons are constant-time. A delivery must also be about the repo whose secret verified it.

Events corev acts on:

| Host | Events |
| --- | --- |
| GitHub | Pull requests (opened, reopened, ready for review, synchronize, labeled), Issue comments and Pull request review comments (created), Check suites and Workflow runs (completed) |
| GitLab | Merge request events (open, reopen, update with new commits, label added, draft to ready), Comments, Pipeline events |
| Gitea, Forgejo | Pull request (opened, reopened, synchronized, label updated), Issue comment on a pull request |
| Bitbucket Cloud | `pullrequest:created`, `pullrequest:updated`, `pullrequest:comment_created` |
| Bitbucket Data Center | `pr:opened`, `pr:from_ref_updated`, `pr:modified` (drafts marked ready), `pr:comment:added` |
| Azure DevOps | Pull request created, Pull request updated, Pull request commented on |

GitHub's check suite and workflow run events and GitLab's pipeline events end a [wait for CI](#ci-aware-reviews) early. On the other hosts polling covers it.

Draft pull requests are skipped unless the drafts box is ticked. When a draft is marked ready, corev treats that as opening it. Bitbucket and Azure DevOps send the same event for that as for a new title, so corev has to have heard of the draft before: from its opened event, or from polling. A changed title or description alone starts nothing on any host.

With polling and a webhook both on, a comment or label that came by webhook isn't acted on again when a poll finds it.

### Reply when fixed

With the **review.reply_when_fixed** policy on (off by default), when a follow-up run finds an earlier finding fixed, corev replies under the comment it posted for it: "looks fixed in `<sha>`". It's still only a comment, and corev replies at most once per comment.

## PR descriptions

corev can write a pull request's description with a skill: yours, or one from the repo. Set it per repo: **Repositories**, open a repo, then **PR description**.

| Mode | |
| --- | --- |
| Off | corev never touches descriptions. The default. |
| After approval | corev writes a draft and someone applies it |
| Automatic | corev writes its part by itself. Needs the **Allow automatic PR descriptions** policy (`review.auto_description`), off by default. |

Both modes need the **Allow Apply to PR** policy (`review.edit_description`).

- **corev's part.** corev writes between two markers, `<!-- corev:start -->` and `<!-- corev:end -->`, and changes nothing else. The author's text before and after stays as it is. The one exception is GitLab: a line that starts like a command (`/merge`) gets a space in front, because GitLab runs commands as whoever saves the description.
- **When it writes.** When a PR opens, on new commits, on a `@corev describe` comment, or on the `corev:describe` label. Pick any of them. Drafts are skipped for the first two. It uses the same polling or webhook as [triggers](#triggers), and starts with the next change, not with PRs that are already open.
- **Applying a draft.** On its page in corev, with **Apply** in Slack (in channels whose default repos include this one), or with a `@corev apply` comment. Everyone needs `review.edit_description`; comments also follow the [allowlist](#who-may-use-corev-review), and never apply a draft that is newer than the comment. You can edit or dismiss a draft first.
- **When a person edits corev's part.** corev stops updating that PR and asks: keep their words, or replace them with a new draft. The new draft waits for approval, in Automatic too. If it fails or you dismiss it, their words stay and corev asks again.
- **The skill** is read from the base branch, never from the PR. A PR that changes the skill isn't described with it. The repo's PR template is followed when there is one.
- **The limit.** Each PR has its own limit for all its drafts together, $0.50 by default. At the limit corev stops and leaves the last version. A model without a price counts at a high one.
- **What it says.** The part opens with a line saying an AI model wrote it. corev runs no code, so what the skill asks to run is listed as not run, and CI checks are named with a link. Charts are marked as not model-checked. A link to a place the model wasn't shown is taken out, and new @names don't notify anyone. HTML other than plain formatting shows as text, and code blocks inside lists move to the margin.
- **Host limits.** GitHub takes 65,536 characters, Bitbucket 32,768 and Azure DevOps 4,000. A longer draft is shortened, and says so.

To read the repo's skills corev needs one open PR; until there is one, pick a skill from your library.

## CI-aware reviews

corev can wait for a pull request's CI, tell failures the change caused from ones it inherited, and give failed logs to its agents and to a CI doctor.

### Wait for CI

| Policy | Default | |
| --- | --- | --- |
| Wait for CI (`ci.wait`) | wait | triggered reviews start when the head commit's checks finish |
| Wait for CI at most (`ci.wait_timeout_min`) | 30 minutes | then the review starts with what finished |

Manual runs wait only when **Wait for CI** is ticked in the run dialog. A lock on the policy decides for every run. While it waits, the review shows **Waiting for CI** and holds no review slot; a new push restarts the wait on the new head. If no checks show up within 90 seconds of a push, corev treats the repo as having no CI. A host that can't report CI doesn't make anything wait.

### Known failing and flaky checks

corev reads the results of the base branch's latest commits. Commits with no CI results don't count: it looks back up to 50 commits to find enough that have some.

- **Known failing**: the check failed on the base's last 3 commits that ran it (`ci.known_failing_after`). With **Skip known-failing checks** on (default), corev doesn't wait for it and doesn't blame the change.
- **Also failing on base**: the check's latest run on the base failed too, but fewer than that many. corev waits for it and says so, without blaming the change.
- **Flaky**: the check passed and failed on one commit.
- **This change broke it**: everything else that failed.

### CI doctor

For each failed check, the CI doctor reads the end of the log (secrets redacted; up to 12 checks, and the logs of at most 8) and the diff, and says what is breaking and how to fix it, with file and line when the log shows them. Its suggestions appear on the review's **CI** tab. They are not findings: they go to the pull request as their own comment, depending on **Post CI suggestions** (`ci.post_suggestions`): with the review (default), only from the CI tab, or never.

Where logs come from:

| Host | Logs |
| --- | --- |
| GitHub | Actions job logs; for other check runs, the check's own output |
| GitLab | job traces |
| Bitbucket Cloud | Pipelines step logs |
| Azure DevOps | Azure Pipelines build logs (needs Build (Read)) |
| Gitea, Forgejo, Bitbucket Data Center | none: commit statuses only |

To run corev itself from a CI pipeline instead, see [CI](ci.md).
