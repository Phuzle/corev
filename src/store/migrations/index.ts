// Written by scripts/db-generate.ts: every drizzle-kit migration, embedded so the
// compiled binary needs no files next to it. Don't edit by hand.

import m0 from "./sqlite/control/20261215125740_baseline/migration.sql" with { type: "text" };
import m1 from "./sqlite/tenant/20261215125741_baseline/migration.sql" with { type: "text" };
import m2 from "./sqlite/tenant/20261215225618_prs/migration.sql" with { type: "text" };
import m3 from "./pg/control/20261215125741_baseline/migration.sql" with { type: "text" };
import m4 from "./pg/tenant/20261215125741_baseline/migration.sql" with { type: "text" };
import m5 from "./pg/tenant/20261215225618_prs/migration.sql" with { type: "text" };

export interface Migration {
  name: string;
  sql: string;
}

export const MIGRATIONS: Record<"sqlite_control" | "sqlite_tenant" | "pg_control" | "pg_tenant", Migration[]> = {
  sqlite_control: [
    { name: "20261215125740_baseline", sql: m0 },
  ],
  sqlite_tenant: [
    { name: "20261215125741_baseline", sql: m1 },
    { name: "20261215225618_prs", sql: m2 },
  ],
  pg_control: [
    { name: "20261215125741_baseline", sql: m3 },
  ],
  pg_tenant: [
    { name: "20261215125741_baseline", sql: m4 },
    { name: "20261215225618_prs", sql: m5 },
  ],
};
