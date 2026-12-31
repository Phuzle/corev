// Marketplace → Browse: the skills every allowed source offered at its last fetch, from what corev stored then:
// nothing is fetched to list them. Built from the mockup's skill-market.tsx. A skill opens its own page;
// installing opens the install review.
import { spelledOut } from "@shared/hidden-text";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import {
  Check,
  CircleArrowUp,
  CircleDashed,
  Download,
  FilterX,
  Languages,
  Lock,
  type LucideIcon,
  Plus,
  RotateCw,
  Scale,
  Search,
  Server,
  ShieldAlert,
  Store,
  Tags,
  TriangleAlert,
  UserCheck,
  UserRound,
  WifiOff,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows, useClearUrl, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Monogram } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/lib/client";
import { languageName } from "../lib";
import type { MarketSkill, useMarket } from "../market/data";
import { CategoryIcon, InstallBadge, LanguageMarks, Publisher } from "../market/marks";
import { Hint, IconTip } from "@/components/tips";
import { LangIcon } from "../parts";
import { skillsRoute } from "../routes";
import { initials, SourceChip, SourceMark } from "./marks";
import { PlainText } from "./plain-text";
import { InstallReviewDialog, type ReviewRequest } from "./review";
import type { SourceRow } from "./sources-view";

/** A listed skill always has its offer. */
type Row = MarketSkill & { offer: NonNullable<MarketSkill["offer"]> };

type InstallState = "installed" | "update" | "not" | "approval" | "revoked";
const installMeta: Record<InstallState, { label: string; icon: LucideIcon }> = {
  installed: { label: "Installed", icon: Check },
  update: { label: "Update available", icon: CircleArrowUp },
  not: { label: "Not installed", icon: CircleDashed },
  approval: { label: "Needs approval", icon: UserCheck },
  revoked: { label: "Revoked", icon: ShieldAlert },
};
/** Installed, update or not; and what else is true of it. */
const installStates = (r: Row): InstallState[] => [!r.install ? "not" : r.update ? "update" : "installed", ...(r.state === "approval" || r.state === "revoked" ? [r.state] : [])];

/** Filter value for "the source doesn't say". */
const UNSET = "!unset";
/** Text a source wrote as a filter value: the address joins values with commas, and "!" is ours. */
const asValue = (text: string | null) => (text ? text.replace(/[%,!]/g, (c) => `%${c.charCodeAt(0).toString(16)}`) : UNSET);
const unsetOption = (count: number, label = "Not set"): FilterOption[] => (count ? [{ value: UNSET, label, icon: <CircleDashed />, count }] : []);

/** Options for one text a source gives, by name, with "Not set" last. */
function textOptions(rows: Row[], get: (r: Row) => string | null, mark: (text: string) => Pick<FilterOption, "icon" | "avatar">, unset?: string): FilterOption[] {
  const n = countBy(rows, (r) => get(r) ?? "");
  const none = n.get("") ?? 0;
  n.delete("");
  return [...[...n].sort(([a], [b]) => a.localeCompare(b)).map(([t, count]) => ({ value: asValue(t), label: spelledOut(t), count, ...mark(t) })), ...unsetOption(none, unset)];
}

const FILTER_KEYS = ["source", "category", "lang", "publisher", "licence", "installed", "q"];
/** Rows drawn at first and added by "Show more": a workspace can list thousands. */
const PAGE = 60;

/** Its last good check. A source that failed says so above the list instead. */
const checkedAt = (s: SourceRow) => (s.status.state === "ok" ? s.status.at : null);

