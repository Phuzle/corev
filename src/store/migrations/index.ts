// Written by scripts/db-generate.ts: every drizzle-kit migration, embedded so the
// compiled binary needs no files next to it. Don't edit by hand.

import m0 from "./sqlite/control/20261216145410_baseline/migration.sql" with { type: "text" };
import m1 from "./sqlite/control/20261222132546_instance_skill_sources/migration.sql" with { type: "text" };
import m2 from "./sqlite/tenant/20261216145410_baseline/migration.sql" with { type: "text" };
import m3 from "./sqlite/tenant/20261218050315_skill-state/migration.sql" with { type: "text" };
import m4 from "./sqlite/tenant/20261218055622_skill_sources/migration.sql" with { type: "text" };
import m5 from "./sqlite/tenant/20261222133414_skill_source_offers/migration.sql" with { type: "text" };
import m6 from "./sqlite/tenant/20261231172012_skill_source_problems/migration.sql" with { type: "text" };
import m7 from "./pg/control/20261216145410_baseline/migration.sql" with { type: "text" };
import m8 from "./pg/control/20261222132547_instance_skill_sources/migration.sql" with { type: "text" };
import m9 from "./pg/tenant/20261216145411_baseline/migration.sql" with { type: "text" };
import m10 from "./pg/tenant/20261218050316_skill-state/migration.sql" with { type: "text" };
import m11 from "./pg/tenant/20261218055622_skill_sources/migration.sql" with { type: "text" };
import m12 from "./pg/tenant/20261222133414_skill_source_offers/migration.sql" with { type: "text" };
import m13 from "./pg/tenant/20261231172013_skill_source_problems/migration.sql" with { type: "text" };

export interface Migration {
  name: string;
  sql: string;
}

export const MIGRATIONS: Record<"sqlite_control" | "sqlite_tenant" | "pg_control" | "pg_tenant", Migration[]> = {
  sqlite_control: [
    { name: "20261216145410_baseline", sql: m0 },
    { name: "20261222132546_instance_skill_sources", sql: m1 },
  ],
  sqlite_tenant: [
    { name: "20261216145410_baseline", sql: m2 },
    { name: "20261218050315_skill-state", sql: m3 },
    { name: "20261218055622_skill_sources", sql: m4 },
    { name: "20261222133414_skill_source_offers", sql: m5 },
    { name: "20261231172012_skill_source_problems", sql: m6 },
  ],
  pg_control: [
    { name: "20261216145410_baseline", sql: m7 },
    { name: "20261222132547_instance_skill_sources", sql: m8 },
  ],
  pg_tenant: [
    { name: "20261216145411_baseline", sql: m9 },
    { name: "20261218050316_skill-state", sql: m10 },
    { name: "20261218055622_skill_sources", sql: m11 },
    { name: "20261222133414_skill_source_offers", sql: m12 },
    { name: "20261231172013_skill_source_problems", sql: m13 },
  ],
};
