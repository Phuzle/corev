// A deterministic reply for drafting eval fixtures (src/skills/publish/draft.ts) on the mock
// connector: two seeded cases and a clean one, the same every time.
import type { ChatRequest } from "./types";

/** `output_name` the draft sends (FIXTURES_OUTPUT). */
const OUTPUT = "skill_fixtures";

const file = (...lines: string[]) => `${lines.join("\n")}\n`;
const total = (body: string) => file("import type { Item } from \"./types\";", "", "/** The order's total in cents. */", "export function total(items: Item[]): number {", body, "}");
const SUM = "  return items.reduce((sum, i) => sum + i.cents * i.quantity, 0);";
const FLOAT = "  return items.reduce((sum, i) => sum + parseFloat(i.price) * i.quantity, 0);";
const ROUND = "  return Math.round(items.reduce((sum, i) => sum + i.cents * i.quantity * 1.0825, 0));";
const GUARD = "  if (items.length === 0) return 0;";

export function skillFixturesReply(req: ChatRequest): string | null {
  if (req.output_name !== OUTPUT) return null;
  const base = { language: "typescript", path: "src/orders/total.ts", before: total(SUM) };
  return JSON.stringify({
    fixtures: [
      { ...base, name: "float-price-sum", description: "The order total switches from integer cents to floating-point prices.", after: total(FLOAT), clean: false, expect: [{ line: FLOAT, mentions: ["float"] }] },
      { ...base, name: "tax-in-the-sum", description: "The order total multiplies each line by a hard-coded tax rate.", after: total(ROUND), clean: false, expect: [{ line: ROUND, mentions: ["round", "tax"] }] },
      { ...base, name: "empty-order", description: "An early return for an empty order; amounts stay in integer cents.", after: total(`${GUARD}\n${SUM}`), clean: true, expect: [] },
    ],
  });
}
