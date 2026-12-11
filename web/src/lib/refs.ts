import type { HostId } from "@/components/kit";
import type { ReviewSummary } from "./client";

const RUNNING = new Set(["queued", "fetching", "waiting_ci", "reviewing"]);
export const isRunning = (r: Pick<ReviewSummary, "state">) => RUNNING.has(r.state);

export function hostOf(ref: string): HostId {
  if (ref.startsWith("local:")) return "local";
  if (/gitlab/i.test(ref)) return "gitlab";
  if (/bitbucket/i.test(ref)) return "bitbucket";
  if (/dev\.azure|visualstudio/i.test(ref)) return "azure";
  if (/gitea|codeberg|forgejo/i.test(ref)) return "gitea";
  return "github";
}
