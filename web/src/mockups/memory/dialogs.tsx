// Dialogs for the memory browser: new or rename tab, delete tab, delete entry, import .corev/memory/*.md.
import { cn } from "cn";
import { FileText, FolderPlus, Import, Pencil, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Edition } from "../data";
import { Code } from "../kit";
import { type MemEntry, type MemScope, type MemTab, repoMemoryFiles, type TabIconId } from "./data";
import { Inline, TabIcon } from "./parts";
import { fmtTokens, plural, tabIcons } from "./lib";

// ── New tab / rename tab ──

export type TabDialogState = { mode: "add" } | { mode: "rename"; tab: MemTab } | null;

export function TabDialog({ state, scope, tabs, onClose, onSubmit }: { state: TabDialogState; scope: MemScope; tabs: MemTab[]; onClose: () => void; onSubmit: (name: string, icon: TabIconId) => void }) {
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {/* Remount the form for each opening so it starts from the right values. */}
        {state && <TabForm key={state.mode === "rename" ? state.tab.id : "add"} state={state} scope={scope} tabs={tabs} onClose={onClose} onSubmit={onSubmit} />}
      </DialogContent>
    </Dialog>
  );
}

function TabForm({ state, scope, tabs, onClose, onSubmit }: { state: NonNullable<TabDialogState>; scope: MemScope; tabs: MemTab[]; onClose: () => void; onSubmit: (name: string, icon: TabIconId) => void }) {
  const editing = state.mode === "rename" ? state.tab : undefined;
  const [name, setName] = useState(editing?.name ?? "");
  const [icon, setIcon] = useState<TabIconId>(editing?.icon ?? "notes");
  const [touched, setTouched] = useState(false);
  const trimmed = name.trim();
  const taken = tabs.some((t) => t.id !== editing?.id && t.name.toLowerCase() === trimmed.toLowerCase());
  const error = !trimmed ? "Give the tab a name." : taken ? `${scope.name} already has a tab called ${trimmed}.` : undefined;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (error) return;
    onSubmit(trimmed, icon);
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{editing ? `Rename ${editing.name}` : "New tab"}</DialogTitle>
        <DialogDescription>Tabs group the entries in {scope.name}. Name them after how your team thinks: Architecture, Conventions, Glossary.</DialogDescription>
      </DialogHeader>
      <FieldGroup className="gap-4">
        <Field data-invalid={(touched && !!error) || undefined}>
          <FieldLabel htmlFor="mem-tab-name">Name</FieldLabel>
          <Input id="mem-tab-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Accepted exceptions" autoFocus aria-invalid={(touched && !!error) || undefined} />
          {touched && error && <FieldError>{error}</FieldError>}
        </Field>
        <Field>
          <FieldLabel id="mem-tab-icon-label">Icon</FieldLabel>
          <ToggleGroup type="single" variant="outline" size="sm" value={icon} onValueChange={(v) => v && setIcon(v as TabIconId)} className="flex-wrap" aria-labelledby="mem-tab-icon-label">
            {(Object.keys(tabIcons) as TabIconId[]).map((k) => (
              <Tooltip key={k}>
                <TooltipTrigger asChild>
                  <ToggleGroupItem value={k} aria-label={tabIcons[k].label}>
                    <TabIcon icon={k} />
                  </ToggleGroupItem>
                </TooltipTrigger>
                <TooltipContent>{tabIcons[k].label}</TooltipContent>
              </Tooltip>
            ))}
          </ToggleGroup>
          <FieldDescription>Shown next to the tab's name.</FieldDescription>
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit">{editing ? <Pencil /> : <FolderPlus />} {editing ? "Rename tab" : "Create tab"}</Button>
      </DialogFooter>
    </form>
  );
}

// ── Delete tab ──

