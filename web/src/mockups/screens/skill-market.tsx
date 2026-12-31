// Marketplace tab of the Skills page: Browse (skills from every allowed source) and Sources (skill-sources.tsx).
import { cn } from "cn";
import {
  BookText,
  Braces,
  Check,
  CircleArrowUp,
  CircleDashed,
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
  Plus,
  Scale,
  Search,
  Server,
  Shield,
  ShieldQuestionMark,
  Store,
  Tags,
  TestTubeDiagonal,
  UserRound,
  WifiOff,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { SortSelect } from "@/components/data/collection";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { registryLanguageLabels, type RegistrySkill, registrySkills, skillCategories, type SkillCategory, skillRegistries, type SkillRegistry, type SourcesPolicy, sourcesPolicy, tagsOf } from "../data";
import { Monogram, PersonAvatar } from "../kit";
import { Hint, IconTip, LoadFailed, StateBar, useMockParam } from "../lib/states";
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

/** Who published a skill, as its source says. corev can't check that, so it always says so. */
export function Publisher({ name, className }: { name?: string; className?: string }) {
  if (!name) return null;
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <PersonAvatar initials={initials(name)} className="size-5 text-[9px]" />
      <span className="min-w-0 truncate">{name}</span>
      <IconTip label="Unverified. The source names this publisher; corev can't check it." className="relative z-10 -ml-1 text-amber-600 dark:text-amber-400">
        <ShieldQuestionMark className="size-3.5" />
      </IconTip>
    </span>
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

export function LanguageMarks({ languages }: { languages: string[] }) {
  return (
    <span className="inline-flex flex-wrap items-center">
      {languages.map((l) => (
        <IconTip key={l} label={l === "any" ? "Any language" : langLabel(l)} className="relative z-10 text-muted-foreground">
          <LanguageIcon lang={l} className="size-4" />
        </IconTip>
      ))}
    </span>
  );
}

// ───────────────────────── Marketplace ─────────────────────────

export function Marketplace({ initialView = "browse", initialAdd }: { initialView?: View; initialAdd?: AddKind }) {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const [view, setView] = useState<View>(initialView);
  // Personal has no approver: every source counts as approved there.
  const [registries, setRegistries] = useState<SkillRegistry[]>(() => (enterprise ? skillRegistries : skillRegistries.map((r) => ({ ...r, approved: true }))));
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
        <Browse registries={registries} policy={policy} onSources={() => setView("registries")} />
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

const browseStates = [
  { value: "normal", label: "Normal" },
  { value: "untagged", label: "No categories" },
  { value: "loading", label: "Loading" },
  { value: "empty", label: "Empty" },
  { value: "offline", label: "Source offline" },
  { value: "error", label: "Error" },
  { value: "viewonly", label: "No permission" },
] as const;

/** Filter value for "the source doesn't say". */
const UNSET = "unset";
const orUnset = (v: string | undefined | null) => v || UNSET;
const unsetOption = (count: number, label = "Not set"): FilterOption[] => (count ? [{ value: UNSET, label, icon: <CircleDashed />, count }] : []);

// No checkboxes or bulk actions: each install goes through its own install review.
function Browse({ registries, policy, onSources }: { registries: SkillRegistry[]; policy: SourcesPolicy; onSources: () => void }) {
  const { go } = useNav();
  const state = useMockParam(browseStates);
  const [query, setQuery] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [publishers, setPublishers] = useState<string[]>([]);
  const [licences, setLicences] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [view, setView] = useViewMode("skill-market", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "updated", dir: "asc" });
  const [installing, setInstalling] = useState<RegistrySkill | null>(null);

  const canInstall = state !== "viewonly";
  const offline = state === "offline" ? "skills.acme.internal" : null;
  const available = registrySkills
    .filter((s) => {
      const reg = registries.find((r) => r.name === s.registry);
      return state !== "empty" && s.registry !== offline && reg && sourceAllowed(reg, policy);
    })
    .map((s) => (state === "untagged" ? { ...s, untagged: true } : s));

  const q = query.trim().toLowerCase();
  const rows = available.filter((s) => {
    const t = tagsOf(s);
    const langs = t.languages.length ? t.languages : [UNSET];
    return (
      (!categories.length || categories.includes(orUnset(t.category))) &&
      (!languages.length || langs.some((l) => l === "any" || languages.includes(l))) &&
      (!publishers.length || publishers.includes(orUnset(t.publisher))) &&
      (!licences.length || licences.includes(orUnset(s.licence))) &&
      (!states.length || states.includes(installState(s))) &&
      (!sources.length || sources.includes(s.registry)) &&
      (!q || s.name.includes(q) || s.description.toLowerCase().includes(q) || (t.publisher ?? "").toLowerCase().includes(q))
    );
  });

  const filtered = !!(q || categories.length || languages.length || publishers.length || licences.length || states.length || sources.length);
  const clear = () => {
    setQuery("");
    for (const set of [setCategories, setLanguages, setPublishers, setLicences, setStates, setSources]) set([]);
  };

  const categoryN = countBy(available, (s) => orUnset(tagsOf(s).category));
  const categoryOpts: FilterOption[] = [
    ...skillCategories.filter((c) => categoryN.has(c)).map((c) => ({ value: c, label: c, icon: <CategoryIcon category={c} />, count: categoryN.get(c) })),
    ...unsetOption(categoryN.get(UNSET) ?? 0),
  ];
  const langN = countBy(available, (s) => (tagsOf(s).languages.length ? tagsOf(s).languages.filter((l) => l !== "any") : UNSET));
  const langOpts: FilterOption[] = [
    ...[...langN]
      .filter(([l]) => l !== UNSET)
      .sort(([a], [b]) => langLabel(a).localeCompare(langLabel(b)))
      .map(([l, n]) => ({ value: l, label: langLabel(l), icon: <LanguageIcon lang={l} />, count: n })),
    ...unsetOption(langN.get(UNSET) ?? 0),
  ];
  const pubN = countBy(available, (s) => orUnset(tagsOf(s).publisher));
  const pubOpts: FilterOption[] = [
    ...[...pubN]
      .filter(([p]) => p !== UNSET)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([p, n]) => ({ value: p, label: p, avatar: { initials: initials(p) }, count: n })),
    ...unsetOption(pubN.get(UNSET) ?? 0),
  ];
  const licenceN = countBy(available, (s) => orUnset(s.licence));
  const licenceOpts: FilterOption[] = [
    ...[...licenceN]
      .filter(([l]) => l !== UNSET)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([l, n]) => ({ value: l, label: l, icon: <Scale />, count: n })),
    ...unsetOption(licenceN.get(UNSET) ?? 0, "None stated"),
  ];
  const sourceN = countBy(available, (s) => s.registry);
  const sourceOpts: FilterOption[] = registries.filter((r) => sourceN.has(r.name)).map((r) => ({ value: r.name, label: r.name, icon: <SourceMark source={r} />, count: sourceN.get(r.name) }));
  const stateN = countBy(available, installState);
  const stateOpts: FilterOption[] = (Object.keys(installMeta) as InstallState[]).map((k) => {
    const M = installMeta[k].icon;
    return { value: k, label: installMeta[k].label, icon: <M />, count: stateN.get(k) ?? 0 };
  });
  // A filter where every skill would be "Not set" helps nobody, so it isn't shown.
  const hasCategories = categoryOpts.some((o) => o.value !== UNSET);
  const hasLanguages = langOpts.some((o) => o.value !== UNSET);
  const hasPublishers = pubOpts.some((o) => o.value !== UNSET);

  const action = (s: RegistrySkill, size: "xs" | "sm") => {
    const st = installState(s);
    if (st === "installed")
      return (
        <IconTip label={`${s.installed!.pinned ? "Pinned to" : "Installed"} v${s.installed!.version}`}>
          <Badge className={installedClass}>{s.installed!.pinned ? <Pin /> : <Check />} Installed</Badge>
        </IconTip>
      );
    if (!canInstall)
      return (
        <IconTip label="Installing needs skills.manage" name={`${s.name}: installing needs skills.manage`}>
          <Lock className="size-4 text-muted-foreground" />
        </IconTip>
      );
    if (st === "update")
      return (
        <Button size={size} onClick={() => go("skill-update", { skill: s.name })} aria-label={`Update ${s.name}`}>
          <CircleArrowUp /> Update
        </Button>
      );
    return (
      <Button size={size} variant="outline" onClick={() => setInstalling(s)} aria-label={`Install ${s.name}`}>
        <Download /> Install
      </Button>
    );
  };

  const dash = <span className="text-muted-foreground">–</span>;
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
    ...(hasPublishers ? [{ id: "publisher", header: "Publisher", hideBelow: "@3xl", sortValue: (s) => tagsOf(s).publisher, cell: (s) => (tagsOf(s).publisher ? <Publisher name={tagsOf(s).publisher} /> : dash) } satisfies Column<RegistrySkill>] : []),
    ...(hasCategories
      ? [
          {
            id: "category",
            header: "Category",
            hideBelow: "@4xl",
            sortValue: (s) => tagsOf(s).category,
            cell: (s) => {
              const c = tagsOf(s).category;
              return c ? (
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <CategoryIcon category={c} className="size-3.5" /> {c}
                </span>
              ) : (
                dash
              );
            },
          } satisfies Column<RegistrySkill>,
        ]
      : []),
    ...(hasLanguages
      ? [{ id: "languages", header: "Languages", hideBelow: "@5xl", sortValue: (s) => (tagsOf(s).languages[0] ? langLabel(tagsOf(s).languages[0]!) : null), cell: (s) => (tagsOf(s).languages.length ? <LanguageMarks languages={tagsOf(s).languages} /> : dash) } satisfies Column<RegistrySkill>]
      : []),
    { id: "licence", header: "Licence", hideBelow: "@6xl", sortValue: (s) => s.licence || null, className: "text-muted-foreground", cell: (s) => s.licence || dash },
    {
      id: "source",
      header: "Source",
      hideBelow: "@6xl",
      sortValue: (s) => s.registry,
      cell: (s) => {
        const r = registries.find((x) => x.name === s.registry);
        return r ? <SourceChip name={r.name} kind={r.type} url={r.url} className="max-w-44" /> : s.registry;
      },
    },
    { id: "updated", header: "Updated", hideBelow: "@2xl", sortValue: (s) => ageDays(s.updated), className: "text-muted-foreground", cell: (s) => s.updated },
    {
      id: "status",
      header: "Status",
      align: "right",
      sortValue: (s) => ["update", "installed", "not"].indexOf(installState(s)),
      cell: (s) => (
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {action(s, "xs")}
        </div>
      ),
    },
  ];

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <InputGroup className="h-8 w-full sm:w-64">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput placeholder="Search skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search skills" />
      </InputGroup>
      {hasCategories && <MultiSelectFilter label="Category" icon={Tags} options={categoryOpts} value={categories} onChange={setCategories} />}
      {hasLanguages && <MultiSelectFilter label="Language" icon={Languages} options={langOpts} value={languages} onChange={setLanguages} />}
      {hasPublishers && <MultiSelectFilter label="Publisher" icon={UserRound} options={pubOpts} value={publishers} onChange={setPublishers} />}
      <MultiSelectFilter label="Licence" icon={Scale} options={licenceOpts} value={licences} onChange={setLicences} />
      <MultiSelectFilter label="Source" icon={Server} options={sourceOpts} value={sources} onChange={setSources} />
      <MultiSelectFilter label="Installed" icon={Check} options={stateOpts} value={states} onChange={setStates} />
      {!hasCategories && (
        <Hint about="missing filters">None of your sources give a category or language yet, so those two filters are hidden.</Hint>
      )}
      {filtered && (
        <Button size="sm" variant="ghost" className="h-8" onClick={clear}>
          Reset
        </Button>
      )}
      <div className="flex items-center gap-2 sm:ml-auto">
        <span className="text-xs text-muted-foreground tabular-nums" role="status">
          {rows.length} of {available.length}
        </span>
        {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
        <ViewToggle value={view} onChange={setView} />
      </div>
    </div>
  );

  const list =
    rows.length === 0 ? (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Search />
          </EmptyMedia>
          <EmptyTitle>No skills match</EmptyTitle>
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
          <SkillCard key={s.name} s={s} registry={registries.find((r) => r.name === s.registry)} action={action(s, "sm")} />
        ))}
      </CardGrid>
    );

  return (
    <div className="space-y-5">
      <StateBar options={browseStates} />
      {state === "loading" ? (
        <>
          <div className="flex flex-wrap gap-2" role="status" aria-label="Loading skills">
            <Skeleton className="h-8 w-full sm:w-64" />
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-8 w-24" />
            ))}
          </div>
          <CardGrid>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-40 rounded-xl" />
            ))}
          </CardGrid>
        </>
      ) : state === "error" ? (
        <LoadFailed title="Couldn't load skills">corev didn't answer. Installed skills keep working.</LoadFailed>
      ) : state === "empty" ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Store />
            </EmptyMedia>
            <EmptyTitle>Nothing to browse yet</EmptyTitle>
            <EmptyDescription>Add a git repo or a private server, and its skills show here.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" onClick={onSources}>
              <Plus /> Add a source
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          {offline && (
            <Alert>
              <WifiOff className="text-amber-600 dark:text-amber-400" />
              <AlertTitle className="font-mono">{offline}</AlertTitle>
              <AlertDescription>Couldn't be reached 20 min ago. Its skills aren't listed.</AlertDescription>
            </Alert>
          )}
          {toolbar}
          {list}
        </>
      )}

      <InstallReviewDialog open={installing !== null} onOpenChange={(o) => !o && setInstalling(null)} variant={installing?.verified ? "clean" : "flagged"} skillName={installing?.name} />
    </div>
  );
}

