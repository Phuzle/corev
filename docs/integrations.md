# Integrations

How corev works with chat apps, issue trackers, email and outgoing webhooks: starting reviews from Slack, Microsoft Teams, Discord, Google Chat and Mattermost, filing findings as Jira, Linear, GitHub or GitLab issues, and sending alerts. Everything here lives on the **Integrations** page of a workspace (an organization in Enterprise). For corev's MCP server see [MCP](mcp.md); for running corev from a pipeline see [CI](ci.md).

In Enterprise, setting up integrations needs the `integrations.manage` permission.

## Chat bots

Each chat app gets a bot that takes the same commands, in a channel where it's mentioned or in a direct message:

| Command | |
| --- | --- |
| `@corev review <PR link> [quick\|standard\|deep] [post]` | review a pull request. Several links in one message make one bundle. A bare link works too. |
| `@corev status` | reviews running now that you can see |
| `@corev link` | Enterprise: connect your chat account to your corev account |
| `@corev unlink` | Enterprise: undo `link` |
| `@corev help` | the command list |

Links can be full URLs or short forms (`owner/repo#123`, `group/project!7`). The bot answers in the thread with a card that updates as the agents work, then shows the finding counts, the summary, a link to the review and a **Post to PR** button.

`post` posts the findings when the review is done, as the person who asked. It needs `review.post` on every repo in the review and the **Auto-post allowed** policy; without them the card says why and the review still runs. **Post to PR** shows only to people who may post.

