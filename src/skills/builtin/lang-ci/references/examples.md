# CI edge cases: before and after

## GitHub Actions: build PRs without secrets, act on the result separately

```yaml
# Before: fork code runs with secrets and a write token.
on: pull_request_target
jobs:
  preview:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<sha> # v4
        with:
          ref: ${{ github.event.pull_request.head.sha }}
      - run: npm ci && npm run build
      - run: ./deploy-preview.sh
        env:
          DEPLOY_TOKEN: ${{ secrets.DEPLOY_TOKEN }}
```

```yaml
# After, workflow 1 (.github/workflows/pr-build.yml): untrusted code, no secrets, read-only token.
on: pull_request
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@<sha> # v4
        with:
          persist-credentials: false
      - run: npm ci && npm run build
      - uses: actions/upload-artifact@<sha> # v4
        with:
          name: site
          path: dist/
```

```yaml
# After, workflow 2 (.github/workflows/pr-preview.yml): secrets, but never runs PR code.
on:
  workflow_run:
    workflows: [PR build]
    types: [completed]
permissions:
  contents: read
  actions: read
  pull-requests: write
jobs:
  deploy:
    if: github.event.workflow_run.conclusion == 'success'
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/download-artifact@<sha> # v4
        with:
          name: site
          path: ${{ runner.temp }}/site      # outside the workspace; treat as data
          run-id: ${{ github.event.workflow_run.id }}
          github-token: ${{ github.token }}
      - run: ./deploy-static.sh "$RUNNER_TEMP/site"   # a trusted script from the default branch
        env:
          DEPLOY_TOKEN: ${{ secrets.DEPLOY_TOKEN }}
```

The deploy script must not execute anything from the artifact (no `npm run`, no sourcing files from it). A `workflow_run` workflow checks out the default branch, so `./deploy-static.sh` is trusted only if the job doesn't check out the PR.

## GitHub Actions: deploy concurrency and conditions

```yaml
# Before
concurrency:
  group: deploy
  cancel-in-progress: true          # a new push kills a half-finished deploy
jobs:
  deploy:
    needs: [test, e2e]
    if: always()                    # also deploys when tests fail or the run is cancelled

# After
concurrency:
  group: deploy-production          # one deploy at a time; the newest pending run waits
  cancel-in-progress: false
jobs:
  deploy:
    needs: [test, e2e]
    # deploy when unit tests pass, even if the optional e2e job failed
    if: ${{ !cancelled() && needs.test.result == 'success' }}
```

## GitHub Actions: outputs and pipefail

```yaml
# Before
- id: version
  run: echo "::set-output name=next::$(./scripts/next-version.sh)"
- run: go test ./... | tee test.log

# After
- id: version
  run: echo "next=$(./scripts/next-version.sh)" >> "$GITHUB_OUTPUT"
- shell: bash                       # bash --noprofile --norc -eo pipefail {0}
  run: go test ./... | tee test.log
```

## GitLab: one pipeline per change

```yaml
workflow:
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS
      when: never                   # an MR pipeline already runs for this push
    - if: $CI_COMMIT_BRANCH
    - if: $CI_COMMIT_TAG
```

## GitLab: `rules` instead of `only`, order matters

```yaml
# Before: fails validation (rules and only in one job), and the never rule comes too late.
deploy:
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
    - if: $CI_COMMIT_MESSAGE =~ /\[skip deploy\]/
      when: never
  only:
    - main

# After
deploy:
  rules:
    - if: $CI_COMMIT_MESSAGE =~ /\[skip deploy\]/
      when: never
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

## GitLab: deploys wait for tests and can't be interrupted

```yaml
default:
  interruptible: true               # fine for tests and lint

include:
  - project: platform/ci-templates
    ref: v3.2.0                     # a tag or SHA, not the default branch
    file: /templates/deploy-ecs.yml

deploy:
  stage: deploy
  extends: .deploy-ecs
  needs: [build, test]              # list every job that must pass first
  interruptible: false              # overrides the default for this job
  resource_group: production
  environment:
    name: production
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
```

## GitLab: cache keyed on the lockfile

```yaml
test:
  cache:
    key:
      files: [package-lock.json]
    paths: [.npm/]
  script:
    - npm ci --cache .npm --prefer-offline
    - npm test
```
