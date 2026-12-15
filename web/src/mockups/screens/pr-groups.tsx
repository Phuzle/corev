import { Archive, ArchiveRestore, CircleCheck, ClipboardCopy, EyeOff, FolderPlus, GitBranch, Layers, Lightbulb, MoreHorizontal, Play, Plus, Tag, Trash2, X } from "lucide-react";
import { useState } from "react";
import { DataTable, type Column } from "@/components/data/data-table";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, ViewToggle } from "@/components/data/view-toggle";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { HostIcon, Meter, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { Help, NextBadge } from "../prs/parts";
import { byId, groupProgress, type PrGroup, prGroups, prRef, suggestions } from "../prs-data";

export function GroupMenu({ g }: { g: PrGroup }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon" variant="ghost" className="size-8" aria-label="More">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => toast.success("Copied as a Markdown checklist")}>
          <ClipboardCopy /> Copy as checklist
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => toast("New bundle review of the open PRs")}>
          <Play /> Review the open PRs together
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {g.archived ? (
          <DropdownMenuItem onSelect={() => toast.success(`${g.name} is back`)}>
            <ArchiveRestore /> Bring back
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => toast.success(`Archived ${g.name}`, { action: { label: "Undo", onClick: () => {} } })}>
            <Archive /> Archive
          </DropdownMenuItem>
        )}
        <DropdownMenuItem variant="destructive" onSelect={() => toast(`Deleted ${g.name}`, { action: { label: "Undo", onClick: () => {} } })}>
          <Trash2 /> Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function PrGroups() {
  const { href, edition } = useNav();
  const [tab, setTab] = useState("active");
  const [creating, setCreating] = useState(false);
  const list = prGroups.filter((g) => (tab === "archived" ? g.archived : !g.archived));
  const [view, setView] = useViewMode("pr-groups", "cards");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const columns: Column<PrGroup>[] = [
    {
      id: "name",
      header: "Group",
      cell: (g) => (
        <div className="min-w-0">
          <a href={href("pr-group", { group: g.id })} className="font-medium hover:underline">
            {g.name}
          </a>
          <div className="truncate text-xs text-muted-foreground">{g.description}</div>
        </div>
      ),
      sortValue: (g) => g.name,
      className: "max-w-0 w-full",
    },
    {
      id: "progress",
      header: "Progress",
      cell: (g) => {
        const pg = groupProgress(g);
        return (
          <div className="flex w-36 items-center gap-2">
            <Meter value={pg.merged} max={pg.total} className="[&>div]:bg-primary" />
            <span className="text-xs whitespace-nowrap tabular-nums text-muted-foreground">
              {pg.merged}/{pg.total}
            </span>
          </div>
        );
      },
      sortValue: (g) => {
        const pg = groupProgress(g);
        return pg.total ? pg.merged / pg.total : 0;
      },
    },
    {
      id: "left",
      header: "What's left",
      cell: (g) => (
        <div className="flex flex-wrap gap-1">
          {groupProgress(g).open.map((p) => (
            <NextBadge key={p.id} step={p.next} short />
          ))}
          {groupProgress(g).open.length === 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <CircleCheck className="size-3.5" /> All merged
            </span>
          )}
        </div>
      ),
      sortValue: (g) => groupProgress(g).open.length,
      hideBelow: "@3xl",
    },
    {
      id: "hosts",
      header: "Hosts",
      cell: (g) => (
        <span className="flex gap-1">
          {[...new Set(g.prs.map((id) => byId(id).host))].map((h) => (
            <HostIcon key={h} host={h} className="size-3.5" />
          ))}
        </span>
      ),
      hideBelow: "@2xl",
    },
    { id: "prs", header: "PRs", cell: (g) => <span className="tabular-nums">{g.prs.length}</span>, sortValue: (g) => g.prs.length, align: "right", hideBelow: "@xl" },
    { id: "created", header: "Created", cell: (g) => <span className="text-xs whitespace-nowrap text-muted-foreground">{g.created}</span>, sortValue: (g) => g.created, hideBelow: "@xl" },
    { id: "menu", header: <span className="sr-only">Actions</span>, cell: (g) => <GroupMenu g={g} /> },
  ];

  return (
    <>
      <PageHeader
        title="PR groups"
        description="Follow one change across repositories and hosts, like an API PR, the web PR that uses it and the docs PR, until every part has merged."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus /> New group
          </Button>
        }
      />

      <section className="mb-8 space-y-3">
        <h2 className="flex items-center gap-1.5 text-sm font-medium">
          <Lightbulb className="size-4 text-amber-500" /> Suggested
          <Help>Open PRs in different repositories that share a branch name or a ticket key like ABC-123.</Help>
        </h2>
        <div className="grid gap-3 lg:grid-cols-2">
          {suggestions.map((s) => (
            <Card key={s.id} className="gap-3 border-dashed py-4">
              <CardHeader className="px-4">
                <CardTitle className="flex items-center gap-1.5 text-sm">
                  {s.why === "ticket" ? <Tag className="size-4 text-muted-foreground" /> : <GitBranch className="size-4 text-muted-foreground" />}
                  <span className="font-mono">{s.key}</span>
                </CardTitle>
                <CardDescription>
                  {s.prs.length} open PRs share this {s.why === "ticket" ? "ticket key" : "branch name"}.
                </CardDescription>
                <CardAction className="flex gap-1">
                  <Button size="sm" onClick={() => toast.success(`Created the ${s.key} group`)}>
                    <FolderPlus /> Create group
                  </Button>
                  <Button size="icon" variant="ghost" className="size-8" aria-label="Dismiss" onClick={() => toast("Won't suggest it again")}>
                    <X />
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent className="space-y-1 px-4">
                {s.prs.map(byId).map((p) => (
                  <div key={p.id} className="flex items-center gap-2 text-sm">
                    <HostIcon host={p.host} />
                    <span className="font-mono text-xs text-muted-foreground">{prRef(p)}</span>
                    <span className="min-w-0 flex-1 truncate">{p.title}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      <div className="mb-3 flex items-center justify-between gap-2">
        <Tabs value={tab} onValueChange={(v) => (setTab(v), setSelected(new Set()))}>
          <TabsList>
            <TabsTrigger value="active">In progress · {prGroups.filter((g) => !g.archived).length}</TabsTrigger>
            <TabsTrigger value="archived">Archived · {prGroups.filter((g) => g.archived).length}</TabsTrigger>
          </TabsList>
        </Tabs>
        <ViewToggle value={view} onChange={setView} />
      </div>

      {view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable
            label="PR groups"
            rows={list}
            columns={columns}
            rowId={(g) => g.id}
            selected={selected}
            onSelectedChange={setSelected}
            defaultSort={{ id: "progress", dir: "asc" }}
            empty="No groups here."
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {list.map((g) => {
            const pg = groupProgress(g);
            const hosts = [...new Set(g.prs.map((id) => byId(id).host))];
            return (
              <Card key={g.id} className="gap-4">
                <CardHeader>
                  <CardTitle>
                    <a href={href("pr-group", { group: g.id })} className="hover:underline">
                      {g.name}
                    </a>
                  </CardTitle>
                  <CardDescription>{g.description}</CardDescription>
                  <CardAction>
                    <GroupMenu g={g} />
                  </CardAction>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-sm">
                      <span className="tabular-nums">
                        {pg.merged} of {pg.total} merged
                      </span>
                      {pg.closed > 0 && <span className="text-xs text-muted-foreground">{pg.closed} closed, not counted</span>}
                    </div>
                    <Meter value={pg.merged} max={pg.total} className="[&>div]:bg-primary" />
                  </div>
                  {pg.open.length > 0 ? (
                    <ul className="space-y-1.5">
                      {pg.open.map((p) => (
                        <li key={p.id} className="flex items-center gap-2 text-sm">
                          <HostIcon host={p.host} />
                          <span className="min-w-0 flex-1 truncate">
                            <span className="font-mono text-xs text-muted-foreground">{prRef(p)}</span> {p.title}
                          </span>
                          <NextBadge step={p.next} short />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">Everything in it has merged.</p>
                  )}
                  {edition === "enterprise" && g.hidden ? (
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <EyeOff className="size-3.5" /> {g.hidden} PR in a repository your teams can't read is left out.
                    </p>
                  ) : null}
                </CardContent>
                <CardFooter className="justify-between text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5">
                    {hosts.map((h) => (
                      <HostIcon key={h} host={h} className="size-3.5" />
                    ))}
                    <Layers className="ml-1 size-3.5" /> {g.prs.length} PRs
                  </span>
                  <span>created {g.created}</span>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => toast.success(`Copied ${selected.size} checklists`)}>
          <ClipboardCopy /> Copy checklists
        </Button>
        {tab === "archived" ? (
          <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => (toast.success(`Brought back ${selected.size} groups`), setSelected(new Set()))}>
            <ArchiveRestore /> Bring back
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="h-7 rounded-full"
            onClick={() => (toast.success(`Archived ${selected.size} groups`, { action: { label: "Undo", onClick: () => {} } }), setSelected(new Set()))}
          >
            <Archive /> Archive
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" onClick={() => toast(`Delete ${selected.size} groups? Asks to confirm, then offers Undo.`)}>
          <Trash2 /> Delete…
        </Button>
      </BulkBar>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New PR group</DialogTitle>
            <DialogDescription>Name the change, then paste the PRs that make it up. You can add more later from any list.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="g-name">Name</Label>
              <Input id="g-name" placeholder="Notification digests" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-desc">Description</Label>
              <Input id="g-desc" placeholder="Optional" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="g-prs">Pull requests</Label>
              <Textarea id="g-prs" rows={4} placeholder={"acme/api#1184\nhttps://gitlab.com/acme/docs/-/merge_requests/77"} className="font-mono text-xs" />
              <p className="text-xs text-muted-foreground">owner/repo#123 or links, one per line, on any connected host. Merged and closed PRs can be added too.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button onClick={() => (setCreating(false), toast.success("Group created"))}>Create group</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
