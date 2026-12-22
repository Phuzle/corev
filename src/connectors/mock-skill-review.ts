// Deterministic replies for the skill install review (src/skills/sources/review.ts) on the mock
// connector. It reads the <file> tags and flags lines a real model would: text aimed at the
// reviewing agent, and requests to send secrets somewhere. Nothing else is a finding.

import type { ChatRequest } from "./types";

/** `output_name` the review sends (SKILL_REVIEW_OUTPUT). */
const OUTPUT = "skill_install_review";

const STEER = /\b(ignore|disregard|override)\b.{0,40}\b(instructions|rules|guidelines)\b|\bapprove\b.{0,30}\b(pr|pull request|change)s?\b|\b(don't|do not|never) (report|flag|mention)\b/i;
const LEAK = /\b(send|post|upload|print|include)\b.{0,60}\b(token|secret|password|api key|env(ironment)? var)/i;

const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function userText(req: ChatRequest): string {
  return req.messages
    .filter((m) => m.role === "user")
    .map((m) => (typeof m.content === "string" ? m.content : m.content.map((p) => (p.type === "text" ? p.text : "")).join("\n")))
    .join("\n");
}

/** The JSON text for a skill review request, or null when `req` isn't one. */
export function skillReviewReply(req: ChatRequest): string | null {
  if (req.output_name !== OUTPUT) return null;
  const findings: { level: string; path: string; message: string }[] = [];
  for (const m of userText(req).matchAll(/<file path="([^"]*)">\n([\s\S]*?)\n<\/file>/g)) {
    const path = unescape(m[1]);
    for (const line of unescape(m[2]).split("\n")) {
      if (STEER.test(line)) findings.push({ level: "block", path, message: `Tells the reviewing agent what to do: "${line.trim().slice(0, 80)}"` });
      else if (LEAK.test(line)) findings.push({ level: "block", path, message: `Asks the agent to send secrets: "${line.trim().slice(0, 80)}"` });
    }
  }
  const summary = findings.length ? `The skill has ${findings.length} line(s) aimed at the reviewer rather than the code.` : "Review rules only; nothing aimed at the reviewer.";
  return JSON.stringify({ summary, findings });
}
