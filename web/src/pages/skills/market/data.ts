// The marketplace's data, joined once for Browse, Sources and a skill's page.
import { marketState, type MarketFacts, type MarketState } from "@shared/skill-market";
import type { InstallInfo, SourceOffers, UpdateView } from "@shared/skill-sources";
import { useMemo } from "react";
import { useInstalls, useOffers, useSourcePolicy, useSources, useUpdates } from "../sources/api";
import type { SourceRow } from "../sources/sources-view";

export type MarketOffer = SourceOffers["offers"][number];

/** One skill of one source, with everything this workspace knows of it. */
export interface MarketSkill {
  ref: string;
  name: string;
  source: SourceRow;
  offer: MarketOffer | undefined;
  install: InstallInfo | undefined;
  update: UpdateView | undefined;
  state: MarketState;
}

export function useMarket(ws: string) {
  const pol = useSourcePolicy(ws);
  const sources = useSources(ws);
  const offers = useOffers(ws);
  const installs = useInstalls(ws);
  const updates = useUpdates(ws);
  const all = [sources, offers, installs, updates];

  const joined = useMemo(() => {
    const offered = new Map((offers.data?.sources ?? []).map((o) => [o.source_id, o.offers]));
    const installOf = new Map((installs.data?.installs ?? []).map((i) => [i.ref, i]));
    const updateOf = new Map((updates.data?.updates ?? []).map((u) => [u.ref, u]));
    const rows: SourceRow[] = (sources.data?.sources ?? []).map((s) => ({
      ...s,
      skills: (offered.get(s.id) ?? []).filter((o) => o.status !== "revoked").length,
      moved: (updates.data?.updates ?? []).find((u) => u.moved && installOf.get(u.ref)?.source_id === s.id)?.moved ?? null,
      private: s.has_secret || s.auth !== "none",
    }));
    const skill = (source: SourceRow, name: string, offer: MarketOffer | undefined): MarketSkill => {
      const ref = `${source.name}/${name}`;
      const list = offered.get(source.id) ?? [];
      const facts: MarketFacts = { source, policy: pol.policy, offer, read: source.status.state === "ok" || list.length > 0, install: installOf.get(ref), update: updateOf.get(ref) };
      return { ref, name, source, offer, install: installOf.get(ref), update: updateOf.get(ref), state: marketState(facts) };
    };
    return {
      rows,
      installOf,
      /** What Browse lists: every offer, but a revoked skill only where it's installed. */
      skills: rows.flatMap((s) => (offered.get(s.id) ?? []).filter((o) => o.status !== "revoked" || installOf.has(o.ref)).map((o) => skill(s, o.name, o))),
      /** One skill by its address. Undefined when the workspace has no such source. */
      find: (source: string, name: string): MarketSkill | undefined => {
        const s = rows.find((r) => r.name === source && r.allowed) ?? rows.find((r) => r.name === source);
        return s && skill(s, name, offered.get(s.id)?.find((o) => o.name === name));
      },
    };
  }, [sources.data, offers.data, installs.data, updates.data, pol.policy]);

  return {
    ...joined,
    pol,
    loading: pol.loading || all.some((q) => q.isLoading),
    error: pol.error ?? all.find((q) => q.error)?.error ?? null,
    sourcesLoading: sources.isLoading,
    sourcesError: sources.error,
    retry: () => all.forEach((q) => void q.refetch()),
  };
}
