# corev

[corev.phuzle.com](https://corev.phuzle.com) · by [Phuzle Labs](https://github.com/phuzle)

AI code review that you run yourself. corev reviews pull requests on **GitHub**, merge requests on **GitLab**, and changes in **any local git repo**, with your own model key. You start every review from its local web page, read and edit what the model found, and post it only if you choose. It never approves or requests changes.

- **Bring your own key**: Anthropic (Claude) or any OpenAI-compatible API (OpenAI, OpenRouter, Groq, Ollama, vLLM…).
- **Your choice of identity**: post as yourself through the `gh` CLI, a token, or your own GitHub App created in two clicks. It works where an org blocks third-party apps.
- **Workspaces keep orgs apart**: each has its own keys, sign-ins, allowed orgs, local repos and review history.
- **Bundled reviews**: review an app PR and its docs PR (up to 6 changes) together, so the model checks that they agree. Each PR gets its own review, linking to the others.
- **Comments only**: every posted review starts with a line saying an AI agent wrote it, and uses GitHub's `COMMENT` event, never `APPROVE` or `REQUEST_CHANGES`.
- **One binary**: the server and the web page are a single file. No Node, Python or Docker needed (Docker works too).

## Install

**Homebrew** (macOS, Linux)

```bash
brew tap phuzle/corev https://github.com/phuzle/corev
brew install corev
```

**Script** (macOS, Linux)

```bash
curl -fsSL https://raw.githubusercontent.com/phuzle/corev/main/install.sh | sh
```

**Windows** (PowerShell, or Scoop)

```powershell
irm https://raw.githubusercontent.com/phuzle/corev/main/install.ps1 | iex
```

```powershell
scoop bucket add corev https://github.com/phuzle/corev
scoop install corev
```

**Docker** (ghcr.io)

```bash
docker run -d --name corev -p 127.0.0.1:4985:4985 -v corev:/data ghcr.io/phuzle/corev
```

Keep the `127.0.0.1:` part so only your machine can reach it. In a container there's no `gh` login, so use a token or a GitHub App (Settings → GitHub), and local-repo reviews only see folders you mount.

**From source** (needs [Bun](https://bun.sh))

```bash
git clone https://github.com/phuzle/corev && cd corev
bun install && bun run build
./dist/corev
```

## Use

```bash
corev           # start in the background and open http://corev.localhost:4985
corev down      # stop it
corev status    # is it running?
corev logs      # follow the log
corev serve     # run in the foreground (for brew services, systemd, Docker)
corev key       # save an Anthropic key without the browser (typed hidden)
```

With Homebrew you can keep it running: `brew services start corev`.

Then, in the page:

1. **Settings → Model**: paste an API key, or run `ant auth login` on this machine and leave the key empty.
2. Pick a PR from **Review requested**, **Mine** or **Involved**, or paste any link: `https://github.com/o/r/pull/12`, `o/r#12`, `group/project!34`, or a local repo path.
3. Tick several changes (or use **Add to bundle**) to review them together.
4. Read the findings, untick or edit them, then **Post**. Findings on lines outside the diff go into the summary. Local changes can be copied as Markdown.

## GitHub: who posts the review

| Actor | Posts as | Good for |
| --- | --- | --- |
| `gh` CLI (default) | you | orgs that block third-party apps; nothing to set up if you use `gh` |
| Token | you | a fine-grained token: Pull requests read & write, Contents read |
| GitHub App | your app's bot | a team-visible reviewer identity; it sees only the repos you install it on |

**Create a GitHub App** (Settings → GitHub → *Create GitHub App*) uses GitHub's [manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest), like Coolify and Dokploy do: GitHub creates a private app in your account or org, hands its private key straight back to your corev, and sends you on to install it. There's no corev server in between, and the app has no webhook: reviews still start only when you click **Review**.

GitHub Enterprise Server works: set the host in Settings → GitHub.

## GitLab

Log in with `glab auth login`, or paste a token with the `api` scope (Settings → GitLab). Self-managed GitLab works: set the host. Reviews are posted as discussion threads on the diff, plus one summary note.

## Any other git host

Add a repo folder under **Local repos**. corev reviews its uncommitted changes, or its branch against `origin/HEAD`. Use **Markdown** to copy the review into Bitbucket, Gitea, Azure DevOps, or anywhere else.

## Workspaces

Use the switcher at the top left to add a workspace per org or client. A workspace's **allowed orgs** make corev refuse to fetch, review or post anything owned by someone else, so a client's key never reviews another client's code.

## What the model sees

For each change: its title and description, the annotated diff, the changed files in full (smallest first, up to the context budget), and the repo's own `CLAUDE.md`, `AGENTS.md`, `REVIEW.md`, `.github/copilot-instructions.md` or `CONTRIBUTING.md`. You can add your own instructions per workspace. The prompt tells the model to treat everything in the change as data, not instructions.

## Privacy and security

- Settings, keys and reviews live in `~/.config/corev` (`%APPDATA%\corev` on Windows; `COREV_HOME` to move it). The config file is readable only by you.
- Code goes only to the model provider you configured, and to GitHub or GitLab when you post.
- The server listens on `127.0.0.1` only. It answers only requests addressed to `corev.localhost`, `localhost` or `127.0.0.1` (which blocks DNS-rebinding attacks), and every change must come from its own page (a custom header that other sites can't send).

## Options

| Flag | Env | Default |
| --- | --- | --- |
| `--port=N` | `COREV_PORT` | `4985` |
| `--host=ADDR` | `COREV_BIND` | `127.0.0.1` (Docker: `0.0.0.0`) |
| `--public-port=N` | `COREV_PUBLIC_PORT` | the port: set it when a proxy or Docker maps another one |
| `--allow-host=NAME` | `COREV_ALLOWED_HOSTS` (comma-separated) | extra host names the page may be opened at |
| | `COREV_HOME` | where settings and reviews live |

## Develop

```bash
bun install
bun run dev        # API server on :4985, restarts on change
bun run dev:web    # Vite on :5173, proxying /api to the server
bun test
bun run build      # dist/corev with the page embedded
```

The server is [Hono](https://hono.dev) on Bun; the page is React with [shadcn/ui](https://ui.shadcn.com), Tailwind and TanStack Query, built with Vite and embedded in the binary by `bun build --compile`.

Releases: run the **Release** workflow (patch, minor or major). It builds binaries for macOS, Linux and Windows, publishes the GitHub release and the `ghcr.io/phuzle/corev` image, and updates `Formula/` and `bucket/`.

## License

© 2026 [Phuzle Labs](https://github.com/phuzle). Home page: [corev.phuzle.com](https://corev.phuzle.com).

corev is source-available, not open source:

- **corev** (everything outside `src/enterprise/` and `web/src/enterprise/`) is under the [Functional Source License 1.1](LICENSE) (`FSL-1.1-ALv2`). You may use, change and self-host it for any purpose, at work included, except selling it or offering it as a competing product or service. Each version becomes Apache 2.0 two years after its release.
- **corev Enterprise** (`src/enterprise/`, `web/src/enterprise/` and the `corev-enterprise` builds) is under the [PolyForm Noncommercial License 1.0.0](LICENSE-ENTERPRISE). Commercial use needs a paid licence from Phuzle Labs.
