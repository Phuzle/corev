# Running corev from CI

Three ways to run a corev review from a pipeline, all calling your own corev server:

- **`corev review`**: the CLI any CI system can run.
- **GitHub Action**: [`github-action/action.yml`](github-action/action.yml), with example workflows in [`github-action/examples/`](github-action/examples/).
- **GitLab CI template**: [`gitlab/corev.gitlab-ci.yml`](gitlab/corev.gitlab-ci.yml), for merge request pipelines.

corev isn't released yet. Until it is, install from a release you published yourself (the
`version` input, `COREV_VERSION`), or point the Action's `corev-path` (GitLab: `COREV_BIN`)
at a binary you built with `bun run build`.

## What you need

1. A corev server CI can reach. If it sits behind a proxy under its own name, start it with
   `--allow-host=<name>` (or `COREV_ALLOWED_HOSTS`), or corev refuses the requests.
2. An API token (Enterprise: Organization → API tokens) with the scopes `review.view` and
   `review.run`, plus `review.post` if CI should post the review. A token acts as the person
   who made it, within their role and teams' repos. corev Personal has no tokens:
   `corev review` there talks to the corev on the same computer.
3. The token in the CI system's secrets, never in the pipeline file. `corev review` reads it
   from `COREV_TOKEN` and never prints it.

## `corev review`

```sh
COREV_SERVER=https://corev.example.com COREV_TOKEN=… corev review https://github.com/acme/web/pull/7 --fail-on critical
corev review --check          # checks the server, the token and what it may do
```

| Option | |
| --- | --- |
| `--server`, `--token`, `--workspace` | or `COREV_SERVER`, `COREV_TOKEN`, `COREV_WORKSPACE`. Without a server: the corev on this computer. |
| `--group`, `--effort` | which agents run and how hard; the org's policy applies |
| `--post` | post the review to the pull request; needs `review.post`, posting policy applies |
| `--fail-on` | `critical` (default), `major`/`high`, `minor`/`medium`, `nit`/`low`, `none`; works only when failing jobs is on (below) |
| `--format`, `--output` | `text`, `json`, `markdown`, `sarif` (GitHub code scanning), `codequality` (GitLab) |
| `--timeout` | `30m` by default; the review keeps running on the server after it |
| `--wait-ci` | wait for the head commit's other checks first; don't use it from a check the review would wait for |

Progress goes to stderr; the chosen format goes to stdout (or `--output`, with the text summary on stdout).
On GitHub Actions it also sets step outputs (`review-id`, `review-url`, `findings`, `critical`, `major`, `minor`, `nit`, `failed`) and a job summary.

**Exit codes**: `0` nothing at or over `--fail-on`, or failing jobs is off; `1` findings at or over it; `2` an error
(server unreachable, token refused, review failed, posting refused, timed out).

Findings don't fail a job until you allow it: turn on **Let CI fail jobs on findings**
(`ci.fail_jobs`) under **Policies** in corev. While it's off, the review still runs and prints
its findings, the job passes, and the log says that failing jobs is off.
