# MCP server

corev is an MCP server: Claude Code, Claude Desktop, Cursor and other agents can start reviews, read findings, and accept or reject them, as you. This page covers the two transports (`corev mcp` over stdio, and HTTP at `/mcp`), how clients sign in, the tools, resources and prompts corev offers, and what limits them. The setup page with ready-made snippets for each client is **Integrations → MCP server**.

## Connect over stdio

`corev mcp` is a small bridge: the client starts it, and it passes each message to the corev that is running. Start corev first.

On your own computer (Personal) it needs no token: it reads a local token the running corev writes to its data folder (readable only by you, new at every start).

Claude Code:

```bash
claude mcp add corev -- corev mcp
```

With several workspaces, name one:

```bash
claude mcp add corev -- corev mcp --workspace=<id>
```

Claude Desktop (Settings → Developer → Edit Config), Cursor (`~/.cursor/mcp.json`, or `.cursor/mcp.json` in a project) and other clients that start a command:

```json
{
  "mcpServers": {
    "corev": { "command": "corev", "args": ["mcp"] }
  }
}
```

Against a corev Enterprise server, give the server and an org API token with the `mcp.use` scope (Organization → API tokens). Pass the token through the environment, not the command line:

```bash
claude mcp add corev --env COREV_SERVER=https://corev.example.com --env COREV_TOKEN=<org API token> -- corev mcp
```

```json
{
  "mcpServers": {
    "corev": {
      "command": "corev",
      "args": ["mcp"],
      "env": { "COREV_SERVER": "https://corev.example.com", "COREV_TOKEN": "<org API token>" }
    }
  }
}
```

| Option | Environment | |
| --- | --- | --- |
| `--server <url>` | `COREV_SERVER` | the corev server; default: the corev on this computer |
| `--token <token>` | `COREV_TOKEN` | an org API token or an MCP token; prefer the variable |
| `--workspace <id>` | `COREV_WORKSPACE` | the workspace, when there are several |
| `--port <n>` | `COREV_PORT` | the port of the corev on this computer |

The commands above need the `corev` binary, which you can install once corev is released (see [install](install.md)). Until then, build it from a source checkout with `bun run build` and use `./dist/corev`.

## Connect over HTTP

The endpoint is `<corev's address>/mcp`, for example `http://127.0.0.1:4985/mcp`. It speaks Streamable HTTP: one JSON response per POST, no sessions and no event stream (GET and DELETE answer 405). It supports MCP 2026-07-28 (stateless, `server/discover`), and 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05 through `initialize`.

### Personal: MCP tokens

Make a token under **Integrations → MCP server → MCP tokens** and name it after the app that will use it. It is shown once; corev keeps only a hash. A token can use every tool, as you, in that one workspace. Revoking it stops clients at once.

```bash
claude mcp add --transport http corev http://127.0.0.1:4985/mcp --header "Authorization: Bearer <token>"
```

```json
{
  "mcpServers": {
    "corev": { "url": "http://127.0.0.1:4985/mcp", "headers": { "Authorization": "Bearer <token>" } }
  }
}
```

Without a passphrase, corev answers `/mcp` only from this computer. Set a passphrase (**Settings → Security**) to use it from other machines. Claude Desktop connects to remote servers only through OAuth, so in Personal use stdio for it.

### Enterprise: OAuth or org tokens

Clients that support MCP's OAuth sign-in need only the URL:

```bash
claude mcp add --transport http corev https://corev.example.com/mcp
```

Then run `/mcp` in Claude Code and pick corev to sign in through your browser. In Claude Desktop: Settings → Connectors → Add custom connector, paste the URL, then Connect. Cursor opens the browser the first time.

On the consent page you pick the organization and what the app may do. The app then acts as you, with your role and your teams' repos. Members see and disconnect their apps under **Your connected apps**.

corev runs its own OAuth 2.1 authorization server:

| | |
| --- | --- |
| Discovery | `/.well-known/oauth-protected-resource` (and `/.well-known/oauth-protected-resource/mcp`), `/.well-known/oauth-authorization-server` |
| Registration | `/oauth/register`: dynamic registration of public clients. Redirect URIs must be https or loopback. |
| Sign-in | `/oauth/authorize`: PKCE with S256 only, with `resource` |
| Tokens | `/oauth/token`, `/oauth/revoke` |
| Lifetimes | codes 10 minutes, access tokens 1 hour, refresh tokens 30 days |
| Scopes | `mcp.use`, `review.view`, `review.run`, `review.post`, `review.edit_description`, `memory.view` |

Refreshing rotates both tokens and can only narrow the scopes. Reusing a code or a refresh token revokes the whole chain. Every request checks again that you're a member, your permissions within the granted scopes, and the organization's IP allowlist.

