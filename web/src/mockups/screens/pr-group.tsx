import { Archive, ClipboardCopy, EyeOff, FolderMinus, Pencil, Play, Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import { DataTable } from "@/components/data/data-table";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Meter, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { NextBadge, PrCard, prColumns, PrSheet } from "../prs/parts";
import { byId, groupProgress, type PR, prGroups } from "../prs-data";
import { GroupMenu } from "./pr-groups";

export default function PrGroup() {
  const { params, edition } = useNav();
  const g = prGroups.find((x) => x.id === params.group) ?? prGroups[0];
  const pg = groupProgress(g);
  const list = g.prs.map(byId);
  const [open, setOpen] = useState<PR | null>(null);
  const order = (p: PR) => (p.state === "open" ? 0 : p.state === "merged" ? 1 : 2);
  const [view, setView] = useViewMode("pr-group", "table");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const rows = [...list].sort((a, b) => order(a) - order(b));

  return (
    <>
      <PageHeader
        title={g.name}
        description={g.description}
        actions={
          <>
            <Button variant="outline" onClick={() => toast("Edit name and description")}>
              <Pencil /> Edit
            </Button>
            <Button variant="outline" onClick={() => toast.success("Copied as a Markdown checklist", { description: "- [x] acme/docs!77 Document notification digests …" })}>
              <ClipboardCopy /> Copy checklist
            </Button>
            <Button onClick={() => toast("Asks to confirm the open PRs, then starts one bundle review and opens it")}>
              <Play /> Review together
            </Button>
            <GroupMenu g={g} />
          </>
        }
      />

      <div className="mb-6 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Progress</CardTitle>
            <CardDescription>Merged out of the PRs still meant to land. Closed PRs don't count.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-semibold tabular-nums">
                {pg.merged}/{pg.total}
              </span>
              <span className="text-sm text-muted-foreground">
                merged · {pg.open.length} open{pg.closed ? ` · ${pg.closed} closed` : ""}
              </span>
            </div>
            <Meter value={pg.merged} max={pg.total} className="[&>div]:bg-primary" />
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">What's left</div>
              {pg.open.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate">{p.repo}</span>
                  <NextBadge step={p.next} />
                </div>
              ))}
            </div>
            {edition === "enterprise" && g.hidden ? (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <EyeOff className="size-3.5" /> {g.hidden} more PR is in a repository your teams can't read. It's left out of this list and of the count.
              </p>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <Sparkles className="size-4 text-primary" /> corev on this change
            </CardTitle>
            <CardDescription>Bundle reviews read every open PR in the group together, so a finding can point across repositories.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span>Last bundle review</span>
              {/* The group summary has the review's id and time, not its findings. */}
              <a href="#" className="text-muted-foreground hover:underline">
                2h ago
              </a>
            </div>
            <div className="flex items-center justify-between">
              {/* Hosts give an update time per PR, not a commit count. */}
              <span>Updated since</span>
              <span className="font-mono text-xs text-muted-foreground">acme/web#2291</span>
            </div>
            <Button size="sm" variant="outline" className="mt-1">
              <Play /> Follow-up review
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-medium">
          Pull requests <span className="text-muted-foreground">· {list.length}</span>
        </h2>
        <ViewToggle value={view} onChange={setView} />
      </div>
      {view === "table" ? (
        <Card className="mb-4 gap-0 py-0">
          <DataTable label={`${g.name} pull requests`} rows={rows} columns={prColumns(setOpen)} rowId={(p) => p.id} selected={selected} onSelectedChange={setSelected} />
        </Card>
      ) : (
        <CardGrid className="mb-4">
          {rows.map((p) => (
            <PrCard
              key={p.id}
              pr={p}
              selected={selected.has(p.id)}
              onSelect={(v) =>
                setSelected((s) => {
                  const n = new Set(s);
                  if (v) n.add(p.id);
                  else n.delete(p.id);
                  return n;
                })
              }
              onOpen={() => setOpen(p)}
            />
          ))}
        </CardGrid>
      )}

      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="text-sm">Add pull requests</CardTitle>
          <CardDescription>Paste links or owner/repo#123, one per line, from any connected host.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <Textarea rows={2} placeholder="acme/mobile#318" className="font-mono text-xs" />
          <Button onClick={() => toast.success("Added acme/mobile#318")}>
            <Plus /> Add
          </Button>
        </CardContent>
      </Card>

      <div className="mt-4 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => toast.success(`Archived ${g.name}`)}>
          <Archive /> Archive this group
        </Button>
      </div>

      <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => toast("New bundle review of the selected PRs")}>
          <Play /> Review together
        </Button>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => toast.success("Copied as a Markdown checklist")}>
          <ClipboardCopy /> Copy
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="h-7 rounded-full"
          onClick={() => (toast.success(`Removed ${selected.size} from ${g.name}`, { action: { label: "Undo", onClick: () => {} } }), setSelected(new Set()))}
        >
          <FolderMinus /> Remove from group
        </Button>
      </BulkBar>

      <PrSheet pr={open} onOpenChange={(o) => !o && setOpen(null)} />
    </>
  );
}
