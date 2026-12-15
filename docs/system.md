# System page

Instance admins manage how one corev instance runs: how many worker processes it keeps alive, how many model calls and subprocesses run at once, and what is running now. This page will describe that screen.

## Capacity

The `--workers`, `--concurrency` and `--sandboxes` flags (or `COREV_WORKERS`, `COREV_CONCURRENCY`, `COREV_SANDBOXES`) set the instance's capacity when it starts, and lock it. Without them, the values are edited in the page and apply without a restart. See [configuration](configuration.md#server).

## The page

> This section is being written with the System page and its `/metrics` endpoint.
