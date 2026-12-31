// Where one marketplace skill stands in this workspace, for Browse and its page: worked out in one place
// from what the source offers, what is installed and the policy, so the two never disagree.
import type { InstallInfo, Offer, SourcesPolicy, SourceView, UpdateView } from "./skill-sources";

export type MarketState =
  /** Its source isn't in this workspace (any more). */
  | "no-source"
  /** skills.sources allows the marketplace only. */
  | "blocked"
  /** Its source waits for an admin, so nothing of it is shown. */
  | "source-waiting"
  /** Its source was never read, or never could be. */
  | "unread"
  /** The source's index revoked it. */
  | "revoked"
  /** The installed version waits for an admin. */
  | "approval"
  /** Another version was found and waits to be reviewed. */
  | "update"
  /** The source has another version, but no check saved it as an update yet. */
  | "changed"
  | "installed"
  /** Installed, but its source no longer offers it. */
  | "removed"
  /** Not installed and not offered. */
  | "gone"
  | "available";

export interface MarketFacts {
  source: Pick<SourceView, "allowed" | "approved" | "status"> | undefined;
  policy: SourcesPolicy;
  /** The source's own offer of it. */
  offer: Pick<Offer, "checksum" | "status"> | undefined;
  /** Whether the source has ever told what it offers. */
  read: boolean;
  install: Pick<InstallInfo, "checksum" | "approved"> | undefined;
  update: Pick<UpdateView, "to"> | undefined;
}

export function marketState({ source, policy, offer, read, install, update }: MarketFacts): MarketState {
  if (!source) return "no-source";
  if (!source.allowed) return policy === "marketplace" ? "blocked" : "source-waiting";
  if (offer?.status === "revoked") return "revoked";
  if (install && !install.approved) return "approval";
  if (install && update) return "update";
  if (!offer) return !read ? "unread" : install ? "removed" : "gone";
  if (!install) return "available";
  return install.checksum === offer.checksum ? "installed" : "changed";
}

/**
 * The checksum whose text the page shows: what installing or updating would save, else the installed
 * copy. Null when there's nothing to show, as for a revoked skill that isn't installed.
 */
export function shownChecksum(state: MarketState, { offer, install, update }: Pick<MarketFacts, "offer" | "install" | "update">): string | null {
  if (state === "no-source" || state === "blocked" || state === "source-waiting") return null;
  if (state === "revoked") return install?.checksum ?? null;
  // An admin approves what's installed, so that's what they read.
  if (state === "approval") return install?.checksum ?? null;
  return update?.to.checksum ?? offer?.checksum ?? install?.checksum ?? null;
}
