// The skill library: built-in skills plus this workspace's own, each on or off.
// Built from the mockup's screens/skills.tsx; the marketplace tab is an honest empty state.
import type { SkillItem, SkillsResponse } from "@shared/engine";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  BookOpen,
  Download,
  Ellipsis,
  Eye,
  FileText,
  FilterX,
  GitFork,
  Languages,
  Layers,
  Library,
  Package,
  Pencil,
  Plus,
  Power,
  PowerOff,
  RotateCcw,
  Search,
  Store,
  Trash2,
  Upload,
  User,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ago, useWsQuery } from "@/lib/client";
import { Switch } from "@/components/ui/switch";
import { FormatIcon, ImportSkillDialog } from "./import-dialog";
import { DEFAULTS, languageName, ORIGINS, plural, triggerText, useWs } from "./lib";
import { Marketplace } from "./market";
import { useEnable, useExport } from "./hooks";
import { DeleteSkillDialog, Facets, PublishDialog, SourceBadge } from "./parts";
import { type SkillsFilter, skillsRoute, type SkillsTab } from "./routes";
import { Need } from "@/lib/can-gate";

const filters: { id: SkillsFilter; label: string; icon: typeof Package; match: (s: SkillItem) => boolean }[] = [
  { id: "all", label: "All", icon: Layers, match: () => true },
  { id: "builtin", label: "Built-in", icon: Package, match: (s) => s.source === "builtin" || s.forks_builtin },
  { id: "yours", label: "Yours", icon: User, match: (s) => s.source === "tenant" },
  { id: "language", label: "Language packs", icon: Languages, match: (s) => s.kind === "language" },
  { id: "off", label: "Off", icon: PowerOff, match: (s) => !s.enabled },
];

export default function SkillsPage() {
  const ws = useWs();
  const navigate = useNavigate({ from: skillsRoute.fullPath });
  const { tab = "library", filter = "all" } = skillsRoute.useSearch();
  const [importOpen, setImportOpen] = useState(false);
  const setTab = (t: SkillsTab) => void navigate({ search: (s) => ({ ...s, tab: t === "library" ? undefined : t }), replace: true });

  return (
    <>
      <PageHeader
        title="Skills"
        description="Checklists review agents follow. A review attaches the skills whose languages or paths match the change; agents read the full text only when they need it."
        actions={
          <>
            <Need ws={ws} perm="skills.manage">
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Upload /> Import
              </Button>
            </Need>
            <Button asChild>
              <Link to="/w/$ws/skills/new" params={{ ws }}>
                <Plus /> New skill
              </Link>
            </Button>
          </>
        }
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as SkillsTab)} className="gap-4">
        <TabsList>
          <TabsTrigger value="library" className="px-2.5">
            <Library /> Library
          </TabsTrigger>
          <TabsTrigger value="market" className="px-2.5">
            <Store /> Marketplace
          </TabsTrigger>
        </TabsList>
        <TabsContent value="library">
          <LibraryTab ws={ws} filter={filter} onImport={() => setImportOpen(true)} />
        </TabsContent>
        <TabsContent value="market">
          <Marketplace ws={ws} onImport={() => setImportOpen(true)} />
        </TabsContent>
      </Tabs>
      <ImportSkillDialog ws={ws} open={importOpen} onOpenChange={setImportOpen} />
    </>
  );
}

function LibraryTab({ ws, filter, onImport }: { ws: string; filter: SkillsFilter; onImport: () => void }) {
  const q = useWsQuery<SkillsResponse>(ws, "/skills", { key: ["skills"] });
  const navigate = useNavigate({ from: skillsRoute.fullPath });
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<SkillItem | null>(null);
  const [publishing, setPublishing] = useState<string | null>(null);
  const exp = useExport(ws);

  const setFilter = (f: SkillsFilter) => void navigate({ search: (s) => ({ ...s, filter: f === "all" ? undefined : f }), replace: true });
  const skills = q.data?.skills ?? [];
  const active = filters.find((f) => f.id === filter) ?? filters[0];
  const needle = query.trim().toLowerCase();
  const rows = skills.filter(
    (s) =>
      active.match(s) &&
      (!needle ||
        s.name.includes(needle) ||
        s.description.toLowerCase().includes(needle) ||
        s.agents.some((a) => a.includes(needle)) ||
        s.languages.some((l) => l.includes(needle) || languageName(l).toLowerCase().includes(needle)) ||
        s.paths.some((p) => p.toLowerCase().includes(needle))),
  );
  const yours = skills.filter((s) => s.source === "tenant").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
        <div className="no-scrollbar -mx-4 min-w-0 overflow-x-auto px-4 md:mx-0 md:px-0">
          <ToggleGroup type="single" variant="outline" size="sm" value={filter} onValueChange={(v) => v && setFilter(v as SkillsFilter)} aria-label="Show" className="w-max">
            {filters.map((f) => (
              <ToggleGroupItem key={f.id} value={f.id} className="px-2.5">
                <f.icon /> {f.label}
                {q.data && <span className="text-xs text-muted-foreground tabular-nums">{skills.filter(f.match).length}</span>}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <InputGroup className="shrink-0 sm:max-w-sm xl:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search skills" type="search" />
        </InputGroup>
      </div>

      {q.error && (
        <Alert variant="destructive">
          <AlertTitle>Couldn't load skills</AlertTitle>
          <AlertDescription>{q.error.message}</AlertDescription>
        </Alert>
      )}
      {q.isLoading && <RowsSkeleton />}

      {q.data && filter === "yours" && yours === 0 && !needle ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BookOpen />
            </EmptyMedia>
            <EmptyTitle>No skills of your own yet</EmptyTitle>
            <EmptyDescription>Write one for your codebase's rules, import a rules file you already use, or customise a built-in.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row flex-wrap justify-center">
            <Button asChild>
              <Link to="/w/$ws/skills/new" params={{ ws }}>
                <Plus /> New skill
              </Link>
            </Button>
            <Button variant="outline" onClick={onImport}>
              <Upload /> Import
            </Button>
          </EmptyContent>
        </Empty>
      ) : q.data && rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No skills match</EmptyTitle>
            <EmptyDescription>{filter === "off" && !needle ? "Every skill is on." : "Clear the search or pick another filter."}</EmptyDescription>
          </EmptyHeader>
          {(needle || filter !== "all") && (
            <EmptyContent>
              <Button
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setFilter("all");
                }}
              >
                <FilterX /> Show all skills
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        q.data && (
          <>
            <p className="text-xs text-muted-foreground" role="status">
              {rows.length === skills.length ? plural(skills.length, "skill") : `${rows.length} of ${plural(skills.length, "skill")}`}
            </p>
            <ul className="space-y-2">
              {rows.map((s) => (
                <SkillRow key={s.name} ws={ws} s={s} onDelete={() => setDeleting(s)} onExport={() => void exp.run(s.name)} onPublish={() => setPublishing(s.name)} exporting={exp.busy === s.name} />
              ))}
            </ul>
          </>
        )
      )}

      <DeleteSkillDialog ws={ws} skill={deleting} open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)} />
      <PublishDialog name={publishing ?? ""} open={publishing !== null} onOpenChange={(o) => !o && setPublishing(null)} onExport={() => publishing && void exp.run(publishing)} />
    </div>
  );
}

