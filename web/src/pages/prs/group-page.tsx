// One PR group: its progress, corev's bundle reviews of it, and its pull requests.
// Mockup: mockups/screens/pr-group.tsx.
import type { PrGroupDetail, PrListResponse } from "@shared/prs";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Archive, ArchiveRestore, ArrowLeft, CircleAlert, ClipboardCopy, EyeOff, FolderMinus, Layers, Pencil, Play, Plus, Sparkles, X } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { toast } from "sonner";
import { useCrumb } from "@/app/crumbs";
import { DataTable } from "@/components/data/data-table";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { qk } from "@/lib/client";
import { EditGroupDialog } from "./dialogs";
import { GroupMenu, useBundleReview } from "./group-parts";
import { ago, checklist, copyText, gapsByHost, hiddenText, plural, prRef, shortPrRef, splitRefs, useGroupActions, usePrGroup, useWs } from "./lib";
import { Disabled, LoadError, NextBadge, PrCard, prColumns, PrProvider, Progress, RowsSkeleton, usePrCtx, useWriteWhy } from "./parts";

function AddPrs({ ws, g }: { ws: string; g: PrGroupDetail }) {
  const actions = useGroupActions(ws);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const refs = splitRefs(text);
    if (!refs.length) return;
    setBusy(true);
    setError(null);
    try {
      const out = await actions.addRefs(g.id, refs);
      setText("");
      const unread = out.missing.length - g.missing.length;
      toast.success(`Added ${plural(refs.length, "PR")} to ${g.name}`, { description: unread > 0 ? `corev can't read ${unread} of them: see the list above` : undefined });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-sm">Add pull requests</CardTitle>
        <CardDescription>Paste links or owner/repo#123, one per line, from any connected host.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <Field data-invalid={!!error || undefined} className="flex-1">
            <Textarea
              rows={2}
              placeholder="acme/mobile#318"
              className="font-mono text-xs"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="Pull requests to add"
              aria-invalid={!!error}
            />
            {error ? <FieldError>{error}</FieldError> : <FieldDescription className="sr-only">One per line</FieldDescription>}
          </Field>
          <Button type="submit" disabled={busy || !text.trim()}>
            {busy ? <Spinner /> : <Plus />} Add
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PrList({ ws, g }: { ws: string; g: PrGroupDetail }) {
  const ctx = usePrCtx();
  const actions = useGroupActions(ws);
  const [view, setView] = useViewMode("pr-group", "table");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const columns = useMemo(() => prColumns(), []);
  const picked = g.prs.filter((p) => selected.has(p.ref));
  const clear = () => setSelected(new Set());
  return (
    <>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">
          Pull requests <span className="text-muted-foreground">· {g.prs.length}</span>
        </h2>
        <ViewToggle value={view} onChange={setView} />
      </div>
      {g.prs.length === 0 ? (
        <Card className="mb-4 py-0">
          <Empty className="py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Layers />
              </EmptyMedia>
              <EmptyTitle>No pull requests {g.missing.length || g.hidden ? "corev can show" : "in it yet"}</EmptyTitle>
              <EmptyDescription>Add them below, or from the Pull requests list with Add to PR group.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      ) : view === "table" ? (
        <Card className="mb-4 gap-0 py-0">
          <DataTable label={`${g.name} pull requests`} rows={g.prs} columns={columns} rowId={(p) => p.ref} selected={selected} onSelectedChange={setSelected} />
        </Card>
      ) : (
        <CardGrid className="mb-4">
          {g.prs.map((p) => (
            <PrCard
              key={p.ref}
              pr={p}
              selected={selected.has(p.ref)}
              onSelect={(v) =>
                setSelected((s) => {
                  const n = new Set(s);
                  if (v) n.add(p.ref);
                  else n.delete(p.ref);
                  return n;
                })
              }
            />
          ))}
        </CardGrid>
      )}
      <BulkBar count={picked.length} onClear={clear}>
        <Disabled why={ctx.writeWhy ?? (picked.some((p) => p.state !== "open") ? "Only open PRs can be reviewed: unselect the merged and closed ones" : null)}>
          <Button size="sm" variant="outline" className="h-7 rounded-full" disabled={!!ctx.writeWhy || picked.some((p) => p.state !== "open")} onClick={() => ctx.review(picked)}>
            <Play /> Review together
          </Button>
        </Disabled>
        <Button size="sm" variant="outline" className="h-7 rounded-full" onClick={() => void copyText(checklist(picked), `${plural(picked.length, "PR")} as a Markdown checklist`)}>
          <ClipboardCopy /> Copy
        </Button>
        <Disabled why={ctx.writeWhy}>
          <Button
            size="sm"
            variant="outline"
            className="h-7 rounded-full"
            disabled={!!ctx.writeWhy}
            onClick={() =>
              void actions
                .remove(
                  g,
                  picked.map((p) => p.ref),
                )
                .then(clear)
            }
          >
            <FolderMinus /> Remove from group
          </Button>
        </Disabled>
      </BulkBar>
    </>
  );
}

function Detail({ ws, g }: { ws: string; g: PrGroupDetail }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const actions = useGroupActions(ws);
  const writeWhy = useWriteWhy(ws);
  const review = useBundleReview(ws);
  const [editing, setEditing] = useState(false);
  useCrumb(g.name);
  // The group answer has no host gaps; take them from the list when it was read already.
  const gaps = useMemo(() => gapsByHost(qc.getQueryData<PrListResponse>(qk(ws, "prs", "list", "open"))?.gaps), [qc, ws]);
  const p = g.progress;
  const open = g.prs.filter((x) => x.state === "open");
  const since = g.last_review ? open.filter((x) => Date.parse(x.updated) > g.last_review!.at) : [];

  return (
    <PrProvider ws={ws} gaps={gaps}>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {g.name}
            {g.archived && (
              <Badge variant="secondary">
                <Archive /> Archived
              </Badge>
            )}
          </span>
        }
        description={g.description || undefined}
        actions={
          <>
            {!writeWhy && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil /> Edit
              </Button>
            )}
            <Button variant="outline" onClick={() => void copyText(checklist(g.prs, g.name), "as a Markdown checklist")}>
              <ClipboardCopy /> Copy checklist
            </Button>
            <Disabled why={writeWhy ?? (open.length ? null : "No open pull requests to review")}>
              <Button disabled={!!writeWhy || !open.length} onClick={() => review.ask(g)}>
                <Play /> Review together
              </Button>
            </Disabled>
            <GroupMenu ws={ws} g={g} onDeleted={() => void navigate({ to: "/w/$ws/pr-groups", params: { ws } })} />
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
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-3xl font-semibold tabular-nums">
                {p.merged}/{p.total}
              </span>
              <span className="text-sm text-muted-foreground">
                merged · {p.open} open{p.closed ? ` · ${p.closed} closed` : ""}
              </span>
            </div>
            <Progress merged={p.merged} total={p.total} />
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">What's left</div>
              {open.length ? (
                open.map((x) => (
                  <div key={x.ref} className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate font-mono text-xs">{prRef(x)}</span>
                    <NextBadge step={x.next} />
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">{p.merged ? "Everything in it has merged." : "Nothing in it is open."}</p>
              )}
            </div>
            {g.hidden > 0 && (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <EyeOff className="mt-px size-3.5 shrink-0" /> {hiddenText(g.hidden, "detail")}
              </p>
            )}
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
            {g.last_review ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span>Last bundle review</span>
                  <Link to="/w/$ws/reviews/$id" params={{ ws, id: g.last_review.id }} className="text-muted-foreground hover:text-foreground hover:underline">
                    {ago(g.last_review.at)}
                  </Link>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0">Updated since</span>
                  <span className="min-w-0 text-right text-muted-foreground">{since.length ? since.map((x) => prRef(x)).join(", ") : "nothing"}</span>
                </div>
              </>
            ) : (
              <p className="text-muted-foreground">No bundle review of this group yet.</p>
            )}
            <Disabled why={writeWhy ?? (open.length ? null : "No open pull requests to review")}>
              <Button size="sm" variant="outline" className="mt-1" disabled={!!writeWhy || !open.length} onClick={() => review.ask(g)}>
                <Play /> {g.last_review ? "Follow-up review" : "Review together"}
              </Button>
            </Disabled>
          </CardContent>
        </Card>
      </div>

      {g.missing.length > 0 && (
        <Card className="mb-4 gap-3 border-amber-500/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <CircleAlert className="size-4 text-amber-600 dark:text-amber-400" /> corev can't read {plural(g.missing.length, "PR")} in this group
            </CardTitle>
            <CardDescription>They stay in the group and don't count until corev can read them again.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-md border">
              {g.missing.map((m) => (
                <li key={m.ref} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="font-mono text-xs">{shortPrRef(m.ref)}</span> <span className="text-muted-foreground">· {m.why}</span>
                  </span>
                  {!writeWhy && (
                    <Button size="icon" variant="ghost" className="size-7" aria-label={`Remove ${shortPrRef(m.ref)} from the group`} onClick={() => void actions.remove(g, [m.ref])}>
                      <X />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <PrList ws={ws} g={g} />

      {!writeWhy && <AddPrs ws={ws} g={g} />}

      {!writeWhy && (
        <div className="mt-4 flex justify-end">
          {g.archived ? (
            <Button variant="ghost" size="sm" onClick={() => void actions.unarchive([g])}>
              <ArchiveRestore /> Bring this group back
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => void actions.archive([g])}>
              <Archive /> Archive this group
            </Button>
          )}
        </div>
      )}

      {review.dialog}
      <EditGroupDialog ws={ws} group={g} open={editing} onOpenChange={setEditing} />
    </PrProvider>
  );
}

export default function GroupPage() {
  const ws = useWs();
  const { id } = useParams({ from: "/w/$ws/pr-groups/$id" });
  const q = usePrGroup(ws, id);
  if (q.isPending)
    return (
      <>
        <div className="mb-6 space-y-2">
          <Skeleton className="h-7 w-64" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <div className="mb-6 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <Skeleton className="h-48 rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
        <Card className="gap-0 py-0">
          <RowsSkeleton rows={3} />
        </Card>
      </>
    );
  if (q.isError && (q.error as { status?: number }).status === 404)
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Layers />
          </EmptyMedia>
          <EmptyTitle>No such PR group</EmptyTitle>
          <EmptyDescription>It may have been deleted. {q.error.message}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" asChild>
            <Link to="/w/$ws/pr-groups" params={{ ws }}>
              <ArrowLeft /> PR groups
            </Link>
          </Button>
        </EmptyContent>
      </Empty>
    );
  if (q.isError) return <LoadError what="the PR group" error={q.error} retry={() => void q.refetch()} />;
  return <Detail ws={ws} g={q.data} />;
}
