import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { controlOrm } from "../../src/store/orm";

// tx() on SQLite: two transactions started at the same time run one after the other. Sharing one
// would let both read before either writes, and a ROLLBACK of one would undo the other.

const open = () => {
  const raw = new Database(":memory:");
  raw.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER)");
  return controlOrm(raw);
};
const turn = () => new Promise((r) => setTimeout(r, 1));

describe("transactions on SQLite", () => {
  test("two at the same time don't see each other's reads", async () => {
    const o = open();
    const s = o.t.settings;
    await o.db.insert(s).values({ key: "n", value: "0", updated_at: 0 });
    const add = () =>
      o.tx(async (db) => {
        const [r] = await db.select({ value: s.value }).from(s).where(eq(s.key, "n"));
        await turn();
        await db.update(s).set({ value: String(Number(r!.value) + 1) }).where(eq(s.key, "n"));
      });
    const first = add();
    await turn(); // the first has begun
    await Promise.all([first, add(), add()]);
    expect((await o.db.select({ value: s.value }).from(s))[0]!.value).toBe("3");
  });

  test("one that fails doesn't undo another that said it worked", async () => {
    const o = open();
    const s = o.t.settings;
    const bad = o.tx(async (db) => {
      await db.insert(s).values({ key: "bad", value: "1", updated_at: 0 });
      await turn();
      await turn();
      throw new Error("no");
    });
    const failed = bad.catch((e: Error) => e.message);
    await Promise.resolve();
    await Promise.resolve();
    await o.tx(async (db) => void (await db.insert(s).values({ key: "good", value: "1", updated_at: 0 })));
    expect(await failed).toBe("no");
    expect((await o.db.select({ key: s.key }).from(s)).map((r) => r.key)).toEqual(["good"]);
  });

  test("a call from inside a transaction joins it, also after a wait", async () => {
    const o = open();
    const s = o.t.settings;
    await o
      .tx(async (db) => {
        await db.insert(s).values({ key: "outer", value: "1", updated_at: 0 });
        await turn();
        await o.tx(async (inner) => void (await inner.insert(s).values({ key: "inner", value: "1", updated_at: 0 })));
        throw new Error("undo both");
      })
      .catch(() => {});
    expect(await o.db.select().from(s)).toEqual([]);
  });

  test("work left running by a finished transaction starts its own", async () => {
    const o = open();
    const s = o.t.settings;
    let late: Promise<unknown> = Promise.resolve();
    await o.tx(async () => {
      late = turn().then(turn).then(() => o.tx(async (db) => void (await db.insert(s).values({ key: "late", value: "1", updated_at: 0 }))));
    });
    await late;
    expect(await o.db.select().from(s)).toHaveLength(1);
  });
});