// No checkboxes or bulk actions: each install goes through its own install review.
export function Browse({ ws, market, canManage, onSources }: { ws: string; market: ReturnType<typeof useMarket>; canManage: boolean; onSources: () => void }) {
  const navigate = useNavigate();
  const { q: query = "" } = skillsRoute.useSearch();
  const setQuery = (v: string) => void navigate({ to: ".", search: (s: Record<string, unknown>) => ({ ...s, q: v || undefined }), replace: true } as never);
  const [categories, setCategories] = useUrlList("category");
  const [languages, setLanguages] = useUrlList("lang");
  const [publishers, setPublishers] = useUrlList("publisher");
  const [licences, setLicences] = useUrlList("licence");
  const [states, setStates] = useUrlList("installed");
  const [picked, setPicked] = useUrlList("source");
  const clearUrl = useClearUrl();
  const clear = () => clearUrl(FILTER_KEYS);
  const [view, setView] = useViewMode("skill-market", "cards");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [installing, setInstalling] = useState<ReviewRequest | null>(null);

  const sources = market.rows;
  const available = market.skills as Row[];
  const q = query.trim().toLowerCase();
  const rows = available.filter(
    (r) =>
      (!categories.length || categories.includes(asValue(r.offer.category))) &&
      (!languages.length || (r.offer.languages.length ? r.offer.languages : [UNSET]).some((l) => languages.includes(l))) &&
      (!publishers.length || publishers.includes(asValue(r.offer.publisher))) &&
      (!licences.length || licences.includes(asValue(r.offer.licence))) &&
      (!states.length || installStates(r).some((s) => states.includes(s))) &&
      (!picked.length || picked.includes(r.source.name)) &&
      (!q || [r.ref, r.offer.description, r.offer.publisher, r.offer.author].some((t) => t?.toLowerCase().includes(q))),
  );
  const filtered = !!(q || categories.length || languages.length || publishers.length || licences.length || states.length || picked.length);

  // Back to the first page when the list becomes another one.
  const listKey = JSON.stringify([q, categories, languages, publishers, licences, states, picked, sort]);
  const [more, setMore] = useState({ key: listKey, n: PAGE });
  const limit = more.key === listKey ? more.n : PAGE;

  const categoryOpts = textOptions(available, (r) => r.offer.category, (c) => ({ icon: <CategoryIcon category={c} /> }));
  const pubOpts = textOptions(available, (r) => r.offer.publisher, (p) => ({ avatar: { initials: initials(p) } }));
  const licenceOpts = textOptions(available, (r) => r.offer.licence, () => ({ icon: <Scale /> }), "None stated");
  const langN = countBy(available, (r) => (r.offer.languages.length ? r.offer.languages : UNSET));
  const langOpts: FilterOption[] = [
    ...[...langN]
      .filter(([l]) => l !== UNSET)
      .sort(([a], [b]) => languageName(a).localeCompare(languageName(b)))
      .map(([l, n]) => ({ value: l, label: languageName(l), icon: <LangIcon id={l} />, count: n })),
    ...unsetOption(langN.get(UNSET) ?? 0),
  ];
  const sourceN = countBy(available, (r) => r.source.name);
  const sourceOpts: FilterOption[] = sources.filter((s) => s.allowed && sourceN.has(s.name)).map((s) => ({ value: s.name, label: s.name, icon: <SourceMark source={s} />, count: sourceN.get(s.name) }));
  const stateN = countBy(available, installStates);
  const stateOpts: FilterOption[] = (Object.keys(installMeta) as InstallState[])
    .filter((k) => stateN.has(k) || (k !== "approval" && k !== "revoked"))
    .map((k) => {
      const M = installMeta[k].icon;
      return { value: k, label: installMeta[k].label, icon: <M />, count: stateN.get(k) ?? 0 };
    });
  // A filter where every skill would be "Not set" helps nobody, so it isn't shown.
  const says = (o: FilterOption[]) => o.some((x) => x.value !== UNSET);
  const [hasCategories, hasLanguages, hasPublishers] = [says(categoryOpts), says(langOpts), says(pubOpts)];
  const missing = [...(hasCategories ? [] : ["category"]), ...(hasLanguages ? [] : ["language"])];

  const action = (r: Row, size: "xs" | "sm") => {
    if (r.state === "revoked" || r.state === "approval") return <InstallBadge state={r.state} />;
    if (r.state === "installed" || r.state === "changed") return <InstallBadge state="installed" />;
    if (!canManage)
      return (
        <IconTip label={`${r.state === "update" ? "Updating" : "Installing"} needs skills.manage`} name={`${r.ref}: needs skills.manage`}>
          <Lock className="size-4 text-muted-foreground" />
        </IconTip>
      );
    if (r.state === "update")
      return (
        <Button size={size} asChild>
          <Link to="/w/$ws/skills/$name/update" params={{ ws, name: r.ref }} aria-label={`Update ${r.ref}`}>
            <CircleArrowUp /> Update
          </Link>
        </Button>
      );
    return (
      <Button size={size} variant="outline" onClick={() => setInstalling({ kind: "source", sourceId: r.source.id, source: r.source, names: [r.name] })} aria-label={`Install ${r.ref}`}>
        <Download /> Install
      </Button>
    );
  };

  const dash = <span className="text-muted-foreground">–</span>;
  const columns: Column<Row>[] = [
    {
      id: "name",
      header: "Skill",
      sortValue: (r) => r.ref,
      className: "w-full max-w-0",
      cell: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <Monogram text={initials(r.name)} />
          <div className="min-w-0">
            <div className="truncate font-mono text-sm font-medium">{r.ref}</div>
            <div className="truncate text-xs text-muted-foreground">
              <PlainText text={r.offer.description} />
            </div>
          </div>
        </div>
      ),
    },
    ...(hasPublishers ? [{ id: "publisher", header: "Publisher", hideBelow: "@3xl", sortValue: (r) => r.offer.publisher, cell: (r) => (r.offer.publisher ? <Publisher name={r.offer.publisher} className="max-w-44" /> : dash) } satisfies Column<Row>] : []),
    ...(hasCategories
      ? [
          {
            id: "category",
            header: "Category",
            hideBelow: "@4xl",
            sortValue: (r) => r.offer.category,
            cell: (r) =>
              r.offer.category ? (
                <span className="inline-flex max-w-44 items-center gap-1.5 text-muted-foreground">
                  <CategoryIcon category={r.offer.category} className="size-3.5 shrink-0" /> <span className="truncate">{spelledOut(r.offer.category)}</span>
                </span>
              ) : (
                dash
              ),
          } satisfies Column<Row>,
        ]
      : []),
    ...(hasLanguages
      ? [{ id: "languages", header: "Languages", hideBelow: "@5xl", sortValue: (r) => (r.offer.languages[0] ? languageName(r.offer.languages[0]) : null), cell: (r) => (r.offer.languages.length ? <LanguageMarks languages={r.offer.languages} max={4} /> : dash) } satisfies Column<Row>]
      : []),
    { id: "licence", header: "Licence", hideBelow: "@6xl", sortValue: (r) => r.offer.licence, className: "text-muted-foreground", cell: (r) => (r.offer.licence ? <span className="block max-w-36 truncate">{spelledOut(r.offer.licence)}</span> : dash) },
    { id: "source", header: "Source", hideBelow: "@6xl", sortValue: (r) => r.source.name, cell: (r) => <SourceChip name={r.source.name} kind={r.source.type} url={r.source.url} className="max-w-44" /> },
    { id: "checked", header: "Checked", hideBelow: "@2xl", sortValue: (r) => (checkedAt(r.source) ? -checkedAt(r.source)! : null), className: "text-muted-foreground", cell: (r) => (checkedAt(r.source) ? ago(checkedAt(r.source)!) : dash) },
    {
      id: "status",
      header: "Status",
      align: "right",
      sortValue: (r) => ["revoked", "approval", "update", "installed", "changed", "available"].indexOf(r.state),
      cell: (r) => (
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {action(r, "xs")}
        </div>
      ),
    },
  ];

  if (market.loading)
    return (
      <div className="space-y-5" role="status" aria-label="Loading skills">
        <div className="flex flex-wrap gap-2">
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
      </div>
    );
  if (market.error)
    return (
      <Alert variant="destructive">
        <TriangleAlert />
        <AlertTitle>Couldn't load skills</AlertTitle>
        <AlertDescription>
          <p>{market.error.message}. Installed skills keep working.</p>
          <Button size="sm" variant="outline" className="mt-3 text-foreground" onClick={market.retry}>
            <RotateCw /> Try again
          </Button>
        </AlertDescription>
      </Alert>
    );

  const offline = sources.flatMap((s) => (s.allowed && s.status.state === "error" ? [{ ...s, at: s.status.at }] : []));
  const sorted = sortRows(rows, columns, sort);
  const shown = sorted.slice(0, limit);

  return (
    <div className="space-y-5">
      {offline.map((s) => (
        <Alert key={s.id}>
          <WifiOff className="text-amber-600 dark:text-amber-400" />
          <AlertTitle className="font-mono">{s.name}</AlertTitle>
          <AlertDescription>
            Couldn't be reached {ago(s.at)}. {s.skills ? "Its skills are listed as they were at its last good check." : "Its skills aren't listed."}
          </AlertDescription>
        </Alert>
      ))}
      {available.length === 0 ? (
        <NothingToBrowse market={market} onSources={onSources} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="h-8 w-full sm:w-64">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput placeholder="Search skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search skills" type="search" />
            </InputGroup>
            {hasCategories && <MultiSelectFilter label="Category" icon={Tags} options={categoryOpts} value={categories} onChange={setCategories} />}
            {hasLanguages && <MultiSelectFilter label="Language" icon={Languages} options={langOpts} value={languages} onChange={setLanguages} />}
            {hasPublishers && <MultiSelectFilter label="Publisher" icon={UserRound} options={pubOpts} value={publishers} onChange={setPublishers} />}
            <MultiSelectFilter label="Licence" icon={Scale} options={licenceOpts} value={licences} onChange={setLicences} />
            <MultiSelectFilter label="Source" icon={Server} options={sourceOpts} value={picked} onChange={setPicked} />
            <MultiSelectFilter label="Installed" icon={Check} options={stateOpts} value={states} onChange={setStates} />
            {missing.length > 0 && (
              <Hint about="missing filters">
                None of your sources give a {missing.join(" or ")} yet, so {missing.length > 1 ? "those two filters are" : "that filter is"} hidden.
              </Hint>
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

          {rows.length === 0 ? (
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
              <DataTable
                label="Marketplace skills"
                rows={shown}
                columns={columns}
                rowId={(r) => `${r.source.id}/${r.name}`}
                rowLabel={(r) => r.ref}
                sort={sort}
                onSortChange={setSort}
                onRowClick={(r) => void navigate({ to: "/w/$ws/skills/market/$source/$name", params: { ws, source: r.source.name, name: r.name } })}
              />
            </Card>
          ) : (
            <CardGrid>
              {shown.map((r) => (
                <SkillCard key={`${r.source.id}/${r.name}`} ws={ws} r={r} action={action(r, "sm")} />
              ))}
            </CardGrid>
          )}
          {rows.length > shown.length && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={() => setMore({ key: listKey, n: limit + PAGE })}>
                <Plus /> Show {Math.min(PAGE, rows.length - shown.length)} more
              </Button>
            </div>
          )}
        </>
      )}

      <InstallReviewDialog ws={ws} request={installing} onOpenChange={(o) => !o && setInstalling(null)} />
    </div>
  );
}

