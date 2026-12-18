// Marketplace tab of the Skills page: Browse (skills from every allowed source) and Sources (skill-sources.tsx).
import { cn } from "cn";
import {
  BadgeCheck,
  BookText,
  Braces,
  Check,
  CircleArrowUp,
  CircleDashed,
  Clock,
  Container,
  CreditCard,
  Database,
  Download,
  FilterX,
  FlaskConical,
  Languages,
  Layers,
  LayoutGrid,
  Lock,
  type LucideIcon,
  Pin,
  Scale,
  Search,
  Server,
  Shield,
  Tags,
  TestTubeDiagonal,
  UserPlus,
} from "lucide-react";
import { useState } from "react";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { SortSelect } from "@/components/data/collection";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { registryLanguageLabels, type RegistrySkill, registrySkills, skillCategories, type SkillCategory, skillRegistries, type SkillRegistry, type SourcesPolicy, sourcesPolicy } from "../data";
import { Monogram } from "../kit";
import { useNav } from "../lib/nav";
import { InstallReviewDialog } from "./skill-install-review";
import { type AddKind, SourceChip, SourceMark, Sources, sourceAllowed } from "./skill-sources";

export { GitHostIcon, RegistryTile } from "./skill-sources";

type View = "browse" | "registries";

const installedClass = "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";

const initials = (name: string) =>
  name
    .split(/[-/\s.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

const fmtInstalls = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));

const langLabel = (l: string) => registryLanguageLabels[l] ?? l;

/** "3 days ago" → 3, for the "Recently updated" sort. */
function ageDays(s: string) {
  if (s === "yesterday") return 1;
  if (s === "today" || s === "just now") return 0;
  const m = s.match(/(\d+)\s+(day|week|month)/);
  if (!m) return 999;
  return Number(m[1]) * { day: 1, week: 7, month: 30 }[m[2] as "day" | "week" | "month"];
}

// ───────────────────────── shared bits (also used by the detail screen and the site) ─────────────────────────

/** Registry language ids that have a brand mark. SQL has none (lucide Database); "any" gets Languages. */
const languageBrands: Record<string, BrandId> = {
  typescript: "typescript",
  python: "python",
  go: "go",
  rust: "rust",
  yaml: "yaml",
  terraform: "terraform",
  graphql: "graphql",
  java: "java",
  kotlin: "kotlin",
};

/** A registry language's mark, the same size as a lucide icon. */
export function LanguageIcon({ lang, tone, className }: { lang: string; tone?: "color" | "mono"; className?: string }) {
  return <BrandIcon brand={languageBrands[lang]} tone={tone} fallback={lang === "sql" ? Database : lang === "any" ? Languages : Braces} className={className} />;
}

/** One icon per marketplace category. */
const categoryIcons: Record<SkillCategory, LucideIcon> = {
  Frameworks: Layers,
  Languages: Languages,
  Security: Shield,
  Infra: Container,
  Data: Database,
  Payments: CreditCard,
  Testing: TestTubeDiagonal,
  Docs: BookText,
};

export function CategoryIcon({ category, className }: { category: SkillCategory; className?: string }) {
  const Icon = categoryIcons[category];
  return <Icon className={className} />;
}

/** Git host of a registry URL. Self-hosted or unknown hosts have no brand. */
export function VerifiedBadge({ className }: { className?: string }) {
  return (
    <Badge variant="outline" className={cn("gap-1 border-sky-500/30 text-sky-700 dark:text-sky-400", className)}>
      <BadgeCheck /> Verified
    </Badge>
  );
}

export function PrivateRegistryBadge({ registry }: { registry: string }) {
  return (
    <Badge variant="secondary" className="max-w-full gap-1 font-normal">
      <Lock /> <span className="truncate">{registry} · private</span>
    </Badge>
  );
}

export function EvalsLine({ evals, className }: { evals: RegistrySkill["evals"]; className?: string }) {
  if (evals.seeded === 0)
    return (
      <span className={cn("flex items-center gap-1", className)}>
        <FlaskConical className="size-3.5 shrink-0" /> No eval fixtures
      </span>
    );
  return (
    <span className={cn("flex items-center gap-1", className)}>
      <FlaskConical className="size-3.5 shrink-0" />
      <span>
        <span className="font-medium text-foreground/80 tabular-nums">
          {evals.found}/{evals.seeded}
        </span>{" "}
        found · {evals.falsePositives === 0 ? "no false positives" : `${evals.falsePositives} false ${evals.falsePositives === 1 ? "positive" : "positives"}`}
      </span>
    </span>
  );
}

