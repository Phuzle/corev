# Editions

corev comes as two builds from one codebase. The team features live in a separate build, so the personal one stays small and has no sign-in to set up. This page compares them and explains their licences.

| | **corev** (Personal) | **corev-enterprise** |
| --- | --- | --- |
| For | you, on your laptop or your own server | a team server people sign in to |
| Sign-in | none, or an optional passphrase | GitHub, GitLab, Slack, OIDC (Google, Okta, Entra, Keycloak…), email link |
| Tenants | workspaces, kept apart | organizations, with teams, members, invites and roles |
| Policies | workspace and repo | instance, organization, team and repo, with locks |
| Limits and guardrails | yes | yes, plus per team and member, and an IP allowlist |
| API tokens | no (`corev review` talks to the corev on the same computer) | yes, scoped, per member |
| Audit log | per workspace | per organization, append-only |
| Agents, skills, models, git hosts, integrations, MCP | all | all, behind [roles](enterprise.md#roles-and-permissions) |
| Master key | optional (`master.key` or a passphrase) | required (`COREV_MASTER_KEY`) |
| Licence | FSL-1.1-ALv2 | PolyForm Noncommercial 1.0.0 |

Both run each workspace or organization in its own worker process with its own database and encryption key. See the [threat model](threat-model.md).

## Which one

If it's just you, or you and your own clients kept in separate workspaces, use `corev`. If other people need to sign in, with teams and roles, use `corev-enterprise` and read [Enterprise](enterprise.md).

## Licences

corev is source-available, not open source. Anyone can read the code; the licences say what you may do with it.

- **corev** (everything outside `src/enterprise/` and `web/src/enterprise/`) is under the [Functional Source License 1.1, Apache 2.0 future licence](../LICENSE) (`FSL-1.1-ALv2`). You may use, change and self-host it for any purpose, at work included, except selling it or offering it as a competing product or service. Each version becomes Apache 2.0 two years after its release.
- **corev Enterprise** (`src/enterprise/`, `web/src/enterprise/` and the `corev-enterprise` builds) is under the [PolyForm Noncommercial License 1.0.0](../LICENSE-ENTERPRISE). Noncommercial use is free. Commercial use needs a paid licence from Phuzle Labs.

Either way you pay your model provider, if you use a hosted model.

## Switching

The two editions keep data the same way, but a Personal data folder isn't set up for sign-in. Start `corev-enterprise` with its own data folder (`COREV_HOME`) rather than pointing it at a Personal one. Don't run both editions on the same data folder or port.
