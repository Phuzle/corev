import { runEnterprise } from "../enterprise/orgs-helpers";

// Whose account does what in an organization, in a child `bun test` with COREV_BUILD_EDITION=enterprise.

runEnterprise("../accounts/accounts.ent.ts");
