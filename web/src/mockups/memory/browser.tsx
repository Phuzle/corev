// The memory browser: pick a scope, see its size, browse its tabs and entries, change them.
// Screens: memory, memory-empty (starts on acme/mobile, which has no memory yet) and
// memory-viewonly (Enterprise permission states). ?scope=<id>, ?tab=<id>, ?entry=<id> pick what to show.
import { cn } from "cn";
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  CalendarCheck,
  CalendarClock,
  CircleCheck,
  CircleX,
  Eye,
  ExternalLink,
  FileText,
  Filter,
  Folder,
  FolderPlus,
  Gauge,
  Import,
  Inbox,
  Info,
  Languages,
  Lock,
  type LucideIcon,
  Pencil,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Tag,
  Trash2,
  TriangleAlert,
  UserRound,
  Zap,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type Edition, hostMeta, lockedBy, teams } from "../data";
import { Code, HostIcon, Meter, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { type HistoryItem, type MemEntry, memEntries, memHistory, memProposals, type MemScope, type MemTab, memTabs, repoMemoryFiles, type TabIconId } from "./data";
import { DeleteEntryDialog, DeleteTabDialog, ImportDialog, TabDialog, type TabDialogState } from "./dialogs";
import { EntryCard, EntryForm } from "./entry";
import { MemoryUsedChip } from "./index";
import { Inline, LangIcon, ReviewDueBadge, ScopeIcon, StaleBadge, TabIcon } from "./parts";
import { type MemPerms, namesWith, orList, roleParams, useMemoryPerms } from "./perms";
import { type EntryDraft, estimateTokens, fileUrl, fmtTokens, fromIso, layersFor, levelLabel, NEXT_REVIEW, plural, redact, scopeById, scopesFor } from "./lib";

type Status = "ok" | "due" | "paths" | "unused";
const STATUS: { id: Status; label: string; icon: LucideIcon; tone: string }[] = [
  { id: "ok", label: "Up to date", icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400" },
  { id: "due", label: "Review due", icon: CalendarClock, tone: "text-amber-600 dark:text-amber-400" },
  { id: "paths", label: "Paths match no file", icon: TriangleAlert, tone: "text-amber-600 dark:text-amber-400" },
  { id: "unused", label: "Unused for 90 days", icon: TriangleAlert, tone: "text-amber-600 dark:text-amber-400" },
];
const statusOf = (e: MemEntry): Status[] => {
  const out: Status[] = [];
  if (e.reviewDue) out.push("due");
  if (e.stale) out.push(e.stale.reason);
  return out.length ? out : ["ok"];
};
const SOURCE: Record<MemEntry["source"]["kind"], { label: string; icon: LucideIcon }> = {
  person: { label: "Written by a person", icon: UserRound },
  file: { label: "From the repo", icon: FileText },
  proposal: { label: "Approved proposal", icon: Inbox },
};

const fallbackHistory = (e: MemEntry): HistoryItem[] => [
  {
    at: e.created,
    actor: e.source.kind === "person" ? e.author : "corev",
    action: e.source.kind === "file" ? `first read it from \`${e.source.path}\`` : e.source.kind === "proposal" ? "proposed it" : "created it",
  },
];

let seq = 0;
const newId = (prefix: string) => `${prefix}-new-${++seq}`;

export function MemoryBrowser() {
  const { screen, edition, params } = useNav();
  // Remount when the screen, edition, role or link target changes, so a chip clicked on this
  // screen lands on its entry and an edition switch never shows the other edition's scopes.
  return <Browser key={[screen, edition, params.role, params.scope, params.tab, params.entry].join("|")} />;
}

function Browser() {
  const { screen, params, edition, href } = useNav();
  const perms = useMemoryPerms();
  const scopes = scopesFor(edition);
  const me = perms.persona?.name ?? "Maya Chen";

  const linked = params.entry ? memEntries.find((e) => e.id === params.entry && scopes.some((s) => s.id === e.scope)) : undefined;
  const initialScope =
    (params.scope && scopes.find((s) => s.id === params.scope)?.id) ?? linked?.scope ?? (screen === "memory-empty" ? "repo-r4" : "repo-r1");

  const [tabs, setTabs] = useState<MemTab[]>(memTabs);
  const [entries, setEntries] = useState<MemEntry[]>(memEntries);
  const [history, setHistory] = useState<Record<string, HistoryItem[]>>(memHistory);
  const [scopeId, setScopeId] = useState(initialScope);
  const [activeTab, setActiveTab] = useState<Record<string, string>>(linked ? { [linked.scope]: linked.tab } : params.tab ? { [initialScope]: params.tab } : {});
  const [editing, setEditing] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statuses, setStatuses] = useState<string[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [langs, setLangs] = useState<string[]>([]);
  const [tagsF, setTagsF] = useState<string[]>([]);
  const [view, setView] = useViewMode("memory-entries", "cards");
  const [sort, setSort] = useState<SortState | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tabDialog, setTabDialog] = useState<TabDialogState>(null);
  const [deleteTab, setDeleteTab] = useState<MemTab | null>(null);
  const [deleteEntry, setDeleteEntry] = useState<MemEntry | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const scope = scopeById(scopeId)!;
  const scopeTabs = tabs.filter((t) => t.scope === scopeId);
  const scopeEntries = entries.filter((e) => e.scope === scopeId);
  const tabId = activeTab[scopeId] && scopeTabs.some((t) => t.id === activeTab[scopeId]) ? activeTab[scopeId] : scopeTabs[0]?.id;
  const tab = scopeTabs.find((t) => t.id === tabId);
  const used = scopeEntries.reduce((n, e) => n + e.tokens, 0);
  const full = used >= scope.limit;
  const proposals = memProposals.filter((p) => scopeById(p.scope)?.editions.includes(edition));
  const where = (t?: MemTab) => `${scope.name}${t ? ` › ${t.name}` : ""}`;

  useEffect(() => {
    if (!linked) return;
    const t = setTimeout(() => document.getElementById(`mem-${linked.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 150);
    return () => clearTimeout(t);
  }, [linked]);

  const log = (id: string, action: string) => setHistory((h) => ({ ...h, [id]: [{ at: "Just now", actor: me, action }, ...(h[id] ?? fallbackHistory(entries.find((e) => e.id === id)!))] }));
  const auditNote = edition === "enterprise" ? " Logged in the audit log." : "";

  // ── Tabs ──

  const selectTab = (id: string) => {
    setActiveTab((a) => ({ ...a, [scopeId]: id }));
    setEditing((e) => (e === "new" ? null : e));
  };

  const createTab = (name: string, icon: TabIconId) => {
    const t: MemTab = { id: newId("tab"), scope: scopeId, name, icon };
    setTabs((all) => [...all, t]);
    selectTab(t.id);
    return t;
  };

  const submitTab = (name: string, icon: TabIconId) => {
    if (tabDialog?.mode === "rename") {
      const old = tabDialog.tab;
      setTabs((all) => all.map((t) => (t.id === old.id ? { ...t, name, icon } : t)));
      toast.success(old.name === name ? `Updated the ${name} tab` : `Renamed ${old.name} to ${name}`, { description: auditNote.trim() || undefined });
    } else {
      createTab(name, icon);
      toast.success(`Created the ${name} tab`, { description: `In ${scope.name}.${auditNote}` });
    }
    setTabDialog(null);
  };

  const moveTab = (dir: -1 | 1) => {
    if (!tab) return;
    const i = scopeTabs.findIndex((t) => t.id === tab.id);
    const other = scopeTabs[i + dir];
    if (!other) return;
    setTabs((all) => {
      const next = [...all];
      const a = next.findIndex((t) => t.id === tab.id);
      const b = next.findIndex((t) => t.id === other.id);
      [next[a], next[b]] = [next[b], next[a]];
      return next;
    });
  };

  const confirmDeleteTab = (moveTo: string) => {
    const t = deleteTab;
    if (!t) return;
    const count = scopeEntries.filter((e) => e.tab === t.id).length;
    const target = scopeTabs.find((x) => x.id === moveTo);
    setEntries((all) => (target ? all.map((e) => (e.tab === t.id ? { ...e, tab: target.id } : e)) : all.filter((e) => e.tab !== t.id)));
    setTabs((all) => all.filter((x) => x.id !== t.id));
    setDeleteTab(null);
    toast.success(`Deleted the ${t.name} tab`, {
      description: count === 0 ? auditNote.trim() || undefined : target ? `Moved ${plural(count, "entry", "entries")} to ${target.name}.${auditNote}` : `Deleted ${plural(count, "entry", "entries")} with it.${auditNote}`,
    });
  };

  // ── Entries ──

  const startNew = () => {
    if (full) {
      toast.error(`${scope.name} memory is full`, { description: "Delete or shorten entries to make room." });
      return;
    }
    if (scopeTabs.length === 0) createTab("Notes", "notes");
    resetFilters();
    setEditing("new");
  };

  const saveNew = (d: EntryDraft) => {
    const r = redact(d.body);
    const t = scopeTabs.find((x) => x.id === d.tab) ?? tab;
    const e: MemEntry = {
      id: newId("entry"),
      scope: scopeId,
      tab: t?.id ?? d.tab,
      title: d.title.trim(),
      body: r.text,
      paths: d.paths,
      languages: d.languages,
      tags: d.tags,
      author: me,
      created: "10 Dec 2026",
      source: { kind: "person" },
      lastUsed: "never",
      uses: 0,
      tokens: estimateTokens(r.text),
      reviewBy: fromIso(d.reviewBy),
    };
    setEntries((all) => [e, ...all]);
    setHistory((h) => ({ ...h, [e.id]: [{ at: "Just now", actor: me, action: "created it" }] }));
    if (t) setActiveTab((a) => ({ ...a, [scopeId]: t.id }));
    setEditing(null);
    toast.success(`Added to ${where(t)}`, {
      description: `${r.count > 0 ? `Redaction removed ${plural(r.count, "secret")} before saving. ` : ""}Reviews use it from the next run.${auditNote}`,
    });
  };

  const saveEdit = (e: MemEntry, d: EntryDraft) => {
    const r = redact(d.body);
    const pathsChanged = d.paths.join() !== e.paths.join();
    setEntries((all) =>
      all.map((x) =>
        x.id === e.id
          ? {
              ...x,
              title: d.title.trim(),
              body: r.text,
              paths: d.paths,
              languages: d.languages,
              tags: d.tags,
              reviewBy: fromIso(d.reviewBy),
              reviewDue: d.reviewBy && fromIso(d.reviewBy) !== x.reviewBy ? false : x.reviewDue,
              tokens: Math.max(10, x.tokens + Math.round((r.text.length - x.body.length) / 4)),
              stale: x.stale?.reason === "paths" && pathsChanged ? undefined : x.stale,
            }
          : x,
      ),
    );
    log(e.id, pathsChanged ? "edited the note and its paths" : "edited the note");
    setEditing(null);
    toast.success(`Saved ${d.title.trim().replace(/`/g, "")}`, {
      description: `${r.count > 0 ? `Redaction removed ${plural(r.count, "secret")} before saving. ` : ""}Reviews use the new text from the next run.${auditNote}`,
    });
  };

  const moveEntry = (e: MemEntry, to: string) => {
    const from = scopeTabs.find((t) => t.id === e.tab);
    const target = scopeTabs.find((t) => t.id === to);
    setEntries((all) => all.map((x) => (x.id === e.id ? { ...x, tab: to } : x)));
    log(e.id, `moved it from ${from?.name} to ${target?.name}`);
    toast.success(`Moved to ${target?.name}`, { description: `${e.title.replace(/`/g, "")} is now in ${where(target)}.` });
  };

  const markReviewed = (e: MemEntry) => {
    setEntries((all) => all.map((x) => (x.id === e.id ? { ...x, stale: x.stale?.reason === "unused" ? undefined : x.stale, reviewDue: false, reviewBy: NEXT_REVIEW } : x)));
    log(e.id, `marked it reviewed; next review by ${NEXT_REVIEW}`);
    toast.success("Marked reviewed", { description: `Next review by ${NEXT_REVIEW}.${auditNote}` });
  };

  const confirmDeleteEntry = () => {
    const e = deleteEntry;
    if (!e) return;
    setEntries((all) => all.filter((x) => x.id !== e.id));
    setDeleteEntry(null);
    if (editing === e.id) setEditing(null);
    toast.success(`Deleted ${e.title.replace(/`/g, "")}`, { description: `Reviews stop using it from the next run.${auditNote}` });
  };

  // ── Import ──

  const importedPaths = [...new Set(scopeEntries.flatMap((e) => (e.source.kind === "file" ? [e.source.path] : [])))];

  const doImport = (paths: string[]) => {
    const files = (repoMemoryFiles[scopeId] ?? []).filter((f) => paths.includes(f.path));
    const newTabs: MemTab[] = [];
    const newEntries: MemEntry[] = [];
    for (const f of files) {
      const existing = scopeTabs.find((t) => t.name.toLowerCase() === f.tab.toLowerCase()) ?? newTabs.find((t) => t.name === f.tab);
      const t = existing ?? { id: newId("tab"), scope: scopeId, name: f.tab, icon: f.icon };
      if (!existing) newTabs.push(t);
      for (const x of f.entries) {
        newEntries.push({
          id: newId("entry"),
          scope: scopeId,
          tab: t.id,
          title: x.title,
          body: x.body,
          paths: x.paths,
          languages: x.languages,
          tags: [],
          author: "Fatima Zahra",
          created: "10 Dec 2026",
          source: { kind: "file", path: f.path, ref: "main", sha: f.sha },
          lastUsed: "never",
          uses: 0,
          tokens: x.tokens,
        });
      }
    }
    setTabs((all) => [...all, ...newTabs]);
    setEntries((all) => [...all, ...newEntries]);
    if (newTabs[0] && !tabId) setActiveTab((a) => ({ ...a, [scopeId]: newTabs[0].id }));
    setImportOpen(false);
    toast.success(`Imported ${plural(files.length, "file")}: ${plural(newEntries.length, "entry", "entries")}`, { description: `corev reads them from main of ${scope.name} and again whenever main changes.` });
  };

  // ── Filtering ──

  const tabEntries = scopeEntries.filter((e) => e.tab === tabId);
  const q = query.trim().toLowerCase();
  const visible = tabEntries.filter(
    (e) =>
      (!statuses.length || statusOf(e).some((x) => statuses.includes(x))) &&
      (!sources.length || sources.includes(e.source.kind)) &&
      (!langs.length || e.languages.some((l) => langs.includes(l))) &&
      (!tagsF.length || e.tags.some((t) => tagsF.includes(t))) &&
      (!q || [e.title, e.body, ...e.tags, ...e.paths, ...e.languages].some((s) => s.toLowerCase().includes(q))),
  );
  const filtered = !!(q || statuses.length || sources.length || langs.length || tagsF.length);
  function resetFilters() {
    setQuery("");
    setStatuses([]);
    setSources([]);
    setLangs([]);
    setTagsF([]);
  }

  const statusN = countBy(tabEntries, statusOf);
  const statusOpts: FilterOption[] = STATUS.map((x) => ({ value: x.id, label: x.label, icon: <x.icon className={x.tone} />, count: statusN.get(x.id) ?? 0 }));
  const sourceOpts: FilterOption[] = [...countBy(tabEntries, (e) => e.source.kind)].map(([k, n]) => {
    const m = SOURCE[k as MemEntry["source"]["kind"]];
    return { value: k, label: m.label, icon: <m.icon />, count: n };
  });
  const langOpts: FilterOption[] = [...countBy(tabEntries, (e) => e.languages)].sort(([a], [b]) => a.localeCompare(b)).map(([l, n]) => ({ value: l, label: l, icon: <LangIcon name={l} />, count: n }));
  const tagOpts: FilterOption[] = [...countBy(tabEntries, (e) => e.tags)].sort(([a], [b]) => a.localeCompare(b)).map(([t, n]) => ({ value: t, label: t, icon: <Tag />, count: n }));

  // Selection: kept to the shown rows. Entries read from repo files are read-only, so bulk actions skip them.
  const picked = visible.filter((e) => selected.has(e.id));
  const writable = picked.filter((e) => e.source.kind !== "file");
  const due = writable.filter((e) => e.reviewDue || e.stale?.reason === "unused");
  const clearSel = () => setSelected(new Set());
  const toggleSel = (id: string, on: boolean) =>
    setSelected((sel) => {
      const n = new Set(sel);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const reviewAll = () => {
    const ids = new Set(due.map((e) => e.id));
    setEntries((all) => all.map((x) => (ids.has(x.id) ? { ...x, stale: x.stale?.reason === "unused" ? undefined : x.stale, reviewDue: false, reviewBy: NEXT_REVIEW } : x)));
    for (const id of ids) log(id, `marked it reviewed; next review by ${NEXT_REVIEW}`);
    toast.success(`Marked ${plural(ids.size, "entry", "entries")} reviewed`, { description: `Next review by ${NEXT_REVIEW}.${auditNote}` });
    clearSel();
  };
  const deleteAll = () => {
    const ids = new Set(writable.map((e) => e.id));
    setEntries((all) => all.filter((x) => !ids.has(x.id)));
    if (editing && ids.has(editing)) setEditing(null);
    setConfirmDelete(false);
    toast.success(`Deleted ${plural(ids.size, "entry", "entries")}`, { description: `Reviews stop using them from the next run.${auditNote}` });
    clearSel();
  };

  const entryActions = (e: MemEntry) => ({
    onEdit: () => setEditing(e.id),
    onCancel: () => setEditing(null),
    onSave: (d: EntryDraft) => saveEdit(e, d),
    onMove: (to: string) => moveEntry(e, to),
    onReviewed: () => markReviewed(e),
    onDelete: () => setDeleteEntry(e),
  });
  const card = (e: MemEntry, selectable: boolean) => (
    <EntryCard
      key={e.id}
      entry={e}
      scope={scope}
      tabs={scopeTabs}
      perms={perms}
      edition={edition}
      focused={e.id === linked?.id}
      editing={editing === e.id}
      history={history[e.id] ?? fallbackHistory(e)}
      actions={entryActions(e)}
      selected={selectable ? selected.has(e.id) : undefined}
      onSelect={selectable ? (v) => toggleSel(e.id, v) : undefined}
    />
  );

  const columns: Column<MemEntry>[] = [
    {
      id: "entry",
      header: "Entry",
      sortValue: (e) => e.title.replace(/`/g, ""),
      className: "w-full max-w-0",
      cell: (e) => {
        const src = SOURCE[e.source.kind];
        return (
          <div className="min-w-0">
            <div className="truncate font-medium">
              <Inline text={e.title} />
            </div>
            <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
              <src.icon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{src.label}</span>
            </div>
          </div>
        );
      },
    },
    {
      id: "matches",
      header: "Matches",
      hideBelow: "@3xl",
      sortValue: (e) => e.paths.length + e.languages.length,
      cell: (e) =>
        !e.paths.length && !e.languages.length ? (
          <span className="text-muted-foreground">Every change</span>
        ) : (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            {e.languages.slice(0, 3).map((l) => (
              <span key={l} title={l} className="inline-flex">
                <LangIcon name={l} className="size-4" />
                <span className="sr-only">{l}</span>
              </span>
            ))}
            {e.paths.length > 0 && (
              <span className="inline-flex items-center gap-1 text-xs" title={e.paths.join(", ")}>
                <Folder className="size-3.5" aria-hidden /> {plural(e.paths.length, "path")}
              </span>
            )}
          </span>
        ),
    },
    {
      id: "tags",
      header: "Tags",
      hideBelow: "@4xl",
      sortValue: (e) => e.tags[0] ?? null,
      cell: (e) =>
        e.tags.length ? (
          <span className="flex max-w-48 flex-wrap gap-1">
            {e.tags.slice(0, 2).map((t) => (
              <Badge key={t} variant="secondary" className="max-w-full font-normal">
                <span className="truncate">{t}</span>
              </Badge>
            ))}
            {e.tags.length > 2 && <span className="text-xs text-muted-foreground">+{e.tags.length - 2}</span>}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    { id: "uses", header: "Used", align: "right", hideBelow: "@xl", sortValue: (e) => e.uses, className: "text-muted-foreground tabular-nums", cell: (e) => e.uses.toLocaleString() },
    { id: "last", header: "Last used", hideBelow: "@2xl", className: "text-muted-foreground", cell: (e) => e.lastUsed },
    { id: "tokens", header: "Tokens", align: "right", hideBelow: "@4xl", sortValue: (e) => e.tokens, className: "text-muted-foreground tabular-nums", cell: (e) => fmtTokens(e.tokens) },
    {
      id: "status",
      header: "Status",
      sortValue: (e) => (statusOf(e)[0] === "ok" ? 1 : 0),
      cell: (e) =>
        e.stale || e.reviewDue ? (
          <span className="flex flex-wrap gap-1">
            {e.reviewDue && e.reviewBy && <ReviewDueBadge date={e.reviewBy} />}
            {e.stale && <StaleBadge reason={e.stale.reason} />}
          </span>
        ) : (
          <span className="text-muted-foreground">Up to date</span>
        ),
    },
  ];

  const newDraft: EntryDraft = { scope: scopeId, tab: tabId ?? "", title: "", body: "", paths: [], languages: [], tags: [], reviewBy: "" };

  return (
    <>
      <PageHeader
        title="Memory"
        description="Notes every review in a scope starts with, so agents know your codebase without rediscovering it each run."
        actions={
          <>
            <Button variant="outline" asChild>
              <a href={href("memory-proposals", roleParams(perms))}>
                <Inbox /> Proposals
                <Badge variant="secondary" className="tabular-nums">
                  {proposals.length}
                </Badge>
              </a>
            </Button>
            {perms.manage && scope.level === "repo" && (
              <Button variant="outline" onClick={() => setImportOpen(true)}>
                <Import /> Import
              </Button>
            )}
            {perms.manage ? (
              <AddEntryButton full={full} onClick={startNew} />
            ) : (
              <Badge variant="outline" className="h-8 gap-1.5 px-3 text-sm font-normal text-muted-foreground">
                <Eye /> View only
              </Badge>
            )}
          </>
        }
      />

      <PermissionBanner perms={perms} edition={edition} screen={screen} />

      <Card size="sm" className="mb-4">
        <CardContent className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 space-y-1.5 md:flex-1">
            <Label htmlFor="mem-scope" className="text-xs text-muted-foreground">
              Scope
            </Label>
            <ScopePicker
              scopes={scopes}
              value={scopeId}
              onChange={(v) => {
                setScopeId(v);
                setEditing(null);
                resetFilters();
              }}
            />
            <p className="text-xs text-muted-foreground">
              <ScopeReach scope={scope} edition={edition} />
            </p>
          </div>
          <SizeMeter scope={scope} used={used} count={scopeEntries.length} edition={edition} />
        </CardContent>
      </Card>

      {full && (
        <Alert variant="destructive" className="mb-4">
          <CircleX />
          <AlertTitle>{scope.name} memory is full</AlertTitle>
          <AlertDescription>
            You can't add entries or approve proposals for it until you delete or shorten some. Reviews keep running with what's there. Largest:{" "}
            {[...scopeEntries]
              .sort((a, b) => b.tokens - a.tokens)
              .slice(0, 2)
              .map((e) => `${e.title} (${fmtTokens(e.tokens)})`)
              .join(", ")}
            .
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          {scopeTabs.length === 0 ? (
            <EmptyScope
              scope={scope}
              edition={edition}
              perms={perms}
              proposalsHref={href("memory-proposals", roleParams(perms))}
              onNewTab={() => setTabDialog({ mode: "add" })}
              onNewEntry={startNew}
              onImport={() => setImportOpen(true)}
            />
          ) : (
            <Tabs value={tabId} onValueChange={selectTab}>
              <div className="flex items-end gap-1 border-b">
                <div className="-mb-px min-w-0 flex-1 overflow-x-auto pb-1.5">
                  <TabsList variant="line">
                    {scopeTabs.map((t) => {
                      const n = scopeEntries.filter((e) => e.tab === t.id);
                      const attention = n.some((e) => e.stale || e.reviewDue);
                      return (
                        <TabsTrigger key={t.id} value={t.id}>
                          <TabIcon icon={t.icon} /> {t.name}
                          <Badge variant="secondary" className="tabular-nums">
                            {n.length}
                          </Badge>
                          {attention && (
                            <>
                              <TriangleAlert className="text-amber-600 dark:text-amber-400" aria-hidden />
                              <span className="sr-only">(needs review)</span>
                            </>
                          )}
                        </TabsTrigger>
                      );
                    })}
                  </TabsList>
                </div>
                {perms.manage && (
                  <div className="flex shrink-0 items-center gap-0.5 pb-1.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="ghost" size="icon-sm" aria-label="New tab" onClick={() => setTabDialog({ mode: "add" })}>
                          <Plus />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>New tab</TooltipContent>
                    </Tooltip>
                    <DropdownMenu>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-sm" aria-label="Tab actions">
                              <Settings2 />
                            </Button>
                          </DropdownMenuTrigger>
                        </TooltipTrigger>
                        <TooltipContent>Tab actions</TooltipContent>
                      </Tooltip>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuLabel className="truncate">{tab?.name}</DropdownMenuLabel>
                        <DropdownMenuItem onSelect={() => tab && setTabDialog({ mode: "rename", tab })}>
                          <Pencil /> Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={scopeTabs[0]?.id === tabId} onSelect={() => moveTab(-1)}>
                          <ArrowLeft /> Move left
                        </DropdownMenuItem>
                        <DropdownMenuItem disabled={scopeTabs[scopeTabs.length - 1]?.id === tabId} onSelect={() => moveTab(1)}>
                          <ArrowRight /> Move right
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setTabDialog({ mode: "add" })}>
                          <FolderPlus /> New tab
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onSelect={() => tab && setDeleteTab(tab)}>
                          <Trash2 /> Delete tab
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <InputGroup className="h-8 w-full sm:w-64">
                  <InputGroupAddon>
                    <Search />
                  </InputGroupAddon>
                  <InputGroupInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${tab?.name ?? "this tab"}`} aria-label="Search entries in this tab" />
                </InputGroup>
                <MultiSelectFilter label="Status" icon={CircleCheck} options={statusOpts} value={statuses} onChange={setStatuses} />
                <MultiSelectFilter label="Source" icon={UserRound} options={sourceOpts} value={sources} onChange={setSources} />
                {langOpts.length > 0 && <MultiSelectFilter label="Language" icon={Languages} options={langOpts} value={langs} onChange={setLangs} />}
                {tagOpts.length > 0 && <MultiSelectFilter label="Tag" icon={Tag} options={tagOpts} value={tagsF} onChange={setTagsF} />}
                {filtered && (
                  <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
                    Reset
                  </Button>
                )}
                <div className="flex items-center gap-2 sm:ml-auto">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {visible.length} of {tabEntries.length}
                  </span>
                  {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
                  <ViewToggle value={view} onChange={setView} />
                </div>
              </div>

              {scopeTabs.map((t) => (
                <TabsContent key={t.id} value={t.id} className="space-y-3 pt-2">
                  {editing === "new" && t.id === tabId && (
                    <Card size="sm" className="ring-2 ring-primary/60">
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2">
                          <Plus className="size-4 text-muted-foreground" aria-hidden /> New entry
                        </CardTitle>
                        <CardDescription>Reviews in {scope.name} that match its paths and languages read it from the next run.</CardDescription>
                      </CardHeader>
                      <CardContent>
                        <EntryForm id="new-entry" initial={newDraft} tabs={scopeTabs} showTab onSave={saveNew} onCancel={() => setEditing(null)} saveLabel="Add entry" saveIcon={<Plus />} />
                      </CardContent>
                    </Card>
                  )}

                  {view === "table" ? (
                    <>
                      {/* The table opens an entry for editing above it. */}
                      {editing && editing !== "new" && visible.some((e) => e.id === editing) && card(visible.find((e) => e.id === editing)!, false)}
                      {visible.length > 0 && (
                        <Card className="gap-0 py-0">
                          <DataTable
                            label={`Entries in ${t.name}`}
                            rows={visible}
                            columns={columns}
                            rowId={(e) => e.id}
                            rowLabel={(e) => e.title.replace(/`/g, "")}
                            selected={perms.manage ? selected : undefined}
                            onSelectedChange={perms.manage ? setSelected : undefined}
                            sort={sort}
                            onSortChange={setSort}
                            onRowClick={perms.manage ? (e) => e.source.kind !== "file" && setEditing(e.id) : undefined}
                          />
                        </Card>
                      )}
                    </>
                  ) : (
                    visible.length > 0 && <CardGrid className="2xl:grid-cols-2">{sortRows(visible, columns, sort).map((e) => card(e, perms.manage))}</CardGrid>
                  )}

                  {tabEntries.length === 0 && editing !== "new" && (
                    <Empty className="border border-dashed py-10">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <TabIcon icon={t.icon} />
                        </EmptyMedia>
                        <EmptyTitle>Nothing in {t.name} yet</EmptyTitle>
                        <EmptyDescription>Add a short note that a reviewer should know before reading a change here.</EmptyDescription>
                      </EmptyHeader>
                      {perms.manage && (
                        <EmptyContent>
                          <AddEntryButton full={full} onClick={startNew} />
                        </EmptyContent>
                      )}
                    </Empty>
                  )}

                  {tabEntries.length > 0 && visible.length === 0 && (
                    <p className="flex items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">
                      <Filter className="size-4 shrink-0" aria-hidden />
                      No entries in {t.name} match.
                      <Button variant="link" size="sm" className="h-auto px-0" onClick={resetFilters}>
                        Show all
                      </Button>
                    </p>
                  )}
                </TabsContent>
              ))}
            </Tabs>
          )}

          <BulkBar count={picked.length} onClear={clearSel} noun={picked.length === 1 ? "entry selected" : "entries selected"}>
            {due.length > 0 && (
              <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={reviewAll}>
                <CalendarCheck /> Mark reviewed{due.length < picked.length ? ` (${due.length})` : ""}
              </Button>
            )}
            <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!writable.length} onClick={() => setConfirmDelete(true)}>
              <Trash2 /> Delete{writable.length < picked.length ? ` (${writable.length})` : ""}
            </Button>
          </BulkBar>
          <ConfirmBulk open={confirmDelete} onOpenChange={setConfirmDelete} title={`Delete ${plural(writable.length, "entry", "entries")}?`} confirm="Delete" onConfirm={deleteAll}>
            {`They're removed from ${where(tab)}. Reviews stop using them from the next run. This can't be undone.${writable.length < picked.length ? " Entries read from repo files aren't affected." : ""}`}
          </ConfirmBulk>
        </div>

        <aside className="grid content-start gap-4 md:grid-cols-2 xl:grid-cols-1">
          <HowUsedCard scope={scope} edition={edition} entries={entries} />
          {scope.level === "repo" && <RepoFilesCard scope={scope} entries={scopeEntries} canImport={perms.manage} onImport={() => setImportOpen(true)} />}
        </aside>
      </div>

      <TabDialog state={tabDialog} scope={scope} tabs={scopeTabs} onClose={() => setTabDialog(null)} onSubmit={submitTab} />
      <DeleteTabDialog tab={deleteTab} tabs={scopeTabs} entries={scopeEntries} edition={edition} onClose={() => setDeleteTab(null)} onConfirm={confirmDeleteTab} />
      <DeleteEntryDialog
        entry={deleteEntry}
        scope={scope}
        tab={scopeTabs.find((t) => t.id === deleteEntry?.tab)}
        edition={edition}
        onClose={() => setDeleteEntry(null)}
        onConfirm={confirmDeleteEntry}
      />
      {scope.level === "repo" && <ImportDialog open={importOpen} scope={scope} importedPaths={importedPaths} onClose={() => setImportOpen(false)} onImport={doImport} />}
    </>
  );
}

function AddEntryButton({ full, onClick }: { full: boolean; onClick: () => void }) {
  if (!full)
    return (
      <Button onClick={onClick}>
        <Plus /> Add entry
      </Button>
    );
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="inline-flex">
          <Button disabled>
            <Plus /> Add entry
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>This scope is full. Delete or shorten entries first.</TooltipContent>
    </Tooltip>
  );
}

// ── Permission states (Enterprise) ──

function PermissionBanner({ perms, edition, screen }: { perms: MemPerms; edition: Edition; screen: string }) {
  if (edition === "personal") {
    if (screen !== "memory-viewonly") return null;
    return (
      <Alert className="mb-4">
        <Info />
        <AlertTitle>Personal has no roles</AlertTitle>
        <AlertDescription>You can always edit memory and approve proposals. The view-only states are in Enterprise.</AlertDescription>
      </Alert>
    );
  }
  if (perms.role === "viewer") {
    return (
      <Alert className="mb-4">
        <Eye />
        <AlertTitle>You can view memory, not change it</AlertTitle>
        <AlertDescription>
          <p>
            Signed in as {perms.persona?.name} ({perms.persona?.role}) with <Code>memory.view</Code>. To add, edit or delete entries you need <Code>memory.manage</Code>: ask {orList(namesWith("memory.manage"))}. Approving
            proposals needs <Code>memory.approve</Code>, which {orList(namesWith("memory.approve"))} have.
          </p>
        </AlertDescription>
      </Alert>
    );
  }
  if (perms.role === "editor") {
    return (
      <Alert className="mb-4">
        <Pencil />
        <AlertTitle>You can edit memory, not approve proposals</AlertTitle>
        <AlertDescription>
          <p>
            Signed in as {perms.persona?.name} ({perms.persona?.role}) with <Code>memory.manage</Code>. You can add, edit, move and delete entries. Proposals need <Code>memory.approve</Code>:{" "}
            {orList(namesWith("memory.approve"))}.
          </p>
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}

// ── Scope picker ──

function ScopePicker({ scopes, value, onChange }: { scopes: MemScope[]; value: string; onChange: (v: string) => void }) {
  const groups: { label: string; items: MemScope[] }[] = [
    { label: "Workspace", items: scopes.filter((s) => s.level === "workspace") },
    { label: "Organization", items: scopes.filter((s) => s.level === "org") },
    { label: "Teams", items: scopes.filter((s) => s.level === "team") },
    { label: "Repos", items: scopes.filter((s) => s.level === "repo") },
  ];
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id="mem-scope" className="w-full min-w-0 md:w-80">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {groups
          .filter((g) => g.items.length > 0)
          .map((g) => (
            <SelectGroup key={g.label}>
              <SelectLabel>{g.label}</SelectLabel>
              {g.items.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  <ScopeIcon scope={s} />
                  <span className="truncate">{s.name}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
      </SelectContent>
    </Select>
  );
}

function ScopeReach({ scope, edition }: { scope: MemScope; edition: Edition }) {
  switch (scope.level) {
    case "workspace":
      return <>Every review in the {scope.name} workspace starts with these, before repo memory.</>;
    case "org":
      return <>Every review in {scope.name} starts with these, before team and repo memory.</>;
    case "team": {
      const team = teams.find((t) => t.name === scope.name);
      return (
        <>
          Reviews of {scope.name}'s repos (<span className="font-mono">{team?.repoScopes.join(", ")}</span>) start with these, after org memory.
        </>
      );
    }
    default: {
      const before = layersFor(scope, edition).filter((l) => l.id !== scope.id);
      return (
        <>
          Reviews of {scope.name} start with these, after {before.map((l) => `${l.name} ${levelLabel[l.level].toLowerCase()}`).join(" and ")} memory.
        </>
      );
    }
  }
}

// ── Size meter ──

function SizeMeter({ scope, used, count, edition }: { scope: MemScope; used: number; count: number; edition: Edition }) {
  const { href } = useNav();
  const pct = Math.round((used / scope.limit) * 100);
  const full = used >= scope.limit;
  const near = !full && pct >= 80;
  return (
    <div className="space-y-1.5 md:w-80">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Gauge className="size-3.5 text-muted-foreground" aria-hidden /> Size
        </span>
        <span className="text-muted-foreground tabular-nums">
          {fmtTokens(used)} of {fmtTokens(scope.limit)} tokens · {plural(count, "entry", "entries")}
        </span>
      </div>
      <Meter value={used} max={scope.limit} />
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
        {full ? (
          <span className="inline-flex items-center gap-1 font-medium text-destructive">
            <CircleX className="size-3.5" aria-hidden /> Full
          </span>
        ) : near ? (
          <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
            <TriangleAlert className="size-3.5" aria-hidden /> Nearly full · {pct}%
          </span>
        ) : (
          <span className="text-muted-foreground">{pct}% used</span>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="link" size="xs" className="h-auto px-0 text-muted-foreground">
              <Info /> What happens when it's full
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 space-y-2.5 text-sm">
            <p>
              <span className="font-medium">Per run:</span> up to {fmtTokens(scope.runBudget)} tokens from this scope go into each review, the most used matching entries first.
            </p>
            <p>
              <span className="font-medium">When it's full:</span> you can't add entries or approve proposals for this scope until you delete or shorten some. Reviews keep running with what's there.
            </p>
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              {edition === "enterprise" ? (
                <>
                  <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>
                    Limit of {fmtTokens(scope.limit)} per {levelLabel[scope.level].toLowerCase()} set by org policy · {lockedBy["org Acme Inc."]}
                  </span>
                </>
              ) : (
                <>
                  <Gauge className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>
                    Limit of {fmtTokens(scope.limit)} per {levelLabel[scope.level].toLowerCase()}.{" "}
                    <a href={href("limits")} className="underline underline-offset-4">
                      Change it in Limits
                    </a>
                  </span>
                </>
              )}
            </p>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

// ── Empty scope ──

function EmptyScope({
  scope,
  edition,
  perms,
  proposalsHref,
  onNewTab,
  onNewEntry,
  onImport,
}: {
  scope: MemScope;
  edition: Edition;
  perms: MemPerms;
  proposalsHref: string;
  onNewTab: () => void;
  onNewEntry: () => void;
  onImport: () => void;
}) {
  const inherited = scope.level === "repo" ? layersFor(scope, edition).filter((l) => l.id !== scope.id) : [];
  const counts = inherited.map((l) => ({ scope: l, n: memEntries.filter((e) => e.scope === l.id).length })).filter((x) => x.n > 0);
  const who = scope.level === "repo" ? `every review of ${scope.name}` : scope.level === "team" ? `reviews of ${scope.name}'s repos` : `every review in ${scope.name}`;

  return (
    <Empty className="border border-dashed">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Brain />
        </EmptyMedia>
        <EmptyTitle>No memory for {scope.name} yet</EmptyTitle>
        <EmptyDescription>
          Memory is what a reviewer should know before reading a diff: how the code is laid out, your conventions, exceptions you've accepted and words that mean something here. Once it's here, {who} starts with
          it, so agents stop rediscovering the same things and stop repeating findings you've rejected.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="max-w-lg">
        {perms.manage ? (
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={onNewTab}>
              <FolderPlus /> Create a tab
            </Button>
            <Button variant="outline" onClick={onNewEntry}>
              <Plus /> Add an entry
            </Button>
            {scope.level === "repo" && (
              <Button variant="outline" onClick={onImport}>
                <Import /> Import <span className="font-mono text-xs">.corev/memory/*.md</span>
              </Button>
            )}
          </div>
        ) : (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Eye className="size-4 shrink-0" aria-hidden /> Adding memory needs <Code>memory.manage</Code>.
          </p>
        )}
        {counts.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {counts.map((c, i) => (
              <span key={c.scope.id}>
                {i > 0 && " and "}
                {plural(c.n, "entry", "entries")} from {c.scope.name}
              </span>
            ))}{" "}
            still apply to these reviews.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          corev also proposes entries as you review.{" "}
          <a href={proposalsHref} className="underline underline-offset-4 hover:text-foreground">
            See proposals
          </a>
        </p>
      </EmptyContent>
    </Empty>
  );
}

// ── Side cards ──

function HowUsedCard({ scope, edition, entries }: { scope: MemScope; edition: Edition; entries: MemEntry[] }) {
  const layers = scope.level === "repo" ? layersFor(scope, edition) : [];
  const tokensIn = (id: string) => entries.filter((e) => e.scope === id).reduce((n, e) => n + e.tokens, 0);
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>How reviews use it</CardTitle>
        <CardAction>
          <Brain className="size-4 text-muted-foreground" aria-hidden />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        {layers.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">A review of {scope.name} reads, in order:</p>
            <ol className="space-y-1">
              {layers.map((l, i) => (
                <li key={l.id} className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-sm", l.id === scope.id ? "bg-muted" : "")}>
                  <span className="w-3 shrink-0 text-xs text-muted-foreground tabular-nums">{i + 1}</span>
                  <ScopeIcon scope={l} />
                  <span className="min-w-0 flex-1 truncate">{l.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">up to {fmtTokens(Math.min(l.runBudget, tokensIn(l.id)))}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        <ul className="space-y-2.5 text-xs text-muted-foreground">
          <li className="flex gap-2">
            <Filter className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>At run time corev picks the entries whose paths and languages match the change, up to {fmtTokens(scope.runBudget)} tokens from this scope.</span>
          </li>
          <li className="flex gap-2">
            <Zap className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>They go first in every agent's prompt, so prompt caching makes them cheap across agents and runs.</span>
          </li>
          <li className="flex gap-2">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>Memory never overrides locked policies, guardrails{edition === "enterprise" ? " or the org instruction" : ""}.</span>
          </li>
          <li className="flex gap-2">
            <Search className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 space-y-1.5">
              <span className="block">Findings show the entries that shaped them, so a bad note is easy to find and fix:</span>
              <MemoryUsedChip entry="pay-errors" />
            </span>
          </li>
        </ul>
      </CardContent>
    </Card>
  );
}

function RepoFilesCard({ scope, entries, canImport, onImport }: { scope: MemScope; entries: MemEntry[]; canImport: boolean; onImport: () => void }) {
  const files = new Map<string, { ref: string; sha: string; n: number }>();
  for (const e of entries) {
    if (e.source.kind !== "file") continue;
    const f = files.get(e.source.path);
    files.set(e.source.path, { ref: e.source.ref, sha: e.source.sha, n: (f?.n ?? 0) + 1 });
  }
  const waiting = (repoMemoryFiles[scope.id] ?? []).filter((f) => !files.has(f.path)).length;
  const hostName = scope.host ? hostMeta[scope.host].name : "the repo";

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          Files in <span className="font-mono">.corev/memory/</span>
        </CardTitle>
        <CardDescription>Read from the base branch only, so a pull request can't change what reviews of it read. Edit them in the repo.</CardDescription>
        <CardAction>
          <FileText className="size-4 text-muted-foreground" aria-hidden />
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        {files.size > 0 ? (
          <ul className="divide-y rounded-lg border">
            {[...files.entries()].map(([path, f]) => {
              const url = fileUrl(scope, path, f.ref);
              return (
                <li key={path} className="flex items-center gap-2 px-3 py-2">
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-xs">{path.replace(".corev/memory/", "")}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {plural(f.n, "entry", "entries")} · {f.ref} at <span className="font-mono">{f.sha}</span>
                    </div>
                  </div>
                  {url && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button variant="ghost" size="icon-sm" asChild aria-label={`Open ${path} on ${hostName}`}>
                          <a href={url} target="_blank" rel="noreferrer">
                            {scope.host ? <HostIcon host={scope.host} /> : <ExternalLink />}
                          </a>
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Open on {hostName}</TooltipContent>
                    </Tooltip>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {waiting > 0 ? (
              <>
                {plural(waiting, "file")} on main {waiting === 1 ? "isn't" : "aren't"} imported yet.
              </>
            ) : (
              "No memory files in this repo."
            )}
          </p>
        )}
        {canImport && (waiting > 0 || files.size === 0) && (
          <Button variant="outline" size="sm" onClick={onImport}>
            <Import /> Import from the repo
          </Button>
        )}
        <p className="text-xs text-muted-foreground">
          <Inline text="Each file is a tab; each `##` heading is an entry." />
        </p>
      </CardContent>
    </Card>
  );
}
