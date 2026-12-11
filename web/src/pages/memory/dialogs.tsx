// Dialogs for the memory page: new or rename tab, delete tab, delete entry, add a repo scope.
import { FolderPlus, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { HostIcon } from "@/components/kit";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, type MemoryEntry, type MemoryTab, wsPath } from "@/lib/client";
import { entryLabel, HOSTS, plural, REPO_KEY_RE, scopeName, TAB_NAME_CHARS, useMemoryMutation } from "./lib";

// ── New tab / rename tab ──

export type TabDialogState = { mode: "add" } | { mode: "rename"; tab: MemoryTab } | null;

export function TabDialog({ ws, scope, tabs, state, onClose, onCreated }: { ws: string; scope: string; tabs: MemoryTab[]; state: TabDialogState; onClose: () => void; onCreated: (tab: MemoryTab) => void }) {
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {state && <TabForm key={state.mode === "rename" ? state.tab.id : "add"} ws={ws} scope={scope} tabs={tabs} state={state} onClose={onClose} onCreated={onCreated} />}
      </DialogContent>
    </Dialog>
  );
}

function TabForm({ ws, scope, tabs, state, onClose, onCreated }: { ws: string; scope: string; tabs: MemoryTab[]; state: NonNullable<TabDialogState>; onClose: () => void; onCreated: (tab: MemoryTab) => void }) {
  const id = useId();
  const editing = state.mode === "rename" ? state.tab : undefined;
  const [name, setName] = useState(editing?.name ?? "");
  const [touched, setTouched] = useState(false);
  const trimmed = name.trim();
  const taken = tabs.some((t) => t.id !== editing?.id && t.name.toLowerCase() === trimmed.toLowerCase());
  const error = !trimmed
    ? "Give the tab a name."
    : trimmed.length > TAB_NAME_CHARS
      ? `Keep the name to ${TAB_NAME_CHARS} characters.`
      : /[<>"]/.test(trimmed) || [...trimmed].some((c) => c.charCodeAt(0) < 32)
        ? 'Leave out <, > and ".'
        : taken
          ? `${scopeName(scope)} already has a tab called ${trimmed}.`
          : undefined;

  const save = useMemoryMutation(ws, editing ? "rename the tab" : "create the tab", () =>
    editing
      ? api<MemoryTab>(wsPath(ws, `/memory/tabs/${encodeURIComponent(editing.id)}`), { method: "PATCH", body: { name: trimmed } })
      : api<MemoryTab>(wsPath(ws, "/memory/tabs"), { body: { scope, name: trimmed } }),
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (error) return;
    save.mutate(undefined, {
      onSuccess: (tab) => {
        toast.success(editing ? `Renamed ${editing.name} to ${tab.name}` : `Created the ${tab.name} tab`);
        if (!editing) onCreated(tab);
        onClose();
      },
    });
  };

  const invalid = (touched && !!error) || undefined;
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{editing ? `Rename ${editing.name}` : "New tab"}</DialogTitle>
        <DialogDescription>Tabs group the entries in {scopeName(scope)}: Architecture, Conventions, Glossary.</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <Field data-invalid={invalid}>
          <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
          <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} placeholder="Accepted exceptions" autoFocus required maxLength={TAB_NAME_CHARS + 10} aria-invalid={invalid} aria-describedby={invalid && `${id}-err`} />
          {touched && error && <FieldError id={`${id}-err`}>{error}</FieldError>}
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? <Loader2 className="animate-spin" /> : editing ? <Pencil /> : <FolderPlus />} {editing ? "Rename tab" : "Create tab"}
        </Button>
      </DialogFooter>
    </form>
  );
}

// ── Delete tab ──

