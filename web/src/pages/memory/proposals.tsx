// Proposals: entries corev suggests from what people do in reviews, waiting for you to approve,
// edit and approve, or dismiss. Nothing goes into memory until you approve it.
import { Check, FileText, Inbox, Link2, Loader2, Pencil, ShieldCheck, X } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { ago, api, type MemoryProposal, wsPath } from "@/lib/client";
import { entryLabel, plural, sourceOf, useMemoryMutation } from "./lib";
import { Facets, MemoryMarkdown } from "./parts";

export function ProposalsSection({ ws, proposals, onEditApprove }: { ws: string; proposals: MemoryProposal[]; onEditApprove: (p: MemoryProposal) => void }) {
  const [dismissing, setDismissing] = useState<MemoryProposal | null>(null);
  return (
    <section aria-labelledby="mem-proposals" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Inbox className="size-4 text-muted-foreground" aria-hidden />
        <h2 id="mem-proposals" className="text-sm font-medium">
          Proposals
        </h2>
        <Badge variant="secondary" className="tabular-nums">
          {proposals.length}
        </Badge>
      </div>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        corev proposes entries from findings you accept or reject, repo profiles and Cori. Pull request text can't create one. Nothing goes into memory until you approve it.
      </p>
      <ul className="space-y-3">
        {proposals.map((p) => (
          <li key={p.id}>
            <ProposalCard ws={ws} p={p} onEdit={() => onEditApprove(p)} onDismiss={() => setDismissing(p)} />
          </li>
        ))}
      </ul>
      <DismissDialog ws={ws} proposal={dismissing} onClose={() => setDismissing(null)} />
    </section>
  );
}

function ProposalCard({ ws, p, onEdit, onDismiss }: { ws: string; p: MemoryProposal; onEdit: () => void; onDismiss: () => void }) {
  const src = sourceOf(p.source);
  const From = src.icon;
  const label = entryLabel(p.body, 40);
  const approve = useMemoryMutation(ws, "approve the proposal", () => api(wsPath(ws, `/memory/proposals/${encodeURIComponent(p.id)}/approve`), { body: {} }));

  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <From className="size-3.5 shrink-0" aria-hidden /> {src.label}
          </span>
          <span aria-hidden>·</span>
          <span>{ago(p.created)}</span>
          <span aria-hidden>·</span>
          <span className="inline-flex min-w-0 items-center gap-1">
            <FileText className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">Goes to {p.tab_name}</span>
          </span>
        </CardDescription>
        <CardAction>
          <Badge variant="outline" className="font-normal text-muted-foreground">
            Waiting
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
          <MemoryMarkdown body={p.body} />
        </div>
        <Facets paths={p.paths} languages={p.languages} tags={p.tags} />
        {(p.evidence.text || p.evidence.links.length > 0) && (
          <div className="space-y-1 text-xs">
            <p className="text-muted-foreground">Based on</p>
            {p.evidence.text && <p className="break-words whitespace-pre-line">{p.evidence.text}</p>}
            {p.evidence.links.length > 0 && (
              <ul className="flex flex-wrap gap-x-3 gap-y-1">
                {p.evidence.links.slice(0, 20).map((l) => (
                  <li key={l} className="inline-flex min-w-0 items-center gap-1">
                    <Link2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    {/^https?:\/\//.test(l) ? (
                      <a href={l} target="_blank" rel="noreferrer noopener" className="truncate font-mono underline-offset-4 hover:underline">
                        {l}
                      </a>
                    ) : (
                      <span className="truncate font-mono">{l}</span>
                    )}
                  </li>
                ))}
                {p.evidence.links.length > 20 && <li className="text-muted-foreground">and {plural(p.evidence.links.length - 20, "more")}</li>}
              </ul>
            )}
          </div>
        )}
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <Button
          size="sm"
          disabled={approve.isPending}
          aria-label={`Approve “${label}”`}
          onClick={() => approve.mutate(undefined, { onSuccess: () => toast.success(`Approved and added to ${p.tab_name}`, { description: "Reviews use it from the next run." }) })}
        >
          {approve.isPending ? <Loader2 className="animate-spin" /> : <Check />} Approve
        </Button>
        <Button size="sm" variant="outline" onClick={onEdit} aria-label={`Edit and approve “${label}”`}>
          <Pencil /> Edit and approve
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss} aria-label={`Dismiss “${label}”`}>
          <X /> Dismiss
        </Button>
      </CardFooter>
    </Card>
  );
}

function DismissDialog({ ws, proposal, onClose }: { ws: string; proposal: MemoryProposal | null; onClose: () => void }) {
  return (
    <Dialog open={!!proposal} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">{proposal && <DismissForm key={proposal.id} ws={ws} p={proposal} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function DismissForm({ ws, p, onClose }: { ws: string; p: MemoryProposal; onClose: () => void }) {
  const id = useId();
  const [reason, setReason] = useState("");
  const dismiss = useMemoryMutation(ws, "dismiss the proposal", () => api(wsPath(ws, `/memory/proposals/${encodeURIComponent(p.id)}/dismiss`), { body: reason.trim() ? { reason: reason.trim() } : {} }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    dismiss.mutate(undefined, {
      onSuccess: () => {
        toast.success("Dismissed the proposal", { description: "corev won't propose the same thing again." });
        onClose();
      },
    });
  };
  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Dismiss this proposal?</DialogTitle>
        <DialogDescription>“{entryLabel(p.body)}” stays out of memory, and corev won't propose it again.</DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor={`${id}-reason`}>Reason (optional)</FieldLabel>
        <Textarea id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Not true for this repo" className="min-h-20" />
        <FieldDescription>Kept in the audit log.</FieldDescription>
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={dismiss.isPending}>
          {dismiss.isPending ? <Loader2 className="animate-spin" /> : <X />} Dismiss proposal
        </Button>
      </DialogFooter>
    </form>
  );
}
