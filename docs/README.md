# Overview

corev is an AI code reviewer you run yourself. It reviews pull requests on GitHub, GitLab, Gitea, Forgejo, Bitbucket and Azure DevOps, and changes in any local git repo, with the models you choose. It only comments: it never approves, requests changes or votes.

corev is source-available, not open source. The core and the Personal edition are under the [Functional Source License 1.1](../LICENSE) (`FSL-1.1-ALv2`); the Enterprise edition is under the [PolyForm Noncommercial License 1.0.0](../LICENSE-ENTERPRISE). See [editions](editions.md).

> corev has no release yet. Until there is one, build it from source: see [install](install.md#from-source).

## Start here

1. [Install](install.md) corev, or build it from source.
2. [Run it](running.md) and open the page.
3. Add a [model](models.md) and a [git host](git-hosts.md).
4. Review a pull request.

## Every page

| Page | What it covers |
| --- | --- |
| [Install](install.md) | Homebrew, Scoop, the install script, Docker, building from source |
| [Running corev](running.md) | Commands, the data folder, running as a service, behind a proxy |
| [Configuration](configuration.md) | Every flag and environment variable |
| [Editions](editions.md) | Personal and Enterprise, and their licences |
| [Git hosts](git-hosts.md) | GitHub, GitLab, Gitea, Forgejo, Bitbucket, Azure DevOps, local git, triggers |
| [Models](models.md) | Model connectors, local models, guardrails |
| [Skills](skills.md) | Marketplace and repo skills, sources, imports, the install review, updates, approval |
| [Integrations](integrations.md) | Chat apps, issue trackers, email, webhooks, alerts |
| [MCP server](mcp.md) | corev's own MCP server for Claude Code and other agents |
| [CI](ci.md) | `corev review`, the GitHub Action, the GitLab CI template |
| [Enterprise](enterprise.md) | Master key, sign-in, organizations, roles, policies, tokens, audit log |
| [Database](database.md) | SQLite today, PostgreSQL next |
| [System page](system.md) | Capacity, workers and metrics for an instance |
| [Several servers](scaling.md) | Web and worker replicas on PostgreSQL |
| [Kubernetes](kubernetes.md) | The Helm chart |
| [Upgrading](upgrading.md) | Moving to a new version |
| [Backup](backup.md) | What to back up and how to restore |
| [Threat model](threat-model.md) | Tenant isolation, secrets, sandboxing, what corev posts, webhook signing |

Found a mistake? Every page on the site has an "Edit this page on GitHub" link, and the files are in [`docs/`](.) in the repository.