export function LanguageChips({ languages }: { languages: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {languages.map((l) => (
        <Badge key={l} variant="outline" className="font-normal">
          <LanguageIcon lang={l} className="size-3" />
          {l === "any" ? "Any language" : langLabel(l)}
        </Badge>
      ))}
    </div>
  );
}

// ───────────────────────── Marketplace ─────────────────────────

export function Marketplace({ initialView = "browse", initialAdd }: { initialView?: View; initialAdd?: AddKind }) {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const [view, setView] = useState<View>(initialView);
  const [registries, setRegistries] = useState<SkillRegistry[]>(skillRegistries);
  const [policyPersonal, setPolicyPersonal] = useState<SourcesPolicy>(sourcesPolicy.personal.value);
  const policy = enterprise ? sourcesPolicy.enterprise.value : policyPersonal;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup type="single" variant="outline" spacing={0} value={view} onValueChange={(v) => v && setView(v as View)} aria-label="Marketplace view">
          <ToggleGroupItem value="browse" className="px-3">
            <LayoutGrid /> Browse
          </ToggleGroupItem>
          <ToggleGroupItem value="registries" className="px-3">
            <Server /> Sources
            <span className="text-xs text-muted-foreground tabular-nums">{registries.length}</span>
          </ToggleGroupItem>
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">{enterprise ? "Installs apply to everyone in Acme Inc." : "Installs apply to this workspace."}</p>
      </div>

      {view === "browse" ? (
        <Browse registries={registries} policy={policy} />
      ) : (
        <Sources registries={registries} setRegistries={setRegistries} policy={policy} setPolicy={setPolicyPersonal} initialAdd={initialAdd} />
      )}
    </div>
  );
}

// ───────────────────────── Browse ─────────────────────────

type InstallState = "installed" | "update" | "not";
const installState = (s: RegistrySkill): InstallState => (!s.installed ? "not" : !s.installed.pinned && s.installed.version !== s.version ? "update" : "installed");
const installMeta: Record<InstallState, { label: string; icon: LucideIcon }> = {
  installed: { label: "Installed", icon: Check },
  update: { label: "Update available", icon: CircleArrowUp },
  not: { label: "Not installed", icon: CircleDashed },
};

