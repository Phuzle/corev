import { type CheckStatus, FIXTURE_LANGUAGES, type PublishDetails, type PublishFixture, type PublishState, SKILL_CATEGORIES, type SkillCategory } from "@shared/skill-publish";
import { cn } from "cn";
import { BookText, CircleCheck, CircleX, Container, CreditCard, Database, Languages, Layers, type LucideIcon, Shield, TestTubeDiagonal, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { plural } from "../lib";

/** A fixture on the page. A draft from the model doesn't count, and isn't sent, until a person keeps it. */
export interface LocalFixture extends PublishFixture {
  id: string;
  draft: boolean;
}

/** What the person has filled in so far. */
export interface Work {
  publisher: string;
  version: string;
  licence: string;
  category: string;
  changelog: string;
  fixtures: LocalFixture[];
}

let n = 0;
export const localId = () => `f${Date.now().toString(36)}${++n}`;
export const local = (f: PublishFixture, draft: boolean): LocalFixture => ({ ...f, id: localId(), draft });

/** A version is a whole number, as in corev-skills' index.json. */
export const wholeVersion = (v: string) => (/^[1-9]\d{0,5}$/.test(v.trim()) ? Number(v.trim()) : null);

const storeKey = (ws: string, name: string) => `corev.publish.${ws}.${name}`;

/** This tab's unfinished work, if any. */
export function keptWork(ws: string, name: string): Work | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(storeKey(ws, name)) ?? "null") as Work | null;
    if (kept && Array.isArray(kept.fixtures)) return kept;
  } catch {}
  return null;
}

/** Where the page starts with nothing unfinished: what was sent last time, else a first version. */
export function startWork(s: PublishState): Work {
  const d = s.details;
  const publisher = d.publisher && (!s.publishers.length || s.publishers.includes(d.publisher)) ? d.publisher : (s.publishers[0] ?? "");
  const last = s.last[publisher] ?? 0;
  // A version that is in the registry already: this is the next one, with its own changelog.
  const next = !d.version || d.version <= last;
  return {
    publisher,
    version: String(next ? last + 1 : d.version),
    licence: d.licence ?? "MIT",
    category: d.category ?? "",
    changelog: next ? "" : (d.changelog ?? ""),
    fixtures: s.fixtures.map((f) => local(f, false)),
  };
}

export function keepWork(ws: string, name: string, w: Work | null) {
  try {
    if (w) sessionStorage.setItem(storeKey(ws, name), JSON.stringify(w));
    else sessionStorage.removeItem(storeKey(ws, name));
  } catch {}
}

export const kept = (w: Work): PublishFixture[] => w.fixtures.filter((f) => !f.draft).map(({ id: _, draft: __, ...f }) => f);
export const detailsOf = (w: Work): PublishDetails => ({ publisher: w.publisher, version: wholeVersion(w.version) ?? 0, licence: w.licence, category: w.category, changelog: w.changelog.trim() });

export const versionProblem = (w: Work, last: number | undefined) => {
  const v = wholeVersion(w.version);
  if (v === null) return "Use a whole number, for example 3.";
  return last !== undefined && v <= last ? `Must be higher than ${last}, the last published version.` : null;
};

export const languages = [...FIXTURE_LANGUAGES];

const categoryIcons: Record<SkillCategory, LucideIcon> = { Frameworks: Layers, Languages, Security: Shield, Infra: Container, Data: Database, Payments: CreditCard, Testing: TestTubeDiagonal, Docs: BookText };
export function CategoryIcon({ category, className }: { category: string; className?: string }) {
  const Icon = (SKILL_CATEGORIES as readonly string[]).includes(category) ? categoryIcons[category as SkillCategory] : Layers;
  return <Icon className={className} />;
}

export const statusMeta: Record<CheckStatus, { label: string; icon: LucideIcon; text: string; badge: string }> = {
  pass: { label: "Pass", icon: CircleCheck, text: "text-emerald-600 dark:text-emerald-400", badge: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  warn: { label: "Warning", icon: TriangleAlert, text: "text-amber-600 dark:text-amber-400", badge: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  fail: { label: "Fail", icon: CircleX, text: "text-destructive", badge: "bg-destructive/10 text-destructive dark:bg-destructive/20" },
};

export function StatusBadge({ status, count }: { status: CheckStatus; count?: number }) {
  const m = statusMeta[status];
  return (
    <Badge className={cn("gap-1", m.badge)}>
      <m.icon /> {count === undefined ? m.label : status === "fail" ? `${count} failed` : status === "warn" ? plural(count, "warning") : `${count} passed`}
    </Badge>
  );
}
