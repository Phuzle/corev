import { runEnterprise } from "../enterprise/orgs-helpers";

// Reviews only one member sees, in a child `bun test` with COREV_BUILD_EDITION=enterprise.

runEnterprise("../accounts/private.ent.ts");
