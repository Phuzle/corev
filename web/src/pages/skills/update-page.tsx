// Review update: what changed in an installed skill since its pin, checked like a new skill. Nothing
// changes until you take it. Built from the mockup's skill-install-review.tsx (update and moved-tag states).
import type { InstallReview } from "@shared/skill-sources";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { CircleAlert, CircleArrowUp, FileArchive, HardDrive, RotateCcw, Tag, TriangleAlert, UserCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useCan } from "@/lib/can";
import { api, qk, wsPath } from "@/lib/client";
import { useWs } from "./lib";
import { skillUpdateRoute } from "./routes";
import { shortPin, SOURCE_AREAS, useInstalls, useSourcePolicy, useSources, useUpdates } from "./sources/api";
import { SourceMark } from "./sources/marks";
import { blockers, cautious, Changes, CheckStatus, ConfirmTurnOn, Findings, SkillSummary } from "./sources/review";

/** Where taking or keeping stands. */
type Act = { s: "idle" } | { s: "confirm" } | { s: "busy"; what: "take" | "keep" | "review" };

export default function UpdatePage() {
  const ws = useWs();
  const { name } = skillUpdateRoute.useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const can = useCan(ws);
  const pol = useSourcePolicy(ws);
  const updates = useUpdates(ws);
  const installs = useInstalls(ws);
  const sources = useSources(ws);
  const [act, setAct] = useState<Act>({ s: "idle" });
  const [fresh, setFresh] = useState<InstallReview | null>(null);

  const u = updates.data?.updates.find((x) => x.ref === name);
  const inst = installs.data?.installs.find((i) => i.ref === name);
  const src = sources.data?.sources.find((s) => s.id === inst?.source_id);
  const review = fresh ?? u?.review ?? null;
  const back = () => void navigate({ to: "/w/$ws/skills", params: { ws }, search: { state: "update" } });
  const refresh = () => {
    for (const k of SOURCE_AREAS) void qc.invalidateQueries({ queryKey: qk(ws, ...k) });
  };
  // skills.require_approval: a member can take an update, but it stays off until an admin approves it.
  const needsAdmin = pol.enterprise && pol.requireApproval && !pol.canManage;

  const take = async () => {
    if (!u) return;
    if (review && blockers(review).length && act.s !== "confirm") return setAct({ s: "confirm" });
    setAct({ s: "busy", what: "take" });
    try {
      await api(wsPath(ws, "/skill-updates/apply"), { body: { ref: u.ref } });
      toast.success(`Updated ${u.ref}${u.to.version !== u.from.version ? ` to v${u.to.version}` : ""}`, {
        description: needsAdmin ? "It's off until an admin approves this version. corev tells them if there's an alert for it; otherwise, let them know." : `Pinned to ${shortPin(u.to.pin)}. It stays on or off as it was.`,
      });
      refresh();
      back();
    } catch (e) {
      toast.error(`Couldn't update ${u.ref}`, { description: (e as Error).message });
      setAct({ s: "idle" });
    }
  };
  const keep = async () => {
    if (!u) return;
    setAct({ s: "busy", what: "keep" });
    try {
      await api(wsPath(ws, "/skill-updates/dismiss"), { body: { ref: u.ref } });
      toast.success(`Kept ${u.ref} at ${shortPin(u.from.pin)}`, { description: "corev tells you again when the source changes." });
      refresh();
      back();
    } catch (e) {
      toast.error(`Couldn't keep ${u.ref}`, { description: (e as Error).message });
      setAct({ s: "idle" });
    }
  };
  const rereview = async () => {
    setAct({ s: "busy", what: "review" });
    try {
      const r = await api<{ review: InstallReview }>(wsPath(ws, "/skill-installs/review"), { body: { ref: name, update: true } });
      setFresh(r.review);
    } catch (e) {
      toast.error("Couldn't review the update", { description: (e as Error).message });
    } finally {
      setAct({ s: "idle" });
    }
  };

  const loading = updates.isLoading || installs.isLoading;
  const error = updates.error ?? installs.error;
  const busy = act.s === "busy";
  const careful = !review || cautious(review);
  const fromV = u ? `v${u.from.version}` : "";
  const files = u ? u.changes.map((c) => ({ path: c.path, bytes: c.change === "removed" ? 0 : new Blob([c.after]).size })) : [];

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={`Review update: ${name}`} description="Read what changed. The update is checked like a new skill and replaces the pinned copy only when you take it." />
      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : error ? (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Couldn't load the update</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      ) : !u ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleArrowUp />
            </EmptyMedia>
            <EmptyTitle>No update to review</EmptyTitle>
            <EmptyDescription>{name} is up to date with its source, or the update was taken or kept already.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button asChild variant="outline">
              <Link to="/w/$ws/skills" params={{ ws }}>
                Back to Skills
              </Link>
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <>
          <Card>
            <CardContent className="space-y-5">
              <SkillSummary
                name={u.ref}
                version={u.to.version}
                fromVersion={u.from.version}
                source={{
                  label: inst?.source ?? inst?.kind ?? "import",
                  icon: src ? <SourceMark source={{ url: src.url, type: src.type }} tone="mono" className="size-3.5" /> : <FileArchive className="size-3.5 shrink-0" />,
                }}
                author={inst?.author ?? null}
                licence={inst?.licence ?? null}
                pin={u.to.pin}
              />
              {u.moved && (
                <Alert className="border-amber-500/30 bg-amber-500/5 dark:bg-amber-500/10">
                  <Tag className="text-amber-600 dark:text-amber-400" />
                  <AlertTitle>Tag {u.moved.tag} moved</AlertTitle>
                  <AlertDescription>
                    It pointed at <code className="font-mono text-xs">{shortPin(u.moved.was)}</code> when you installed {u.ref}; it now points at <code className="font-mono text-xs">{shortPin(u.moved.now)}</code>. Someone
                    rewrote the tag. {u.ref} stays on {shortPin(u.moved.was)} until you take the change.
                  </AlertDescription>
                </Alert>
              )}
              {review ? (
                <CheckStatus ws={ws} review={review} files={files} />
              ) : (
                <Alert>
                  <CircleAlert />
                  <AlertTitle>Not checked yet</AlertTitle>
                  <AlertDescription className="space-y-2">
                    <p>The daily check found this update but didn't review it.</p>
                    <Button size="sm" variant="outline" onClick={() => void rereview()} disabled={busy}>
                      {busy && act.what === "review" ? <Spinner /> : <RotateCcw />} Check it now
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <HardDrive className="mt-px size-3.5 shrink-0" />
                Checked from the copy corev saved when it found the update. The source isn't contacted again, so a review works while it's offline.
              </p>
              <Changes changes={u.changes} from={u.from.pin} to={u.to.pin} />
              {review && <Findings review={review} />}
            </CardContent>
          </Card>
          {can("skills.manage") && (
            <div className="sticky bottom-20 z-10 mt-4 flex flex-wrap items-center justify-end gap-2 rounded-xl border bg-background/95 p-3 shadow-lg backdrop-blur">
              <span className="hidden flex-1 items-center gap-1.5 text-xs text-muted-foreground sm:flex">
                {u.moved && <TriangleAlert className="size-3.5 text-amber-600 dark:text-amber-400" />}
                {review && blockers(review).length
                  ? `${blockers(review).length} critical findings`
                  : !review
                    ? "Not checked yet"
                    : review.model.state !== "done"
                      ? "Static checks only · model check skipped"
                      : u.moved
                        ? `Tag ${u.moved.tag} moved`
                        : careful
                          ? "Flagged"
                          : "Nothing flagged"}
              </span>
              {careful && <TakeButton primary={false} needsAdmin={needsAdmin} version={u.to.version} same={u.to.version === u.from.version} busy={busy && act.what === "take"} disabled={busy} onClick={() => void take()} />}
              <Button variant={careful ? "default" : "outline"} onClick={() => void keep()} disabled={busy}>
                {busy && act.what === "keep" ? <Spinner /> : null} Keep {u.from.version !== u.to.version ? fromV : shortPin(u.from.pin)}
              </Button>
              {!careful && <TakeButton primary needsAdmin={needsAdmin} version={u.to.version} same={u.to.version === u.from.version} busy={busy && act.what === "take"} disabled={busy} onClick={() => void take()} />}
            </div>
          )}
          <ConfirmTurnOn open={act.s === "confirm"} onOpenChange={(o) => !o && setAct({ s: "idle" })} name={u.ref} count={review ? blockers(review).length : 0} onConfirm={() => void take()} verb="Update" />
        </>
      )}
    </div>
  );
}

function TakeButton({ primary, needsAdmin, version, same, busy, disabled, onClick }: { primary: boolean; needsAdmin: boolean; version: number; same: boolean; busy: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <Button variant={primary ? "default" : "outline"} onClick={onClick} disabled={disabled}>
      {busy ? <Spinner /> : needsAdmin ? <UserCheck /> : <CircleArrowUp />} {same ? "Take the change" : `Update to v${version}`}
      {needsAdmin ? " for an admin" : ""}
    </Button>
  );
}