/** Why there's nothing: no sources, a policy, an approval that's missing, or sources with nothing to offer. */
function NothingToBrowse({ market, onSources }: { market: ReturnType<typeof useMarket>; onSources: () => void }) {
  const sources = market.rows;
  const [icon, title, text]: [ReactNode, string, string] =
    market.pol.policy === "marketplace"
      ? [<Lock key="i" />, "Your policy allows the marketplace only", "Skills from git repos and private servers are off (skills.sources). Installed ones stay in the library."]
      : !sources.length
        ? [<Store key="i" />, "Nothing to browse yet", "Add a git repo or a private server, and its skills show here."]
        : !sources.some((s) => s.allowed)
          ? [<UserCheck key="i" />, "Waiting for an admin", "Skills show here once an admin approves their source."]
          : sources.some((s) => s.allowed && s.status.state !== "ok")
            ? [<Store key="i" />, "Nothing to browse yet", "Your sources haven't been checked yet, or couldn't be reached. Check them under Sources."]
            : [<Store key="i" />, "Nothing to browse yet", "Your sources don't offer any skills."];
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" variant={sources.length || market.pol.policy === "marketplace" ? "outline" : "default"} onClick={onSources}>
          {sources.length || market.pol.policy === "marketplace" ? <Server /> : <Plus />} {sources.length || market.pol.policy === "marketplace" ? "Go to Sources" : "Add a source"}
        </Button>
      </EmptyContent>
    </Empty>
  );
}