function SkillCard({ s, registry, action }: { s: RegistrySkill; registry?: SkillRegistry; action: ReactNode }) {
  const { href } = useNav();
  const t = tagsOf(s);
  return (
    <Card className="relative transition-shadow hover:ring-foreground/25 has-[a[data-card-link]:focus-visible]:ring-2 has-[a[data-card-link]:focus-visible]:ring-ring">
      {/* The whole card opens the skill; tooltips and the footer sit above this link. */}
      <a data-card-link href={href("market-skill", { skill: s.name })} aria-label={s.name} className="absolute inset-0 rounded-xl outline-none" />
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2.5">
          <Monogram text={initials(s.name)} />
          <span className="min-w-0 truncate font-mono group-hover/card:underline">{s.name}</span>
        </CardTitle>
        <CardAction>
          <span className="font-mono text-xs text-muted-foreground">v{s.version}</span>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        <p className="line-clamp-2 text-muted-foreground">{s.description}</p>
        <div className="mt-auto flex min-h-6 items-center justify-between gap-3 text-xs">
          <Publisher name={t.publisher} />
          <span className="ml-auto inline-flex shrink-0 items-center text-muted-foreground">
            {t.category && (
              <IconTip label={t.category} className="relative z-10">
                <CategoryIcon category={t.category} className="size-4" />
              </IconTip>
            )}
            <LanguageMarks languages={t.languages.slice(0, 3)} />
          </span>
        </div>
      </CardContent>
      <CardFooter className="justify-between gap-2">
        <span className="inline-flex min-w-0 items-center text-xs text-muted-foreground">
          {registry && (
            <IconTip label={`From ${registry.name}`} className="relative z-10">
              <SourceMark source={registry} tone="mono" className="size-4" />
            </IconTip>
          )}
          <IconTip label={s.licence ? `Licence: ${s.licence}` : "No licence stated"} className={cn("relative z-10", !s.licence && "text-amber-600 dark:text-amber-400")}>
            <Scale className="size-4" />
          </IconTip>
          <span className="ml-1.5 truncate">{s.updated}</span>
        </span>
        <span className="relative z-10">{action}</span>
      </CardFooter>
    </Card>
  );
}