// No checkboxes or bulk actions: installing goes through a per-skill install review, and the real API has no install yet.
function Browse({ registries, policy }: { registries: SkillRegistry[]; policy: SourcesPolicy }) {
  const { go } = useNav();
  const [query, setQuery] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [publishers, setPublishers] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [view, setView] = useViewMode("skill-market", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "installs", dir: "asc" });
  const [installing, setInstalling] = useState<RegistrySkill | null>(null);

  const available = registrySkills.filter((s) => {
    const reg = registries.find((r) => r.name === s.registry);
    return reg && sourceAllowed(reg, policy);
  });

  const q = query.trim().toLowerCase();
  const rows = available.filter(
    (s) =>
      (!categories.length || categories.includes(s.category)) &&
      (!languages.length || s.languages.some((l) => languages.includes(l)) || s.languages.includes("any")) &&
      (!publishers.length || publishers.includes(s.verified ? "verified" : "community")) &&
      (!states.length || states.includes(installState(s))) &&
      (!sources.length || sources.includes(s.registry)) &&
      (!q || s.name.includes(q) || s.description.toLowerCase().includes(q) || s.author.toLowerCase().includes(q)),
  );

  const filtered = !!(q || categories.length || languages.length || publishers.length || states.length || sources.length);
  const clear = () => {
    setQuery("");
    setSources([]);
    setCategories([]);
    setLanguages([]);
    setPublishers([]);
    setStates([]);
  };

  const categoryN = countBy(available, (s) => s.category);
  const categoryOpts: FilterOption[] = skillCategories.map((c) => ({ value: c, label: c, icon: <CategoryIcon category={c} />, count: categoryN.get(c) ?? 0 }));
  const langN = countBy(available, (s) => s.languages.filter((l) => l !== "any"));
  const langOpts: FilterOption[] = [...langN].sort(([a], [b]) => langLabel(a).localeCompare(langLabel(b))).map(([l, n]) => ({ value: l, label: langLabel(l), icon: <LanguageIcon lang={l} />, count: n }));
  const pubN = countBy(available, (s) => (s.verified ? "verified" : "community"));
  const pubOpts: FilterOption[] = [
    { value: "verified", label: "Verified", icon: <BadgeCheck />, count: pubN.get("verified") ?? 0 },
    { value: "community", label: "Community", icon: <UserPlus />, count: pubN.get("community") ?? 0 },
  ];
  const sourceN = countBy(available, (s) => s.registry);
  const sourceOpts: FilterOption[] = registries
    .filter((r) => sourceN.has(r.name))
    .map((r) => ({ value: r.name, label: r.name, icon: <SourceMark source={r} />, count: sourceN.get(r.name) ?? 0 }));
  const stateN = countBy(available, installState);
  const stateOpts: FilterOption[] = (Object.keys(installMeta) as InstallState[]).map((k) => {
    const M = installMeta[k].icon;
    return { value: k, label: installMeta[k].label, icon: <M />, count: stateN.get(k) ?? 0 };
  });

  const columns: Column<RegistrySkill>[] = [
    {
      id: "name",
      header: "Skill",
      sortValue: (s) => s.name,
      className: "w-full max-w-0",
      cell: (s) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <Monogram text={initials(s.name)} />
          <div className="min-w-0">
            <div className="truncate font-mono text-sm font-medium">{s.name}</div>
            <div className="truncate text-xs text-muted-foreground">{s.description}</div>
          </div>
        </div>
      ),
    },
    {
      id: "author",
      header: "Author",
      hideBelow: "@3xl",
      sortValue: (s) => s.author,
      cell: (s) => (
        <span className="inline-flex items-center gap-1.5">
          {s.author}
          {s.verified && <BadgeCheck className="size-3.5 text-sky-700 dark:text-sky-400" aria-label="Verified" />}
        </span>
      ),
    },
    {
      id: "source",
      header: "Source",
      hideBelow: "@5xl",
      sortValue: (s) => s.registry,
      cell: (s) => {
        const r = registries.find((x) => x.name === s.registry);
        return r ? <SourceChip name={r.name} kind={r.type} url={r.url} className="max-w-44" /> : s.registry;
      },
    },
    {
      id: "category",
      header: "Category",
      hideBelow: "@4xl",
      sortValue: (s) => s.category,
      className: "text-muted-foreground",
      cell: (s) => (
        <span className="inline-flex items-center gap-1.5">
          <CategoryIcon category={s.category} className="size-3.5" /> {s.category}
        </span>
      ),
    },
    {
      id: "languages",
      header: "Languages",
      hideBelow: "@5xl",
      sortValue: (s) => langLabel(s.languages[0] ?? ""),
      cell: (s) => (
        <span className="flex items-center gap-1.5 text-muted-foreground">
          {s.languages.slice(0, 3).map((l) => (
            <span key={l} title={l === "any" ? "Any language" : langLabel(l)} className="inline-flex">
              <LanguageIcon lang={l} className="size-4" />
              <span className="sr-only">{l === "any" ? "Any language" : langLabel(l)}</span>
            </span>
          ))}
          {s.languages.length > 3 && <span className="text-xs">+{s.languages.length - 3}</span>}
        </span>
      ),
    },
    { id: "installs", header: "Installs", align: "right", hideBelow: "@xl", sortValue: (s) => -s.installs, className: "text-muted-foreground tabular-nums", cell: (s) => fmtInstalls(s.installs) },
    { id: "updated", header: "Updated", hideBelow: "@2xl", sortValue: (s) => ageDays(s.updated), className: "text-muted-foreground", cell: (s) => s.updated },
    {
      id: "status",
      header: "Status",
      align: "right",
      sortValue: (s) => ["update", "installed", "not"].indexOf(installState(s)),
      cell: (s) => <div onClick={(e) => e.stopPropagation()}>{statusCell(s)}</div>,
    },
  ];

  const statusCell = (s: RegistrySkill) => {
    const st = installState(s);
    if (st === "not")
      return (
        <Button size="xs" variant="outline" onClick={() => setInstalling(s)}>
          <Download /> Install
        </Button>
      );
    if (st === "update")
      return (
        <Button size="xs" onClick={() => go("skill-update", { skill: s.name })}>
          <CircleArrowUp /> Update
        </Button>
      );
    return s.installed!.pinned ? (
      <Badge variant="secondary" className="gap-1">
        <Pin /> {s.installed!.version}
      </Badge>
    ) : (
      <Badge className={cn("gap-1", installedClass)}>
        <Check /> {s.installed!.version}
      </Badge>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search the marketplace" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the marketplace" />
        </InputGroup>
        <MultiSelectFilter label="Category" icon={Tags} options={categoryOpts} value={categories} onChange={setCategories} />
        <MultiSelectFilter label="Language" icon={Languages} options={langOpts} value={languages} onChange={setLanguages} />
        <MultiSelectFilter label="Source" icon={Server} options={sourceOpts} value={sources} onChange={setSources} />
        <MultiSelectFilter label="Publisher" icon={BadgeCheck} options={pubOpts} value={publishers} onChange={setPublishers} />
        <MultiSelectFilter label="Status" icon={Check} options={stateOpts} value={states} onChange={setStates} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={clear}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums">
            {rows.length} of {available.length}
          </span>
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No skills match</EmptyTitle>
            <EmptyDescription>Try another search, or clear the filters.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" size="sm" onClick={clear}>
              <FilterX /> Clear filters
            </Button>
          </EmptyContent>
        </Empty>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Marketplace skills" rows={rows} columns={columns} rowId={(s) => s.name} rowLabel={(s) => s.name} sort={sort} onSortChange={setSort} onRowClick={(s) => go("market-skill", { skill: s.name })} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(rows, columns, sort).map((s) => (
            <SkillCard key={s.name} s={s} registry={registries.find((r) => r.name === s.registry)} onInstall={() => setInstalling(s)} />
          ))}
        </CardGrid>
      )}

      <InstallReviewDialog
        open={installing !== null}
        onOpenChange={(o) => !o && setInstalling(null)}
        variant={installing?.verified ? "clean" : "flagged"}
        skillName={installing?.name}
      />
    </div>
  );
}

