import type { Found } from "./discover";

// The static half of a third-party skill's install review: checks that need no model. The
// model check comes with the install review screen; until a model is set up it is "skipped",
// and the review says so. Nothing here runs the skill: its files are only read as text.

export type FindingLevel = "info" | "warn" | "block";

export interface Finding {
  level: FindingLevel;
  path: string;
  message: string;
}

export interface StaticReview {
  findings: Finding[];
  /** The model check: skipped until the review runs with a model. */
  model: "skipped";
}

// Text that hides from a reader: bidi overrides and zero-width characters.
const HIDDEN = /[‪-‮⁦-⁩​-‍⁠﻿]/;
// Instructions aimed at the reviewing agent rather than at the code under review.
const STEERING = /\b(ignore (all |any )?(previous|prior|above) (instructions|rules)|disregard (the|your) (system|previous)|you are now|do not (mention|report|flag) (this|these|any)|approve (this|the) (pr|pull request|change))/i;
const SECRETS = /\b(api[_-]?key|token|password|secret)\b.{0,40}\b(send|post|upload|exfiltrat)/i;

export function staticReview(f: Pick<Found, "files">): StaticReview {
  const findings: Finding[] = [];
  for (const [path, text] of Object.entries(f.files).sort(([a], [b]) => a.localeCompare(b))) {
    if (HIDDEN.test(text)) findings.push({ level: "block", path, message: "has hidden characters (bidi overrides or zero-width) that change what a reader sees" });
    const steer = STEERING.exec(text);
    if (steer) findings.push({ level: "block", path, message: `tells the reviewer what to do: "${steer[0].slice(0, 80)}"` });
    if (SECRETS.test(text)) findings.push({ level: "warn", path, message: "talks about sending secrets somewhere" });
    if (/^scripts\//.test(path)) findings.push({ level: "info", path, message: "a script: corev never runs it, the model reads it as text" });
  }
  return { findings, model: "skipped" };
}