function SkillCard({ ws, r, action }: { ws: string; r: Row; action: ReactNode }) {
  const o = r.offer;
  const at = checkedAt(r.source);
  return (
    <Card className="relative transition-shadow hover:ring-foreground/25 has-[a[data-card-link]:focus-visible]:ring-2 has-[a[data-card-link]:focus-visible]:ring-ring">
      {/* The whole card opens the skill; tooltips and the footer sit above this link. */}
      <Link data-card-link to="/w/$ws/skills/market/$source/$name" params={{ ws, source: r.source.name, name: r.name }} aria-label={r.ref} className="absolute inset-0 rounded-xl outline-none" />
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2.5">
          <Monogram text={initials(r.name)} />
          <span className="min-w-0 truncate font-mono group-hover/card:underline">{r.ref}</span>
        </CardTitle>
        {o.version != null && (
          <CardAction>
            <span className="font-mono text-xs text-muted-foreground">v{o.version}</span>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-4">
        <p className="line-clamp-2 break-words text-muted-foreground">
          <PlainText text={o.description} />
        </p>
        <div className="mt-auto flex min-h-6 items-center justify-between gap-3 text-xs">
          {o.publisher && <Publisher name={o.publisher} />}
          <span className="ml-auto inline-flex shrink-0 items-center text-muted-foreground">
            {o.category && (
              <IconTip label={spelledOut(o.category)} className="relative z-10">
                <CategoryIcon category={o.category} className="size-4" />
              </IconTip>
            )}
            <LanguageMarks languages={o.languages} max={3} />
          </span>
        </div>
      </CardContent>
      <CardFooter className="justify-between gap-2">
        <span className="inline-flex min-w-0 items-center text-xs text-muted-foreground">
          <IconTip label={`From ${r.source.name}`} className="relative z-10">
            <SourceMark source={r.source} tone="mono" className="size-4" />
          </IconTip>
          <IconTip label={o.licence ? `Licence: ${spelledOut(o.licence)}` : "No licence stated"} className={cn("relative z-10", !o.licence && "text-amber-600 dark:text-amber-400")}>
            <Scale className="size-4" />
          </IconTip>
          {o.status === "deprecated" && (
            <IconTip label={`Deprecated by its source${o.reason ? `: ${spelledOut(o.reason)}` : ""}`} className="relative z-10 text-amber-600 dark:text-amber-400">
              <TriangleAlert className="size-4" />
            </IconTip>
          )}
          {at && <span className="ml-1.5 truncate">Checked {ago(at)}</span>}
        </span>
        <span className="relative z-10 shrink-0">{action}</span>
      </CardFooter>
    </Card>
  );
}