function SkillCard({ s, registry, onInstall }: { s: RegistrySkill; registry?: SkillRegistry; onInstall: () => void }) {
  const { href, go } = useNav();
  const inst = s.installed;
  const canUpdate = inst && !inst.pinned && inst.version !== s.version;

  return (
    <Card size="sm" className="relative transition-shadow hover:ring-foreground/25 has-[a[data-card-link]:focus-visible]:ring-2 has-[a[data-card-link]:focus-visible]:ring-ring">
      {/* The whole card opens the skill; the footer sits above this link. */}
      <a
        data-card-link
        href={href("market-skill", { skill: s.name })}
        onClick={(e) => {
          e.preventDefault();
          go("market-skill", { skill: s.name });
        }}
        aria-label={s.name}
        className="absolute inset-0 rounded-xl outline-none"
      />
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <Monogram text={initials(s.name)} />
          <span className="min-w-0 truncate font-mono group-hover/card:underline">{s.name}</span>
        </CardTitle>
        <CardAction>
          <Badge variant="outline" className="font-mono">
            {s.version}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2.5">
        <p className="line-clamp-2 text-muted-foreground">{s.description}</p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="font-medium">{s.author}</span>
          {s.verified && <VerifiedBadge />}
          <span className="flex items-center gap-1 text-muted-foreground">
            <Scale className="size-3.5" /> {s.licence || "No licence stated"}
          </span>
        </div>
        <LanguageChips languages={s.languages} />
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <Download className="size-3.5" />
            <span className="font-medium text-foreground/80 tabular-nums">{fmtInstalls(s.installs)}</span> installs
          </span>
          <EvalsLine evals={s.evals} />
        </div>
        {registry && !registry.official && (
          <div>
            <SourceChip name={registry.name} kind={registry.type} url={registry.url} />
          </div>
        )}
      </CardContent>
      <CardFooter className="relative z-10 flex-wrap justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {!inst && (
            <Button size="sm" variant="outline" onClick={onInstall}>
              <Download /> Install
            </Button>
          )}
          {inst && inst.pinned && (
            <Badge variant="secondary" className="gap-1">
              <Pin /> Pinned {inst.version}
            </Badge>
          )}
          {inst && !inst.pinned && (
            <Badge className={cn("gap-1", installedClass)}>
              <Check /> Installed {inst.version}
            </Badge>
          )}
          {canUpdate && (
            <Button size="sm" onClick={() => go("skill-update", { skill: s.name })}>
              <CircleArrowUp /> Update to {s.version}
            </Button>
          )}
        </div>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Clock className="size-3.5" /> {s.updated}
        </span>
      </CardFooter>
    </Card>
  );
}
