import { runEnterprise } from "../enterprise/orgs-helpers";

// The Enterprise cases of the PR pages run in a child `bun test` with
// COREV_BUILD_EDITION=enterprise (see test/enterprise/orgs-helpers.ts).

runEnterprise("../prs/prs.ent.ts");
