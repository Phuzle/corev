// Shared shape for opening the New review dialog prefilled: a rerun of a past
// run, or an action card from Cori. Nothing runs until the user presses Start.
import type { Effort } from "../data";

export interface RunOptions {
  /** PR URL or "owner/repo#123". */
  change: string;
  /** Several changes reviewed together as one bundle (change is the first of them). */
  changes?: string[];
  /** Agent group name, e.g. "Payments strict"; or leave out and list agents. */
  group?: string;
  agents?: string[];
  effort?: Effort;
  /** Model override; undefined = each agent's own model. */
  model?: string;
  /** "review-only" never posts; "approve" waits for you to post; "auto" posts when done. */
  mode?: "review-only" | "approve" | "auto";
  /** Limit the run to these paths. */
  files?: string[];
  budget?: number;
  /** Free text the lead agent reads for this run only. */
  notes?: string;
  /** Only re-check this one finding. */
  findingId?: string;
  /** Review only what changed since this commit (incremental). */
  sinceCommit?: string;
}

export interface RunPrefill extends RunOptions {
  /** The run this one repeats: options that differ from it get a "changed" badge. */
  from?: { runId: string; label: string; options: RunOptions };
  /** Who prefilled it, shown at the top of the dialog. */
  source?: "rerun" | "cori" | "followup";
}