export function DeleteTabDialog({ ws, tab, tabs, entries, onClose, onDeleted }: { ws: string; tab: MemoryTab | null; tabs: MemoryTab[]; entries: MemoryEntry[]; onClose: () => void; onDeleted: () => void }) {
  const id = useId();
  const others = tab ? tabs.filter((t) => t.id !== tab.id) : [];
  const inTab = tab ? entries.filter((e) => e.tab === tab.id) : [];
  const [choice, setChoice] = useState<string | null>(null);
  const moveTo = choice ?? others[0]?.id ?? "";
  const target = others.find((t) => t.id === moveTo);

  const del = useMemoryMutation(ws, "delete the tab", async () => {
    if (!tab) return;
    // Moves go one entry at a time; the tab is only deleted once all of them moved.
    if (target) for (const e of inTab) await api(wsPath(ws, `/memory/entries/${encodeURIComponent(e.id)}`), { method: "PATCH", body: { tab: target.id } });
    await api(wsPath(ws, `/memory/tabs/${encodeURIComponent(tab.id)}${inTab.length && !target ? "?entries=1" : ""}`), { method: "DELETE" });
  });

  const close = () => {
    setChoice(null);
    onClose();
  };

  return (
    <AlertDialog open={!!tab} onOpenChange={(o) => !o && !del.isPending && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive dark:bg-destructive/20">
            <Trash2 />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete the {tab?.name} tab?</AlertDialogTitle>
          <AlertDialogDescription>
            {inTab.length === 0
              ? "It has no entries. Nothing else changes."
              : target
                ? `It has ${plural(inTab.length, "entry", "entries")}. Move them to another tab, or delete them with it.`
                : `Its ${plural(inTab.length, "entry", "entries")} are deleted with it, and reviews stop using them from the next run. This can't be undone.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {inTab.length > 0 && others.length > 0 && (
          <Field>
            <FieldLabel htmlFor={`${id}-move`}>Its {plural(inTab.length, "entry", "entries")}</FieldLabel>
            <Select value={moveTo || "delete"} onValueChange={(v) => setChoice(v === "delete" ? "" : v)}>
              <SelectTrigger id={`${id}-move`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {others.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    Move to {t.name}
                  </SelectItem>
                ))}
                <SelectItem value="delete">Delete them too</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={del.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={del.isPending}
            onClick={(e) => {
              e.preventDefault();
              const name = tab?.name;
              del.mutate(undefined, {
                onSuccess: () => {
                  toast.success(`Deleted the ${name} tab`, {
                    description: inTab.length === 0 ? undefined : target ? `Moved ${plural(inTab.length, "entry", "entries")} to ${target.name}.` : `Deleted ${plural(inTab.length, "entry", "entries")} with it.`,
                  });
                  close();
                  onDeleted();
                },
              });
            }}
          >
            {del.isPending ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete tab
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ── Delete entry ──

export function DeleteEntryDialog({ ws, entry, onClose, onDeleted }: { ws: string; entry: MemoryEntry | null; onClose: () => void; onDeleted: () => void }) {
  const del = useMemoryMutation(ws, "delete the entry", (e: MemoryEntry) => api(wsPath(ws, `/memory/entries/${encodeURIComponent(e.id)}`), { method: "DELETE" }));
  // The menu that opened this dialog went with the entry, so focus goes where the page says.
  const deleted = useRef(false);
  return (
    <AlertDialog open={!!entry} onOpenChange={(o) => !o && !del.isPending && onClose()}>
      <AlertDialogContent onCloseAutoFocus={(e) => {
          if (!deleted.current) return;
          deleted.current = false;
          e.preventDefault();
          onDeleted();
        }}>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive dark:bg-destructive/20">
            <Trash2 />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete this entry?</AlertDialogTitle>
          <AlertDialogDescription>
            “{entry && entryLabel(entry.body)}” is removed from {entry && `${scopeName(entry.scope)} › ${entry.tab_name}`}. Reviews stop using it from the next run. This can't be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={del.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={del.isPending}
            onClick={(e) => {
              e.preventDefault();
              if (!entry) return;
              del.mutate(entry, {
                onSuccess: () => {
                  toast.success("Deleted the entry", { description: "Reviews stop using it from the next run." });
                  deleted.current = true;
                  onClose();
                },
              });
            }}
          >
            {del.isPending ? <Loader2 className="animate-spin" /> : <Trash2 />} Delete entry
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ── Add a repo scope ──

export function AddRepoDialog({ open, onClose, onAdd }: { open: boolean; onClose: () => void; onAdd: (scope: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">{open && <AddRepoForm onClose={onClose} onAdd={onAdd} />}</DialogContent>
    </Dialog>
  );
}

function AddRepoForm({ onClose, onAdd }: { onClose: () => void; onAdd: (scope: string) => void }) {
  const id = useId();
  const [host, setHost] = useState<string>("github");
  const [repo, setRepo] = useState("");
  const [touched, setTouched] = useState(false);
  const key = repo.trim().replace(/^\/+|\/+$/g, "");
  const error = !key ? "Enter the repo, like acme/payments." : !key.includes("/") || !REPO_KEY_RE.test(key) ? "Use the repo's path on its host, like acme/payments, without spaces." : undefined;
  const invalid = (touched && !!error) || undefined;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (error) return;
    onAdd(`repo:${host}:${key}`);
  };

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Open a repo's memory</DialogTitle>
        <DialogDescription>Reviews of a pull request in this repo read its memory after the workspace's. Nothing is saved until you add a tab or an entry.</DialogDescription>
      </DialogHeader>
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor={`${id}-host`}>Git host</FieldLabel>
          <Select value={host} onValueChange={setHost}>
            <SelectTrigger id={`${id}-host`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HOSTS.map((h) => (
                <SelectItem key={h.id} value={h.id}>
                  <HostIcon host={h.id} /> {h.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field data-invalid={invalid}>
          <FieldLabel htmlFor={`${id}-repo`}>Repo</FieldLabel>
          <Input id={`${id}-repo`} value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="acme/payments" className="font-mono" autoFocus required aria-invalid={invalid} aria-describedby={`${id}-desc`} />
          <FieldDescription id={`${id}-desc`}>As it appears in pull request links: owner/repo, or group/subgroup/project on GitLab.</FieldDescription>
          {touched && error && <FieldError>{error}</FieldError>}
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit">
          <Plus /> Open memory
        </Button>
      </DialogFooter>
    </form>
  );
}