Slack also shows drafts of [PR descriptions](git-hosts.md#pr-descriptions) that wait for someone, in the channels whose default repos include the PR's repo, with an **Apply** button for people who have `review.edit_description`.

Each person may send 8 commands a minute. Text from pull requests is escaped in every card, and the bot never pings anyone.

### Channel defaults

For each channel (or space, or conversation) you can set default repos and an agent group. In a channel with default repos, a bare `#123` or `!7` means that number in the first repo.

### Who may use a bot

- **Personal**: an allowlist of chat user IDs on the app's page. Anyone else is told their ID privately, so you can add them. `link` isn't used.
- **Enterprise**: the chat user must map to a member, who then acts with their own role, teams' repos and budgets. A chat account maps to a member when:
  - the member signed in to corev with that app (Sign in with Slack), or
  - the member ran `@corev link`: the bot sends a one-time link, valid 15 minutes, which the member opens while signed in to corev. Anyone using that chat account then acts as that member. `@corev unlink` removes it; a sign-in identity stays.
  - **Matching by verified email** is on and the app reports an email that equals the member's: Slack's confirmed email, a Teams user's Entra UPN or email, a Google account email, or a Mattermost user who signs in with single sign-on. Discord shares no emails.

A refused command (no permission, repo outside the member's teams, limits, policy) gets a private reply with the reason and goes in the audit log.

### Slack

**Integrations → Slack**. Slack uses Socket Mode, so corev needs no public address.

1. Click **Create app in Slack**. It opens Slack with corev's manifest filled in: Socket Mode, the `app_mention` and `message.im` events, the `/corev` command and interactivity. Pick your Slack workspace, create the app, then **Install to Workspace**.
2. Copy the **Bot User OAuth Token** (OAuth & Permissions, after installing) and make an **App-Level Token** with `connections:write` (Basic Information).
3. Paste both and **Save and connect**.
4. `/invite @corev` in a channel.

Bot scopes in the manifest:

| Scope | For |
| --- | --- |
| `app_mentions:read`, `chat:write` | mentions, replies and live edits (required) |
| `im:history`, `im:read`, `im:write` | DMs to the bot |
| `commands` | `/corev` |
| `users:read`, `users:read.email` | names, and the verified email for matching |

`/corev review …` works like a mention and keeps private answers private.

### Microsoft Teams

**Integrations → Microsoft Teams**. Needs corev reachable at a public HTTPS address.

1. In the Azure portal, create an **Azure Bot**, single tenant (recommended) or multi-tenant.
2. Under Configuration, set the messaging endpoint to the one the page shows, copy the **Microsoft App ID** and tenant ID, and create a client secret.
3. Turn on the Microsoft Teams channel.
4. In the Teams Developer Portal, make an app with a bot using that App ID, and install it in your teams.
5. Paste the App ID, the tenant ID (empty for a multi-tenant bot) and the secret's value into corev.

corev checks every message's Bot Framework token: signer, audience, service URL and, when you set a tenant, the tenant.

### Discord

**Integrations → Discord**. No public address needed: the bot connects to Discord's Gateway.

1. In the Discord Developer Portal, make an application, then Bot → Reset Token, and paste the token. Leave the privileged intents off: corev reads only messages that mention it, and DMs.
2. Save. corev connects and registers `/corev`.
3. Use **Add to a Discord server** on the page: the invite link carries the scopes and permissions the bot needs.

### Google Chat

**Integrations → Google Chat**. Needs corev reachable at a public HTTPS address.

1. In a Google Cloud project, turn on the Chat API and make a service account with a JSON key.
2. Chat API → Configuration: set the HTTP endpoint URL to the one the page shows. Pick the **Authentication audience**: Project number, or HTTP endpoint URL.
3. In corev, pick the same audience (with the project number if you chose it) and paste the whole JSON key file.

corev checks that each event is signed by Google Chat for that audience, and refuses events older than 15 minutes.

### Mattermost

**Integrations → Mattermost**.

1. In the System Console, turn on bot accounts.
2. Integrations → Bot Accounts → **Add Bot Account** named corev, then create a token.
3. Paste your Mattermost address and the token, then add the bot to its teams and channels.

The bot connects over Mattermost's WebSocket. For the **Post to PR** button, Mattermost must reach corev's public address; on a private network add corev's host to **Allow untrusted internal connections**. Without it the bot still works, with no button.

### Public address

Teams, Google Chat and the Mattermost button call corev at `<public address>/hooks/chat/<workspace>/<integration>`. Each app page shows the URL to paste. The public address is the one saved on the app's page, else the instance's (Enterprise), else the address you opened corev at. A Personal corev on a laptop usually isn't reachable: use Slack or Discord, or a tunnel.

## Issue trackers

**Integrations → Issue trackers**. File findings as issues, by hand or by rule, with a link back to the review.

| Tracker | Sign-in | Where issues go |
| --- | --- | --- |
| Jira Cloud | site URL, account email and an API token (id.atlassian.com → Security → API tokens) | a project and issue type (default Bug) |
| Jira Data Center | server URL and a personal access token that can create issues in the project | a project and issue type |
| Linear | a personal API key (Settings → Security & access) | a team, optionally a project |
| GitHub Issues | the workspace's GitHub sign-in (or a token, when GitHub isn't set up) | the reviewed repo, or a fixed repo |
| GitLab Issues | the workspace's GitLab sign-in (or a token with the `api` scope) | the reviewed project, or a fixed project |

GitHub Issues with a token needs `repo` (classic) or Issues read and write (fine-grained). A GitHub App needs Issues read and write. Apps corev creates ask for it; an app made with an older corev, or by hand, needs it added on GitHub.

Each tracker also takes labels, a severity-to-priority map (Jira priority, Linear priority, or a label on GitHub and GitLab), and whether to include the code around the finding.

### Filing by hand

On a finished review, use **Create issue…** in a finding's menu, or tick findings and click **Create issues**. Pick the tracker, and one issue per finding or one checklist issue, then check the preview and file. Issue keys show on the findings. A finding is filed at most once per tracker; filing again returns the existing issue.

Each issue has the severity and title, the file and line as a link at the reviewed commit, the finding and its suggestion, the repo and pull request, a link back to the finding in corev, and a footer saying an AI model wrote it and who filed it. Secrets are masked again, and never-send files get no snippet or suggestion.

In Enterprise, filing needs `review.post` on the repo.

### Rules

A rule files issues automatically when a review finishes. It matches on a lowest severity, categories and repo globs (`acme/*`, `github:acme/api`), and files one issue per finding or one per review, to the tracker's default place or its own. Rules act as corev; what they filed shows as notes on the review and in the audit log.

## Alerts

Alerts tell you about events: reviews started, finished, failed or posted, critical findings, blocked posts, agent and connector errors, guardrails and rate limits, sign-ins, member changes, and skills or skill sources waiting for an admin (Enterprise), worker crashes and updates. Set them on the **Alerts** page:

- **Channels**: where alerts go: an email list, an outgoing webhook, or Slack, Microsoft Teams, Discord, Google Chat or Mattermost through their incoming webhooks.
- **Subscriptions**: which events go to which channel, with a lowest severity and repo filters. With a repo filter, events that aren't about a repo (like budgets) are skipped.
- **Delivery log**: every send for 30 days.

Failed sends are tried up to 5 times, with gaps of about 2, 4, 8 and 16 minutes. HTTP 408, 425, 429 and 5xx and network errors are retried; other 4xx answers and redirects fail at once. Delivery is at least once.

Incoming webhook URLs for the chat channels:

| Channel | URL |
| --- | --- |
| Slack | a Slack app's Incoming Webhooks URL (`hooks.slack.com/services/…`) |
| Microsoft Teams | a Workflows URL from "Post to a channel when a webhook request is received" |
| Discord | Channel settings → Integrations → Webhooks → Copy webhook URL |
| Google Chat | Space → Apps & integrations → Webhooks → Add webhook |
| Mattermost | Integrations → Incoming webhooks → Add incoming webhook |

These are separate from the chat bots above: a channel only receives alerts.

### Email

**Integrations → Email** sets the SMTP server alert emails go through. Pick a preset and paste its key:

| Preset | Host |
| --- | --- |
| Resend | `smtp.resend.com` |
| Postmark | `smtp.postmarkapp.com` |
| SendGrid | `smtp.sendgrid.net` (user name `apikey`) |
| Amazon SES | `email-smtp.<region>.amazonaws.com` (SMTP credentials, not IAM keys; per region) |
| Mailgun | `smtp.mailgun.org` or `smtp.eu.mailgun.org` |
| Brevo | `smtp-relay.brevo.com` |
| Mailjet | `in-v3.mailjet.com` |
| SparkPost | `smtp.sparkpostmail.com` or `smtp.eu.sparkpostmail.com` |
| Google Workspace / Gmail | `smtp.gmail.com` |
| Microsoft 365 | `smtp.office365.com` |
| Custom SMTP | any server |

Security is TLS (implicit, port 465), STARTTLS, or none. With STARTTLS, corev refuses to continue if the server doesn't offer it; it never falls back to plain text silently. It refuses to send a password over plain text to anything but this computer. **Check DNS** looks up the From domain's SPF, DKIM and DMARC records. Alert emails carry `Auto-Submitted: auto-generated`.

### Outgoing webhooks

An outgoing webhook POSTs each alert as JSON to your endpoint, signed with a secret of at least 16 characters. Add one from **Integrations → Outgoing webhooks** or as a channel on **Alerts**. You can add extra headers (stored as secrets).

The body:

```json
{
  "version": 1,
  "id": "<event id>",
  "type": "review.finished",
  "label": "Review finished",
  "severity": "info",
  "tenant": "<workspace id>",
  "at": "2026-12-15T10:00:00.000Z",
  "title": "…",
  "summary": "…",
  "url": "https://…",
  "actor": { },
  "repo": "acme/web",
  "data": { }
}
```

`actor` and `repo` appear only when the event has them.

Headers:

| Header | Value |
| --- | --- |
| `X-Corev-Timestamp` | Unix time in seconds |
| `X-Corev-Signature` | `sha256=` + the hex HMAC-SHA256, keyed with the secret, of `<timestamp>.<raw body>` |
| `X-Corev-Event` | the event type, e.g. `review.finished` |
| `X-Corev-Delivery` | the delivery id; the same on every retry of one delivery. Test sends get a `tst_` id of their own. |
| `User-Agent` | `corev-alerts/1` |

To verify a delivery:

1. Read the raw body as received. Re-serialised JSON won't match.
2. Compute `sha256=` + hex(HMAC-SHA256(secret, timestamp + "." + body)).
3. Compare it with `X-Corev-Signature` in constant time.
4. Reject timestamps more than 5 minutes from now.
5. Drop repeats of an `X-Corev-Delivery` you already handled.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret, rawBody, timestamp, signature) {
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const want = Buffer.from("sha256=" + createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex"));
  const got = Buffer.from(signature ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
}
```

```python
import hashlib, hmac, time

def verify(secret: bytes, raw_body: bytes, timestamp: str, signature: str) -> bool:
    if abs(time.time() - int(timestamp)) > 300:
        return False
    want = "sha256=" + hmac.new(secret, timestamp.encode() + b"." + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(want, signature or "")
```

Your endpoint should answer 2xx. corev doesn't follow redirects: use the final URL.
