# Security policy

## Reporting a vulnerability

Please report it privately: on GitHub, open **Security → Report a vulnerability** in this repository. Don't open a public issue for it.

Say what an attacker can do, which edition and version (or commit) you tested, and how to reproduce it. You'll get an answer within a few working days, and credit in the release notes if you want it.

## What counts

The [threat model](docs/threat-model.md) says what corev defends against and lists its known limits. Reports about anything it claims to protect are in scope: one workspace or organization reaching another's data, secrets leaving the vault or showing up in responses and logs, the sandbox, sign-in and roles in corev-enterprise, the local server's host and request checks, webhook signatures, and corev posting anything other than comments.

## Supported versions

corev has no release yet. Until it does, fixes go to `main`.