function SkillRow({ ws, s, onDelete, onExport, onPublish, exporting }: { ws: string; s: SkillItem; onDelete: () => void; onExport: () => void; onPublish: () => void; exporting: boolean }) {
  const navigate = useNavigate();
  const en = useEnable(ws, s);
  const on = en.on;
  const builtin = s.source === "builtin";
  const open = (customize?: boolean) => void navigate({ to: "/w/$ws/skills/$name", params: { ws, name: s.name }, search: { customize: customize || undefined } });

  return (
    <li className="flex items-start gap-3 rounded-xl border bg-card p-4">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/w/$ws/skills/$name" params={{ ws, name: s.name }} className="min-w-0 font-mono text-sm font-medium break-all hover:underline">
            {s.name}
          </Link>
          <SourceBadge skill={s} />
          {s.kind === "language" && (
            <Badge variant="outline" className="gap-1">
              <Languages /> Language pack
            </Badge>
          )}
          {!on && (
            <Badge variant="outline" className="gap-1 text-muted-foreground">
              <PowerOff /> Off
            </Badge>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{s.description}</p>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Zap className="size-3.5 shrink-0" />
          <span>
            <span className="font-medium text-foreground/80">{DEFAULTS.find((d) => d.id === s.default)?.label}</span> · {triggerText(s)}
          </span>
        </p>
        <Facets skill={s} max={3} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {s.files.length > 0 && (
            <span className="flex items-center gap-1">
              <FileText className="size-3.5" /> {plural(s.files.length + 1, "file")}
            </span>
          )}
          {s.origin && s.origin !== "editor" && (
            <span className="flex items-center gap-1">
              <FormatIcon format={s.origin} className="size-3.5" /> From {ORIGINS[s.origin].label}
            </span>
          )}
          {s.updated && <span>Saved {ago(s.updated)}</span>}
          <span>v{s.version}</span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Switch checked={on} disabled={en.pending} onCheckedChange={en.set} aria-label={`Use ${s.name} in reviews`} className="mx-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${s.name}`}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => open()}>{builtin ? <Eye /> : <Pencil />} {builtin ? "Open" : "Edit"}</DropdownMenuItem>
            {builtin && (
              <DropdownMenuItem onSelect={() => open(true)}>
                <GitFork /> Customize
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={onExport} disabled={exporting}>
              <Download /> Export as .md
            </DropdownMenuItem>
            {!builtin && (
              <DropdownMenuItem onSelect={onPublish}>
                <Store /> Publish
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => en.set(!on)}>
              {on ? <PowerOff /> : <Power />} {on ? "Turn off" : "Turn on"}
            </DropdownMenuItem>
            {!builtin && (
              <DropdownMenuItem variant={s.forks_builtin ? "default" : "destructive"} onSelect={onDelete}>
                {s.forks_builtin ? <RotateCcw /> : <Trash2 />} {s.forks_builtin ? "Reset to built-in" : "Delete"}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function RowsSkeleton() {
  return (
    <ul className="space-y-2" aria-busy="true" aria-label="Loading skills">
      {[0, 1, 2, 3].map((i) => (
        <li key={i} className="space-y-2 rounded-xl border p-4">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-full max-w-xl" />
          <Skeleton className="h-3 w-64 max-w-full" />
          <div className="flex gap-1">
            <Skeleton className="h-5 w-20" />
            <Skeleton className="h-5 w-24" />
          </div>
        </li>
      ))}
    </ul>
  );
}
