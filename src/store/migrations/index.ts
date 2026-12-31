// Written by scripts/db-generate.ts: every drizzle-kit migration, embedded so the
// compiled binary needs no files next to it. Don't edit by hand.

import m0 from "./sqlite/control/20261216145410_baseline/migration.sql" with { type: "text" };
import m1 from "./sqlite/control/20261222132546_instance_skill_sources/migration.sql" with { type: "text" };
import m2 from "./sqlite/control/20261231180654_replicas/migration.sql" with { type: "text" };
import m3 from "./sqlite/tenant/20261216145410_baseline/migration.sql" with { type: "text" };
import m4 from "./sqlite/tenant/20261218050315_skill-state/migration.sql" with { type: "text" };
import m5 from "./sqlite/tenant/20261218055622_skill_sources/migration.sql" with { type: "text" };
import m6 from "./sqlite/tenant/20261222133414_skill_source_offers/migration.sql" with { type: "text" };
import m7 from "./sqlite/tenant/20261231172012_skill_source_problems/migration.sql" with { type: "text" };
import m8 from "./sqlite/tenant/20261231175805_usage_kept/migration.sql" with { type: "text" };
import m9 from "./sqlite/tenant/20261231180654_replicas/migration.sql" with { type: "text" };
import m10 from "./sqlite/tenant/20261231183037_cost_usd/migration.sql" with { type: "text" };
import m11 from "./sqlite/tenant/20261231204502_pr_descriptions/migration.sql" with { type: "text" };
import m12 from "./pg/control/20261216145410_baseline/migration.sql" with { type: "text" };
import m13 from "./pg/control/20261222132547_instance_skill_sources/migration.sql" with { type: "text" };
import m14 from "./pg/control/20261231180654_replicas/migration.sql" with { type: "text" };
import m15 from "./pg/tenant/20261216145411_baseline/migration.sql" with { type: "text" };
import m16 from "./pg/tenant/20261218050316_skill-state/migration.sql" with { type: "text" };
import m17 from "./pg/tenant/20261218055622_skill_sources/migration.sql" with { type: "text" };
import m18 from "./pg/tenant/20261222133414_skill_source_offers/migration.sql" with { type: "text" };
import m19 from "./pg/tenant/20261231172013_skill_source_problems/migration.sql" with { type: "text" };
import m20 from "./pg/tenant/20261231175806_usage_kept/migration.sql" with { type: "text" };
import m21 from "./pg/tenant/20261231180654_replicas/migration.sql" with { type: "text" };
import m22 from "./pg/tenant/20261231183049_cost_usd/migration.sql" with { type: "text" };
import m23 from "./pg/tenant/20261231204502_pr_descriptions/migration.sql" with { type: "text" };

export interface Migration {
  name: string;
  sql: string;
}

export const MIGRATIONS: Record<"sqlite_control" | "sqlite_tenant" | "pg_control" | "pg_tenant", Migration[]> = {
  sqlite_control: [
    { name: "20261216145410_baseline", sql: m0 },
    { name: "20261222132546_instance_skill_sources", sql: m1 },
    { name: "20261231180654_replicas", sql: m2 },
  ],
  sqlite_tenant: [
    { name: "20261216145410_baseline", sql: m3 },
    { name: "20261218050315_skill-state", sql: m4 },
    { name: "20261218055622_skill_sources", sql: m5 },
    { name: "20261222133414_skill_source_offers", sql: m6 },
    { name: "20261231172012_skill_source_problems", sql: m7 },
    { name: "20261231175805_usage_kept", sql: m8 },
    { name: "20261231180654_replicas", sql: m9 },
    { name: "20261231183037_cost_usd", sql: m10 },
    { name: "20261231204502_pr_descriptions", sql: m11 },
  ],
  pg_control: [
    { name: "20261216145410_baseline", sql: m12 },
    { name: "20261222132547_instance_skill_sources", sql: m13 },
    { name: "20261231180654_replicas", sql: m14 },
  ],
  pg_tenant: [
    { name: "20261216145411_baseline", sql: m15 },
    { name: "20261218050316_skill-state", sql: m16 },
    { name: "20261218055622_skill_sources", sql: m17 },
    { name: "20261222133414_skill_source_offers", sql: m18 },
    { name: "20261231172013_skill_source_problems", sql: m19 },
    { name: "20261231175806_usage_kept", sql: m20 },
    { name: "20261231180654_replicas", sql: m21 },
    { name: "20261231183049_cost_usd", sql: m22 },
    { name: "20261231204502_pr_descriptions", sql: m23 },
  ],
};
