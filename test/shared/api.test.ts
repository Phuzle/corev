import { expect, test } from "bun:test";
import type * as Server from "../../src/engine/types";
import type { Estimate as ServerEstimate, HistoryRow as ServerHistoryRow } from "../../src/engine/history";
import type { MemoryEntry as ServerMemoryEntry, MemoryProposal as ServerMemoryProposal, MemoryTab as ServerMemoryTab } from "../../src/memory";
import type { estimateReview, Job, JobChange, listJobs, usageNow } from "../../src/review";
import type * as Shared from "../../src/shared/api";

// Compile-time drift check: each server type must be assignable to the shared
// type the web app uses. `bunx tsc` fails here when one changes without the other.
type Assert<T extends true> = T;
type Fits<A, B> = [A] extends [B] ? true : false;

export type Checks = [
  Assert<Fits<Server.Finding, Shared.Finding>>,
  Assert<Fits<Server.AgentRun, Shared.AgentRun>>,
  Assert<Fits<Server.AgentDef, Shared.AgentDef>>,
  Assert<Fits<Server.GroupDef, Shared.GroupDef>>,
  Assert<Fits<Server.RunOptions, Shared.RunOptions>>,
  Assert<Fits<Server.RunEvent, Shared.RunEvent>>,
  Assert<Fits<Omit<Job, "anchors" | "diffs">, Shared.Review>>,
  Assert<Fits<JobChange, Shared.ReviewChange>>,
  Assert<Fits<ServerHistoryRow, Shared.HistoryRow>>,
  Assert<Fits<Omit<ServerEstimate, never>, Omit<Shared.Estimate, "group" | "effort" | "files" | "lines" | "agents">>>,
  Assert<Fits<Awaited<ReturnType<typeof listJobs>>[number], Shared.ReviewSummary>>,
  Assert<Fits<Awaited<ReturnType<typeof estimateReview>>, Shared.Estimate>>,
  Assert<Fits<Awaited<ReturnType<typeof usageNow>>, Shared.UsageNow>>,
  Assert<Fits<ServerMemoryTab, Shared.MemoryTab>>,
  Assert<Fits<ServerMemoryEntry, Shared.MemoryEntry>>,
  Assert<Fits<ServerMemoryProposal, Shared.MemoryProposal>>,
];

test("the shared CI types file has no imports", async () => {
  const src = await Bun.file(new URL("../../src/shared/ci.ts", import.meta.url)).text();
  expect(src).not.toMatch(/^\s*import\s/m);
});

test("the shared API types file has no imports", async () => {
  const src = await Bun.file(new URL("../../src/shared/api.ts", import.meta.url)).text();
  expect(src).not.toMatch(/^\s*import\s/m);
});