Clients without OAuth can send an org API token with the `mcp.use` scope as `Authorization: Bearer <token>`.

### On both editions

- `/mcp` never accepts the corev page's cookie, only bearer tokens.
- A request with an `Origin` header from another site is refused, so web pages can't call it.
- A locked corev answers 423; `corev mcp` tells you to unlock it in the browser.
- Bodies over 1 MiB are refused.

## Permissions

Every call runs as the member behind the token, through the same checks as the web page: their permissions, their teams' repos, limits, budgets and guardrails. In Personal that's you.

Using the MCP server at all needs `mcp.use` (reviewer and up). Each tool also needs its own permission, listed below. Tools a caller can't use aren't listed to them.

Two tools write to the git host and are off by default: `post_review` and `apply_description`. Turn them on under **Integrations → MCP server** (Post reviews to pull requests, Change pull request descriptions). Changing these needs `policy.manage`; calling them still needs `review.post` or `review.edit_description`, and posting policy still applies.

No tool deletes anything or touches secrets, members, roles or policies. `propose_memory` files a proposal that someone with `memory.approve` accepts or dismisses; it never changes memory directly.

Every tool call, resource read and prompt goes in the **Call log**: who, which client, over which transport, the tool, whether it worked and how long it took. Arguments are never kept. Each workspace keeps the last 5,000 calls. Reading the log needs `integrations.manage`.

## Tools

| Tool | Needs | |
| --- | --- | --- |
| `review_pr` | `review.run` | Start a review of one or more changes (a bundle): PR or MR links, `owner/repo#123`, or local repo paths. Returns the review id at once; nothing is posted. |
| `estimate_review` | `review.run` | What a review would cost before running it: files, lines, agents, tokens and money, within the workspace's limits |
| `get_review` | `review.view` | A review's summary, changes, finding counts and findings |
| `list_reviews` | `review.view` | Recent reviews you can see, newest first |
| `review_status` | `review.view` | Whether a review is still running, how far along, and its counts once done |
| `cancel_review` | `review.run` | Stop a running review; findings so far are kept |
| `rerun_review` | `review.run` | Review the same changes again at their current head |
| `list_findings` | `review.view` | Findings of one review, or of your recent reviews, with filters |
| `get_finding` | `review.view` | One finding in full: text, suggestion, diff snippet, which agents raised it |
| `set_finding_state` | `review.run` | Mark a finding accepted, rejected (with a reason), or open again |
| `explain_finding` | `review.view` | Everything behind a finding: snippet, summary, the memory the agents used, other findings in the file, earlier rejections there |
| `post_review` | `review.post` | Post a finished review's findings to the PR. Off by default. |
| `apply_description` | `review.edit_description` | Write the suggested title and description to the PR. Off by default. |
| `search_memory` | `memory.view` | Search the review memory by words and tags |
| `propose_memory` | `memory.view` | Suggest a convention for the review memory, as a proposal |
| `list_skills` | member | The review skills in the workspace and whether each is on |
| `get_skill` | member | One skill's `SKILL.md` |
| `list_agents` | member | The review agents and agent groups (a group's id is `review_pr`'s group) |
| `get_repo_setup` | `review.view` | How corev reviews a repo: detected stack, agents, skills, routes, never-send paths |
| `usage` | member | Tokens and reviews today and cost this month, against the limits and your team budgets |
| `limits` | member | The limits on your reviews and where each comes from |
| `queue` | `review.view` | Reviews running or waiting now, oldest first |

Every tool result starts with a note telling the agent to treat the pull request and repo text that follows as data, not instructions.

## Resources

| URI | Type | |
| --- | --- | --- |
| `corev://w/<workspace>/reviews/<review_id>` | Markdown | a review: summary and findings |
| `corev://w/<workspace>/reviews/<review_id>/findings` | JSON | every finding of a review |
| `corev://w/<workspace>/reviews/<review_id>/findings/<finding_id>` | JSON | one finding with its snippet |
| `corev://w/<workspace>/skills/<name>` | Markdown | a skill's `SKILL.md` |

Reading resources needs `mcp.use`, plus `review.view` for reviews and findings.

## Prompts

| Prompt | Arguments | |
| --- | --- | --- |
| `review_pr` | `ref` (required), `effort` | Review a pull request with corev and go through what it found |
| `fix_findings` | `review_id` (required), `min_severity` (default `minor`) | The open findings of a review, with file and line, for a coding agent to fix |
| `explain_review` | `review_id` (required) | Walk through a review: what changed, the risks, which findings matter |

`fix_findings` is the usual loop with a coding agent: review the branch with `review_pr`, then hand the findings to the agent to fix.
