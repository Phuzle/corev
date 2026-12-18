# corev

[corev.phuzle.com](https://corev.phuzle.com) · [Docs](docs/README.md) · by [Phuzle Labs](https://github.com/phuzle)

AI code review that you run yourself. corev puts a team of review agents on your pull requests, with the models you choose, local ones included. It comments with what it found. It never approves, requests changes or votes.

- **Agents, not one prompt**: a lead plans the work, specialists (correctness, security, performance, tests…) and one agent per language review in parallel, and a verifier drops what doesn't hold up. Draw your own agent groups.
- **Skills**: built-in review and language skills in the Agent Skills format, plus your own.
- **Any model**: Anthropic, OpenAI, Gemini, Bedrock, Vertex, OpenRouter, Groq and other OpenAI-compatible APIs, or Ollama, LM Studio, llama.cpp and vLLM when code must not leave the machine.
- **Every git host**: GitHub (gh login, token or your own GitHub App), GitLab, Gitea and Forgejo, Bitbucket, Azure DevOps, and local git.
- **You decide what's posted**: read, edit or drop findings, then post. Every posted review says AI agents wrote it.
- **Policies with locks**, budgets, guardrails, Slack and other chat apps, issue trackers, alerts, CI, and an MCP server.
- **One binary** per edition, with the server and the web page inside. Docker works too.

## Editions

| | **corev** (Personal) | **corev-enterprise** |
| --- | --- | --- |
| For | you, on your laptop or your own server | a team server people sign in to |
| Sign-in | none, or an optional passphrase | GitHub, GitLab, Slack, OIDC, email link |
| Tenants | workspaces, kept apart | organizations, teams, members and roles |

More in [editions](docs/editions.md).

## Install

corev has no release yet. Once it does:

```bash
brew tap phuzle/corev https://github.com/phuzle/corev && brew install corev      # macOS, Linux
curl -fsSL https://corev.phuzle.com/install.sh | sh                              # macOS, Linux
docker run -d -p 127.0.0.1:4985:4985 -v corev:/data ghcr.io/phuzle/corev         # Docker
```

Windows: `irm https://corev.phuzle.com/install.ps1 | iex`, or Scoop. Until then, build it from source with [Bun](https://bun.sh):

```bash
git clone https://github.com/phuzle/corev && cd corev
bun install && bun run skills && bun run build
./dist/corev
```

Every way to install either edition is in [install](docs/install.md).

## Use

```bash
corev           # start in the background and open http://corev.localhost:4985
corev down      # stop it
corev status    # is it running?
corev serve     # run in the foreground (brew services, systemd, Docker)
```

Then add a [model](docs/models.md) on **Models** and a [git host](docs/git-hosts.md) on **Git hosts**, and review a pull request. Flags and environment variables are in [configuration](docs/configuration.md); keeping it running is in [running corev](docs/running.md).

## Security

Each workspace or organization runs in its own worker process with its own database and encryption key. Secrets are encrypted at rest and never returned by the API. Agents get read-only tools, and pull request content is treated as data. See the [threat model](docs/threat-model.md), and [SECURITY.md](SECURITY.md) to report a vulnerability.

## Develop

```bash
bun install
bun run skills       # the built-in skills: the corev-skills release in skills.lock
bun run dev          # API and web page with hot reload
bun test
bun run build        # dist/corev with the page embedded
bun run local        # both editions, installed to ~/.local/bin
```

[CLAUDE.md](CLAUDE.md) describes the layout, the checks to run before a pull request, and the conventions. The public site is in [`site/`](site/README.md).

The **Build** workflow builds both editions for macOS, Linux and Windows and both Docker images on every pull request, without publishing anything. Releases are cut only by the **Release** workflow.

## Licence

© 2026 [Phuzle Labs](https://github.com/phuzle).

corev is source-available, not open source:

- **corev** (everything outside `src/enterprise/` and `web/src/enterprise/`) is under the [Functional Source License 1.1](LICENSE) (`FSL-1.1-ALv2`). You may use, change and self-host it for any purpose, at work included, except selling it or offering it as a competing product or service. Each version becomes Apache 2.0 two years after its release.
- **corev Enterprise** (`src/enterprise/`, `web/src/enterprise/` and the `corev-enterprise` builds) is under the [PolyForm Noncommercial License 1.0.0](LICENSE-ENTERPRISE). Commercial use needs a paid licence from Phuzle Labs.
