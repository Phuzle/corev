# CI

How to run a corev review from a CI pipeline, so a pull request gets reviewed and a job can fail on findings. This page is a summary; the full reference, with every option and both templates, is [ci/README.md](../ci/README.md).

To have corev wait for a pull request's CI and read its failures instead, see [CI-aware reviews](git-hosts.md#ci-aware-reviews).

## How it works

The pipeline runs `corev review <PR link>` against your own corev server. corev fetches the pull request itself, runs the review there, and the command prints the findings and exits:

| Exit code | |
| --- | --- |
| `0` | no findings at or over `--fail-on` (`critical` by default), or failing jobs is off |
| `1` | findings at or over `--fail-on`, when failing jobs is on |
| `2` | an error: server unreachable, token refused, review failed, posting refused, or timed out |

Findings don't fail a job until you allow it: turn on **Let CI fail jobs on findings** (`ci.fail_jobs`) under **Policies**. While it's off, the review still runs and prints its findings, the job passes, and the log says that failing jobs is off, whatever `--fail-on` says. Errors exit `2` either way.

## What you need

- A corev server the CI runner can reach. If it sits behind a proxy under its own name, start it with `--allow-host=<name>` (or `COREV_ALLOWED_HOSTS`).
- Enterprise: an API token (**Organization → API tokens**) with `review.view` and `review.run`, plus `review.post` if CI should post the review. Keep it in the CI system's secrets as `COREV_TOKEN`; `corev review` never prints it.
- Personal has no API tokens: `corev review` talks to the corev on the same computer. If that corev has a passphrase, set `COREV_PASSPHRASE` for the command, or unlock corev in the browser first.

**Integrations → CI** shows the commands and snippets for your server, and `corev review --check` checks the server, the token and what it may do.

## Ways to run it

| | |
| --- | --- |
| Any CI system | `corev review`, with `COREV_SERVER`, `COREV_TOKEN` and optionally `COREV_WORKSPACE` in the environment |
| GitHub Actions | [`ci/github-action/action.yml`](../ci/github-action/action.yml), with example workflows in [`ci/github-action/examples/`](../ci/github-action/examples/), including SARIF upload to code scanning |
| GitLab CI | [`ci/gitlab/corev.gitlab-ci.yml`](../ci/gitlab/corev.gitlab-ci.yml) for merge request pipelines; findings also go to the Code Quality widget |

```sh
COREV_SERVER=https://corev.example.com COREV_TOKEN=<token> corev review https://github.com/acme/web/pull/7 --fail-on major
```

Output formats are `text`, `json`, `markdown`, `sarif` (GitHub code scanning) and `codequality` (GitLab). `--post` posts the review to the pull request, within the posting policy.

## Before corev is released

The Action and the GitLab template install a corev release. There is no release yet: until there is, point the Action's `corev-path` (GitLab: `COREV_BIN`) at a binary built from a source checkout with `bun run build`, or set `version` (GitLab: `COREV_VERSION`) to a release you published yourself.
