import { cn } from "cn";
import { Bot, CheckCheck, Copy, Download, Ellipsis, FileText, FlaskConical, FolderGit2, GitBranch, GitFork, Library, ListChecks, ListX, Package, Pencil, Plus, Power, PowerOff, Search, ShieldCheck, Store, Upload, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia } from "@/components/ui/item";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { repos, type Skill, skills } from "../data";
import { Code, HostIcon, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { SkillDropZone } from "./skill-drop";
import { SkillImportDialog } from "./skill-import-dialog";
import { Marketplace } from "./skill-market";
import { CopyToWorkspaceDialog, ExportSkillsDialog } from "./skill-transfer";

type Source = Skill["source"];
type Tab = Source | "market";

const tabs: { id: Source; label: string; icon: typeof Package }[] = [
  { id: "built-in", label: "Built-in", icon: Package },
  { id: "library", label: "Library", icon: Library },
  { id: "repo", label: "Repo", icon: FolderGit2 },
];

/** Tabs whose skills can be selected for export or copy. */
const selectable = (t: Tab) => t === "built-in" || t === "library";

const agentNames = [...new Set(skills.flatMap((s) => s.agents))].sort();

export default function SkillsScreen() {
  const { go, screen, edition } = useNav();
  const market = screen === "skill-market" || screen === "skill-registries";
  const [tab, setTab] = useState<Tab>(market ? "market" : "built-in");
  const [query, setQuery] = useState("");
  const [agent, setAgent] = useState("all");
  const [enabled, setEnabled] = useState<Record<string, boolean>>(() => Object.fromEntries(skills.map((s) => [s.id, s.enabled])));
  const [importOpen, setImportOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  // Skills the export or copy dialog acts on: the selection, or one row from its menu.
  const [exportIds, setExportIds] = useState<string[] | null>(null);
  const [copyIds, setCopyIds] = useState<string[] | null>(null);

  const q = query.trim().toLowerCase();
  const match = (s: Skill) =>
    (agent === "all" || s.agents.includes(agent)) && (!q || s.id.includes(q) || s.description.toLowerCase().includes(q) || s.autoAttach.toLowerCase().includes(q));

  const setOn = (s: Skill, on: boolean) => {
    setEnabled((e) => ({ ...e, [s.id]: on }));
    toast.info(`${s.id} ${on ? "enabled" : "disabled"}`, { description: on ? "Agents can load it again." : "No agent loads it until you turn it back on." });
  };

  const toggleSelected = (id: string, on: boolean) => setSelected((sel) => (on ? [...sel, id] : sel.filter((x) => x !== id)));
  const stopSelecting = () => {
    setSelecting(false);
    setSelected([]);
  };

  const canSelect = selectable(tab);

  return (
    <>
      <PageHeader
        title="Skills"
        description="Checklists agents load while reviewing. Names and descriptions go in the prompt; an agent reads the full skill only when it needs it."
        actions={
          <>
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload /> Import
            </Button>
            <Button onClick={() => go("skill-editor")}>
              <Plus /> New skill
            </Button>
          </>
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="gap-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
            <TabsList>
              {tabs.map((t) => (
                <TabsTrigger key={t.id} value={t.id} className="px-2.5">
                  <t.icon /> {t.label}
                  <span className="text-xs text-muted-foreground tabular-nums">{skills.filter((s) => s.source === t.id).length}</span>
                </TabsTrigger>
              ))}
              <TabsTrigger value="market" className="px-2.5">
                <Store /> Marketplace
              </TabsTrigger>
            </TabsList>
          </div>
          {tab !== "market" && (
            <div className="flex flex-col gap-2 sm:flex-row">
              <InputGroup className="sm:w-64">
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput placeholder="Search skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search skills" />
              </InputGroup>
              <div className="flex gap-2">
                <Select value={agent} onValueChange={setAgent}>
                  <SelectTrigger className="min-w-0 flex-1 sm:w-56 sm:flex-none" aria-label="Filter by agent">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      <Bot /> All agents
                    </SelectItem>
                    {agentNames.map((a) => (
                      <SelectItem key={a} value={a}>
                        <Bot /> {a}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {canSelect && (
                  <Button variant={selecting ? "secondary" : "outline"} className="shrink-0" onClick={() => (selecting ? stopSelecting() : setSelecting(true))} aria-pressed={selecting}>
                    <ListChecks /> Select
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        {tabs.map((t) => {
          const rows = skills.filter((s) => s.source === t.id && match(s));
          const showChecks = selecting && selectable(t.id);
          const allOn = rows.length > 0 && rows.every((s) => selected.includes(s.id));
          return (
            <TabsContent key={t.id} value={t.id} className="space-y-4">
              {t.id === "repo" && <RepoNote />}
              {rows.length === 0 ? (
                <Empty className="border">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Search />
                    </EmptyMedia>
                    <EmptyTitle>No skills match</EmptyTitle>
                    <EmptyDescription>Clear the search or pick another agent.</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <ItemGroup className="gap-2">
                  {rows.map((s) => (
                    <SkillRow
                      key={s.id}
                      skill={s}
                      on={enabled[s.id]}
                      onToggle={(on) => setOn(s, on)}
                      selecting={showChecks}
                      checked={selected.includes(s.id)}
                      onCheck={(v) => toggleSelected(s.id, v)}
                      onExport={() => setExportIds([s.id])}
                    />
                  ))}
                </ItemGroup>
              )}
              {showChecks && (
                <div className="sticky bottom-20 z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-background/90 p-3 shadow-sm backdrop-blur">
                  <span className="mr-auto text-sm font-medium tabular-nums">{selected.length} selected</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelected((sel) => (allOn ? sel.filter((id) => !rows.some((r) => r.id === id)) : [...new Set([...sel, ...rows.map((r) => r.id)])]))}
                  >
                    {allOn ? <ListX /> : <CheckCheck />} {allOn ? "Clear all" : "Select all"}
                  </Button>
                  <Button variant="outline" size="sm" disabled={selected.length === 0} onClick={() => setExportIds(selected)}>
                    <Download /> Export zip
                  </Button>
                  <Button variant="outline" size="sm" disabled={selected.length === 0} onClick={() => setCopyIds(selected)}>
                    <Copy /> Copy to another workspace
                  </Button>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="ghost" size="icon-sm" aria-label="Stop selecting" onClick={stopSelecting}>
                        <X />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Stop selecting</TooltipContent>
                  </Tooltip>
                </div>
              )}
              {t.id !== "repo" && <RepoNote />}
            </TabsContent>
          );
        })}

        <TabsContent value="market">
          <Marketplace key={edition} initialView={screen === "skill-registries" ? "registries" : "browse"} />
        </TabsContent>
      </Tabs>

      <SkillImportDialog open={importOpen} onOpenChange={setImportOpen} />
      <SkillDropZone forceShow={screen === "skill-drop"} />
      <ExportSkillsDialog open={exportIds !== null} onOpenChange={(o) => !o && setExportIds(null)} selected={exportIds ?? []} />
      <CopyToWorkspaceDialog open={copyIds !== null} onOpenChange={(o) => !o && setCopyIds(null)} selected={copyIds ?? []} />
    </>
  );
}

function SkillRow({
  skill: s,
  on,
  onToggle,
  selecting,
  checked,
  onCheck,
  onExport,
}: {
  skill: Skill;
  on: boolean;
  onToggle: (on: boolean) => void;
  selecting: boolean;
  checked: boolean;
  onCheck: (v: boolean) => void;
  onExport: () => void;
}) {
  const { href, go } = useNav();
  const library = s.source === "library";
  // Library skills open by id; the editor shows the built-in statechart otherwise.
  const editParams = library ? { skill: s.id } : undefined;
  const repoName = s.repo?.split(" ")[0];
  const repoHost = repos.find((r) => r.name === repoName)?.host ?? "github";
  return (
    <Item variant="outline" role="listitem" className={cn("items-start bg-card", !on && !selecting && "opacity-70", selecting && checked && "border-primary/40 bg-primary/5")}>
      {selecting && (
        <ItemMedia className="pt-0.5">
          <Checkbox checked={checked} onCheckedChange={(v) => onCheck(v === true)} aria-label={`Select ${s.id}`} />
        </ItemMedia>
      )}
      <ItemContent className="min-w-0 gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <a href={href("skill-editor", editParams)} className="font-mono text-sm font-medium hover:underline">
            {s.id}
          </a>
          {s.source === "built-in" && <Badge variant="outline">{s.updated}</Badge>}
          {s.forked && (
            <Badge variant="secondary" className="gap-1">
              <GitFork /> Fork
            </Badge>
          )}
          {s.source === "repo" && (
            <Badge variant="secondary" className="gap-1">
              <GitBranch /> base branch
            </Badge>
          )}
        </div>
        <ItemDescription>{s.description}</ItemDescription>
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground/80">Auto-attaches when</span> {s.autoAttach}
        </p>
        <div className="flex flex-wrap items-center gap-1">
          {s.agents.map((a) => (
            <Badge key={a} variant="outline" className="gap-1 font-normal">
              <Bot className="text-muted-foreground" /> {a}
            </Badge>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <FileText className="size-3.5" /> {s.files} {s.files === 1 ? "file" : "files"}
          </span>
          {s.repo && (
            <span className="flex min-w-0 items-center gap-1">
              <HostIcon host={repoHost} className="size-3.5" />
              <span className="min-w-0 truncate font-mono">{s.repo}</span>
            </span>
          )}
          {s.source !== "built-in" && <span>{s.updated}</span>}
          {s.evals && (
            <span className="flex items-center gap-1">
              <FlaskConical className="size-3.5" />
              <span className="font-medium text-foreground/80">{s.evals.found}</span> found · {s.evals.falsePositives} false {s.evals.falsePositives === "1" ? "positive" : "positives"}
            </span>
          )}
        </div>
      </ItemContent>
      <ItemActions>
        <Switch checked={on} onCheckedChange={onToggle} aria-label={`${s.id} enabled`} />
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${s.id}`}>
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>Actions</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => go("skill-editor", editParams)}>
              <Pencil /> Edit
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => toast.info(`Forked ${s.id} to your library`)}>
              <GitFork /> Fork
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onExport}>
              <Download /> Export
            </DropdownMenuItem>
            {library && (
              <DropdownMenuItem onSelect={() => go("skill-publish", { skill: s.id })}>
                <Store /> Publish to marketplace
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem variant={on ? "destructive" : "default"} onSelect={() => onToggle(!on)}>
              {on ? <PowerOff /> : <Power />} {on ? "Disable" : "Enable"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ItemActions>
    </Item>
  );
}

function RepoNote() {
  return (
    <Card size="sm" className="bg-muted/40">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> Repo skills come from the base branch
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-1 text-muted-foreground">
        <p>
          corev reads <Code>.corev/skills/**</Code> and <Code>.claude/skills/**</Code> from the base branch only, so a PR can't add or change its own instructions.
        </p>
        <p>Scripts inside a skill are never run. Agents can read them as reference.</p>
      </CardContent>
    </Card>
  );
}