export function DeleteTabDialog({
  tab,
  tabs,
  entries,
  edition,
  onClose,
  onConfirm,
}: {
  tab: MemTab | null;
  tabs: MemTab[];
  entries: MemEntry[];
  edition: Edition;
  onClose: () => void;
  /** `moveTo` is a tab id, or "" to delete the entries too. */
  onConfirm: (moveTo: string) => void;
}) {
  const others = tab ? tabs.filter((t) => t.id !== tab.id) : [];
  const inTab = tab ? entries.filter((e) => e.tab === tab.id) : [];
  const [choice, setChoice] = useState<string | null>(null);
  const moveTo = choice ?? others[0]?.id ?? "";

  return (
    <AlertDialog
      open={!!tab}
      onOpenChange={(o) => {
        if (!o) {
          setChoice(null);
          onClose();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive dark:bg-destructive/20">
            <Trash2 />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete the {tab?.name} tab?</AlertDialogTitle>
          <AlertDialogDescription>
            {inTab.length === 0
              ? "It has no entries. Nothing else changes."
              : `It has ${plural(inTab.length, "entry", "entries")}. ${moveTo ? "Move them to another tab, or delete them with it." : "They're deleted with it, and reviews stop using them from the next run."}`}
            {edition === "enterprise" && " The audit log keeps a copy."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {inTab.length > 0 && others.length > 0 && (
          <Field>
            <FieldLabel htmlFor="mem-del-tab-move">Its {plural(inTab.length, "entry", "entries")}</FieldLabel>
            <Select value={moveTo || "delete"} onValueChange={(v) => setChoice(v === "delete" ? "" : v)}>
              <SelectTrigger id="mem-del-tab-move" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {others.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    <TabIcon icon={t.icon} /> Move to {t.name}
                  </SelectItem>
                ))}
                <SelectItem value="delete">
                  <Trash2 /> Delete them too
                </SelectItem>
              </SelectContent>
            </Select>
          </Field>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              onConfirm(moveTo);
              setChoice(null);
            }}
          >
            <Trash2 /> Delete tab
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ── Delete entry ──

export function DeleteEntryDialog({ entry, scope, tab, edition, onClose, onConfirm }: { entry: MemEntry | null; scope: MemScope; tab?: MemTab; edition: Edition; onClose: () => void; onConfirm: () => void }) {
  return (
    <AlertDialog open={!!entry} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive dark:bg-destructive/20">
            <Trash2 />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete this entry?</AlertDialogTitle>
          <AlertDialogDescription>
            {entry && <Inline text={entry.title} />} is removed from {scope.name}
            {tab ? ` › ${tab.name}` : ""}. Reviews stop using it from the next run; findings that used it keep the link but show it as deleted.
            {edition === "enterprise" && " The audit log keeps a copy."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            <Trash2 /> Delete entry
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ── Import .corev/memory/*.md ──

export function ImportDialog({ open, scope, importedPaths, onClose, onImport }: { open: boolean; scope: MemScope; importedPaths: string[]; onClose: () => void; onImport: (paths: string[]) => void }) {
  const files = (repoMemoryFiles[scope.id] ?? []).filter((f) => !importedPaths.includes(f.path));
  const [unchecked, setUnchecked] = useState<string[]>([]);
  const picked = files.filter((f) => !unchecked.includes(f.path));
  const entryCount = picked.reduce((n, f) => n + f.entries.length, 0);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setUnchecked([]);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import from the repo</DialogTitle>
          <DialogDescription>
            corev reads <Code>.corev/memory/*.md</Code> from the base branch of {scope.name} only, so a pull request can't change what reviews of it read. Each file becomes a tab and each <Code>##</Code> heading an entry.
          </DialogDescription>
        </DialogHeader>

        {files.length > 0 ? (
          <ul className="divide-y rounded-lg border">
            {files.map((f) => {
              const id = `mem-import-${f.path}`;
              const tokens = f.entries.reduce((n, e) => n + e.tokens, 0);
              return (
                <li key={f.path} className="flex items-start gap-3 px-3 py-2.5">
                  <Checkbox
                    id={id}
                    className="mt-0.5"
                    checked={!unchecked.includes(f.path)}
                    onCheckedChange={(c) => setUnchecked(c ? unchecked.filter((p) => p !== f.path) : [...unchecked, f.path])}
                  />
                  <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
                    <span className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
                      <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="truncate">{f.path}</span>
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <TabIcon icon={f.icon} className="size-3.5" /> Tab {f.tab}
                      </span>
                      <span>{plural(f.entries.length, "entry", "entries")}</span>
                      <span className="tabular-nums">{fmtTokens(tokens)} tokens</span>
                      <span>
                        main at <span className="font-mono">{f.sha}</span>
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="space-y-2 rounded-lg border border-dashed p-3 text-sm">
            <p className="text-muted-foreground">
              {importedPaths.length > 0
                ? `No new files on main. corev already reads ${plural(importedPaths.length, "file")} from ${scope.name}.`
                : `There's no .corev/memory/ folder on main of ${scope.name}. Add one in a pull request; corev reads it once it's merged.`}
            </p>
            <pre className="overflow-x-auto rounded-md bg-muted/50 p-2.5 font-mono text-xs leading-relaxed">{`# .corev/memory/conventions.md
## Error handling
Throw AppError subclasses from src/errors.ts.

## Feature flags
Read flags with flags.isOn(name, ctx).`}</pre>
          </div>
        )}

        <p className={cn("text-xs text-muted-foreground", files.length === 0 && "hidden")}>Imported entries are read-only here: edit the files in the repo. corev reads them again whenever main changes.</p>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {files.length > 0 ? "Cancel" : "Close"}
          </Button>
          {files.length > 0 && (
            <Button
              disabled={picked.length === 0}
              onClick={() => {
                onImport(picked.map((f) => f.path));
                setUnchecked([]);
              }}
            >
              <Import /> Import {plural(picked.length, "file")} ({plural(entryCount, "entry", "entries")})
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
