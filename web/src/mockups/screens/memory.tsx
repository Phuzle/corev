// Memory: notes every review in a scope starts with.
// memory, memory-empty and memory-viewonly render the browser; memory-proposals the inbox.
// Parts live in ../memory/ (browser, entry, dialogs, proposals, data).
import { MemoryBrowser } from "../memory/browser";
import { ProposalsInbox } from "../memory/proposals";
import { useNav } from "../lib/nav";

export default function MemoryScreen() {
  const { screen, edition, params } = useNav();
  return screen === "memory-proposals" ? <ProposalsInbox key={`${edition}|${params.role ?? ""}`} /> : <MemoryBrowser />;
}
