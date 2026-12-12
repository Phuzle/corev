import { runEnterprise } from "../enterprise/orgs-helpers";

// The Enterprise cases of the issue trackers run in a child `bun test` with
// COREV_BUILD_EDITION=enterprise (see test/enterprise/orgs-helpers.ts).

runEnterprise("../integrations/issues.ent.ts");
