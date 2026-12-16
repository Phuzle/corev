// Dialogs of the pull request pages: a new PR group, editing one, and the confirm step
// before deleting groups or starting a bundle review.
import type { PrView } from "@shared/prs";
import { useNavigate } from "@tanstack/react-router";
import { FolderPlus, Save } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { splitRefs, useGroupActions } from "./lib";

/** New PR group. Opened with the PRs it starts from (an empty list: start from nothing). */
export function NewGroupDialog({ ws, prs, onOpenChange }: { ws: string; prs: PrView[] | null; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={!!prs} onOpenChange={onOpenChange}>
      <DialogContent>{prs && <NewGroupForm ws={ws} prs={prs} close={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function NewGroupForm({ ws, prs, close }: { ws: string; prs: PrView[]; close: () => void }) {
  const actions = useGroupActions(ws);
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [refs, setRefs] = useState(() => prs.map((p) => p.ref).join("\n"));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError("Name the group");
    setBusy(true);
    setError(null);
    try {
      const g = await actions.create({ name: name.trim(), description: description.trim(), prs: splitRefs(refs) });
      close();
      toast.success(`Created ${g.name}`, {
        description: `${g.prs.length + g.missing.length} PRs`,
        action: { label: "Open", onClick: () => void navigate({ to: "/w/$ws/pr-groups/$id", params: { ws, id: g.id } }) },
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>New PR group</DialogTitle>
        <DialogDescription>Name the change, then list the PRs that make it up. You can add more later from any list.</DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="g-name">Name</FieldLabel>
        <Input id="g-name" autoFocus placeholder="Notification digests" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      </Field>
      <Field>
        <FieldLabel htmlFor="g-desc">Description</FieldLabel>
        <Input id="g-desc" placeholder="Optional" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
      </Field>
      <Field data-invalid={!!error || undefined}>
        <FieldLabel htmlFor="g-prs">Pull requests</FieldLabel>
        <Textarea
          id="g-prs"
          rows={4}
          placeholder={"acme/api#1184\nhttps://gitlab.com/acme/docs/-/merge_requests/77"}
          className="font-mono text-xs"
          value={refs}
          onChange={(e) => setRefs(e.target.value)}
          aria-invalid={!!error}
        />
        {error ? <FieldError>{error}</FieldError> : <FieldDescription>owner/repo#123 or links, one per line, on any connected host. Merged and closed PRs can be added too.</FieldDescription>}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !name.trim()}>
          {busy ? <Spinner /> : <FolderPlus />} Create group
        </Button>
      </DialogFooter>
    </form>
  );
}

type Editable = { id: string; name: string; description: string };

export function EditGroupDialog({ ws, group, open, onOpenChange }: { ws: string; group: Editable; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>{open && <EditGroupForm ws={ws} group={group} close={() => onOpenChange(false)} />}</DialogContent>
    </Dialog>
  );
}

function EditGroupForm({ ws, group, close }: { ws: string; group: Editable; close: () => void }) {
  const actions = useGroupActions(ws);
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    await actions.edit(group.id, { name: name.trim(), description: description.trim() });
    setBusy(false);
    close();
  };
  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>Edit {group.name}</DialogTitle>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor="ge-name">Name</FieldLabel>
        <Input id="ge-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
      </Field>
      <Field>
        <FieldLabel htmlFor="ge-desc">Description</FieldLabel>
        <Textarea id="ge-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !name.trim()}>
          {busy ? <Spinner /> : <Save />} Save
        </Button>
      </DialogFooter>
    </form>
  );
}

/** The confirm step before an action that is hard to take back or that spends tokens. */
export function Confirm({
  open,
  onOpenChange,
  title,
  children,
  action,
  destructive,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  action: ReactNode;
  destructive?: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">{children}</div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? "destructive" : "default"} onClick={onConfirm}>
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
