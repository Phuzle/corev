// One memory entry: the card in the list, and the dialog that adds, edits or approves one.
import { cn } from "cn";
import { Activity, CalendarCheck, CalendarClock, Check, FileText, Loader2, MoreHorizontal, Pencil, Plus, Ruler, Save, Trash2, TriangleAlert, X } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { toast } from "sonner";
import { CardCheck } from "@/components/data/collection";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api, type MemoryEntry, type MemoryProposal, type MemoryTab, wsPath } from "@/lib/client";
import { Facets, LangIcon, MemoryMarkdown, StaleBadge } from "./parts";
import {
  approxTokens,
  ENTRY_CHARS,
  entryLabel,
  fmtDate,
  fromDateInput,
  LANGUAGES,
  languageName,
  type Masked,
  maskedNote,
  plural,
  scopeName,
  sourceOf,
  type StaleEntry,
  toDateInput,
  useMemoryMutation,
  who,
} from "./lib";

// ── The card ──

export function EntryCard({
  entry: e,
  stale,
  onEdit,
  onDelete,
  onReviewed,
  selected,
  onSelect,
}: {
  entry: MemoryEntry;
  stale?: StaleEntry;
  onEdit: () => void;
  onDelete: () => void;
  onReviewed: () => void;
  /** With onSelect, shows a checkbox so the card can be picked like a table row. */
  selected?: boolean;
  onSelect?: (on: boolean) => void;
}) {
  const label = entryLabel(e.body, 40);
  const src = sourceOf(e.source);
  const SrcIcon = src.icon;
  const reasons = stale?.reasons ?? [];
  const due = reasons.includes("review_due");

  return (
    <Card id={`mem-${e.id}`} size="sm" className={cn("scroll-mt-24", selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {onSelect && <CardCheck checked={!!selected} onChange={onSelect} label={label} className="mr-1" />}
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <SrcIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{e.source === "person" ? `Written by ${who(e.author)}` : `${src.label} · approved by ${who(e.author)}`}</span>
          </span>
          <span aria-hidden>·</span>
          <span>{fmtDate(e.created)}</span>
          {reasons.map((r) => (
            <StaleBadge key={r} reason={r} />
          ))}
        </div>
        <CardAction className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Edit ${label}`} onClick={onEdit}>
                <Pencil />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Edit</TooltipContent>
          </Tooltip>
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${label}`}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>More actions</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onSelect={onEdit}>
                <Pencil /> Edit
              </DropdownMenuItem>
              {due && (
                <DropdownMenuItem onSelect={onReviewed}>
                  <CalendarCheck /> Mark reviewed
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2 /> Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-3">
        {stale && (
          <Alert className="border-amber-500/30 bg-amber-500/10">
            <TriangleAlert className="text-amber-700 dark:text-amber-400" />
            <AlertDescription className="text-amber-800 dark:text-amber-300">
              <p>
                {[
                  reasons.includes("paths_gone") && `No file matches ${stale.dead_paths.join(", ")} any more, so it can't match a change.`,
                  reasons.includes("unused") && "No review has used it in 90 days.",
                  due && e.review_by !== null && `Its review date, ${fmtDate(e.review_by)}, has passed.`,
                ]
                  .filter(Boolean)
                  .join(" ")}{" "}
                {due ? "If it's still true, mark it reviewed to check it again in 90 days." : "Keep it if it's still true, or delete it."}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {due && (
                  <Button size="xs" variant="outline" onClick={onReviewed}>
                    <CalendarCheck /> Mark reviewed
                  </Button>
                )}
                <Button size="xs" variant="outline" onClick={onEdit}>
                  <Pencil /> Edit
                </Button>
                <Button size="xs" variant="outline" onClick={onDelete}>
                  <Trash2 /> Delete
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}
        <MemoryMarkdown body={e.body} />
        <Facets paths={e.paths} languages={e.languages} tags={e.tags} />
      </CardContent>

      <CardFooter className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Activity className="size-3.5 shrink-0" aria-hidden />
          {e.use_count === 0 ? "Not used yet" : `Used ${plural(e.use_count, "time")}${e.last_used ? ` · last ${ago(e.last_used)}` : ""}`}
        </span>
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <Ruler className="size-3.5 shrink-0" aria-hidden />
          About {plural(approxTokens(e.body), "token")}
        </span>
        {e.review_by !== null && !due && (
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock className="size-3.5 shrink-0" aria-hidden />
            Review by {fmtDate(e.review_by)}
          </span>
        )}
        {e.updated !== e.created && <span>Edited {ago(e.updated)}</span>}
      </CardFooter>
    </Card>
  );
}

// ── The dialog ──

export type EntryDialogState = { kind: "new"; tab?: string } | { kind: "edit"; entry: MemoryEntry } | { kind: "approve"; proposal: MemoryProposal } | null;

interface Draft {
  /** A tab id, or `new:<name>` for a tab the approval creates. */
  tab: string;
  body: string;
  paths: string[];
  languages: string[];
  tags: string[];
  /** yyyy-mm-dd or "". */
  reviewBy: string;
}

export function EntryDialog({ ws, scope, tabs, state, onClose }: { ws: string; scope: string; tabs: MemoryTab[]; state: EntryDialogState; onClose: () => void }) {
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-2xl">
        {/* Remount per opening so the form starts from the right values. */}
        {state && <EntryForm key={state.kind === "edit" ? state.entry.id : state.kind === "approve" ? state.proposal.id : "new"} ws={ws} scope={scope} tabs={tabs} state={state} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function initialDraft(state: NonNullable<EntryDialogState>, tabs: MemoryTab[]): Draft {
  if (state.kind === "edit") {
    const e = state.entry;
    return { tab: e.tab, body: e.body, paths: e.paths, languages: e.languages, tags: e.tags, reviewBy: toDateInput(e.review_by) };
  }
  if (state.kind === "approve") {
    const p = state.proposal;
    const same = tabs.find((t) => t.name.toLowerCase() === p.tab_name.toLowerCase());
    return { tab: same?.id ?? `new:${p.tab_name}`, body: p.body, paths: p.paths, languages: p.languages, tags: p.tags, reviewBy: "" };
  }
  return { tab: state.tab ?? tabs[0]?.id ?? "", body: "", paths: [], languages: [], tags: [], reviewBy: "" };
}

function EntryForm({ ws, scope, tabs, state, onClose }: { ws: string; scope: string; tabs: MemoryTab[]; state: NonNullable<EntryDialogState>; onClose: () => void }) {
  const id = useId();
  const [d, setD] = useState<Draft>(() => initialDraft(state, tabs));
  const [touched, setTouched] = useState(false);
  const body = d.body.trim();
  const bodyError = !body ? "Write the note." : body.length > ENTRY_CHARS ? `The note is ${body.length.toLocaleString()} characters; the limit is ${ENTRY_CHARS.toLocaleString()}. Split it into smaller entries.` : undefined;
  const tabError = !d.tab ? "Pick a tab." : undefined;
  const newTabName = d.tab.startsWith("new:") ? d.tab.slice(4) : undefined;
  const tabName = newTabName ?? tabs.find((t) => t.id === d.tab)?.name ?? "";

  const fields = { body: d.body, paths: d.paths, languages: d.languages, tags: d.tags, review_by: fromDateInput(d.reviewBy) };
  const save = useMemoryMutation(ws, state.kind === "approve" ? "approve the proposal" : "save the entry", () => {
    if (state.kind === "edit") return api<{ masked: Masked }>(wsPath(ws, `/memory/entries/${encodeURIComponent(state.entry.id)}`), { method: "PATCH", body: { tab: d.tab, ...fields } });
    if (state.kind === "approve")
      return api<{ masked: Masked }>(wsPath(ws, `/memory/proposals/${encodeURIComponent(state.proposal.id)}/approve`), { body: { ...(newTabName ? { tab_name: newTabName } : { tab: d.tab }), ...fields } });
    return api<{ masked: Masked }>(wsPath(ws, "/memory/entries"), { body: { tab: d.tab, ...fields } });
  });

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    setTouched(true);
    if (bodyError || tabError) return;
    save.mutate(undefined, {
      onSuccess: (out) => {
        const done = state.kind === "edit" ? "Saved the entry" : state.kind === "approve" ? `Approved and added to ${tabName}` : `Added to ${tabName}`;
        toast.success(done, { description: [maskedNote(out.masked), "Reviews use it from the next run."].filter(Boolean).join(" ") });
        onClose();
      },
    });
  };

  const title = state.kind === "edit" ? "Edit entry" : state.kind === "approve" ? "Edit and approve" : "New entry";
  // An approval can create the tab the proposal names when the scope has none by that name.
  const suggested = state.kind === "approve" && !tabs.some((t) => t.name.toLowerCase() === state.proposal.tab_name.toLowerCase()) ? state.proposal.tab_name : undefined;
  const tabOptions = suggested ? [...tabs, { id: `new:${suggested}`, name: suggested, scope, position: tabs.length }] : tabs;

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-col gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Reviews in {scopeName(scope)} whose changes match the paths and languages read it from the next run.</DialogDescription>
      </DialogHeader>

      <div className="-mx-4 min-h-0 overflow-y-auto px-4 py-1">
        <FieldGroup className="gap-5">
          <Field data-invalid={(touched && !!tabError) || undefined}>
            <FieldLabel htmlFor={`${id}-tab`}>Tab</FieldLabel>
            <Select value={d.tab} onValueChange={(tab) => setD({ ...d, tab })}>
              <SelectTrigger id={`${id}-tab`} className="w-full min-w-0 sm:w-72" aria-invalid={(touched && !!tabError) || undefined}>
                <SelectValue placeholder="Pick a tab" />
              </SelectTrigger>
              <SelectContent>
                {tabOptions.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.id.startsWith("new:") ? <Plus /> : <FileText />} {t.id.startsWith("new:") ? `New tab: ${t.name}` : t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {touched && tabError && <FieldError>{tabError}</FieldError>}
          </Field>

          <Field data-invalid={(touched && !!bodyError) || undefined}>
            <Tabs defaultValue="write">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <FieldLabel htmlFor={`${id}-body`}>Note</FieldLabel>
                <TabsList>
                  <TabsTrigger value="write">
                    <Pencil /> Write
                  </TabsTrigger>
                  <TabsTrigger value="preview">
                    <FileText /> Preview
                  </TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="write">
                <Textarea
                  id={`${id}-body`}
                  value={d.body}
                  onChange={(e) => setD({ ...d, body: e.target.value })}
                  spellCheck={false}
                  required
                  placeholder="Throw AppError subclasses from src/errors.ts, never a bare Error."
                  aria-invalid={(touched && !!bodyError) || undefined}
                  aria-describedby={`${id}-body-desc`}
                  className="min-h-40 font-mono text-xs leading-relaxed md:text-xs"
                />
              </TabsContent>
              <TabsContent value="preview">
                <div className="min-h-40 rounded-lg border px-3 py-2">{body ? <MemoryMarkdown body={d.body} /> : <p className="text-sm text-muted-foreground">Nothing to preview yet.</p>}</div>
              </TabsContent>
            </Tabs>
            <FieldDescription id={`${id}-body-desc`}>
              Markdown, {body.length.toLocaleString()} of {ENTRY_CHARS.toLocaleString()} characters, about {plural(approxTokens(body), "token")}. Keep it short: every matching review reads it. Secrets are
              masked on save.
            </FieldDescription>
            {touched && bodyError && <FieldError>{bodyError}</FieldError>}
          </Field>

          <div className="grid gap-5 sm:grid-cols-2">
            <Chips label="Paths" value={d.paths} onChange={(paths) => setD({ ...d, paths })} placeholder="src/webhooks/**" description="Globs. Empty matches every path." mono />
            <Chips label="Tags" value={d.tags} onChange={(tags) => setD({ ...d, tags })} placeholder="errors" description="For finding entries; reviews don't use them." />
          </div>

          <Field>
            <FieldLabel id={`${id}-langs`}>Languages</FieldLabel>
            <ToggleGroup type="multiple" variant="outline" size="sm" spacing={1} value={d.languages} onValueChange={(languages) => setD({ ...d, languages })} className="flex-wrap" aria-labelledby={`${id}-langs`} aria-describedby={`${id}-langs-desc`}>
              {LANGUAGES.map((l) => (
                <ToggleGroupItem key={l} value={l} className="gap-1.5">
                  <LangIcon id={l} /> {languageName(l)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <FieldDescription id={`${id}-langs-desc`}>None picked matches every language.</FieldDescription>
          </Field>

          <Field className="sm:max-w-56">
            <FieldLabel htmlFor={`${id}-review`}>Review by (optional)</FieldLabel>
            <Input id={`${id}-review`} type="date" value={d.reviewBy} onChange={(e) => setD({ ...d, reviewBy: e.target.value })} />
            <FieldDescription>corev flags it as due after this date.</FieldDescription>
          </Field>
        </FieldGroup>
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          <X /> Cancel
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? <Loader2 className="animate-spin" /> : state.kind === "approve" ? <Check /> : state.kind === "new" ? <Plus /> : <Save />}
          {state.kind === "approve" ? "Approve" : state.kind === "new" ? "Add entry" : "Save entry"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A list of short strings: type one, press Enter or the + button. Leaving the field adds it too. */
function Chips({ label, value, onChange, placeholder, description, mono }: { label: string; value: string[]; onChange: (v: string[]) => void; placeholder: string; description: string; mono?: boolean }) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft("");
  };
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={label}>
          {value.map((v) => (
            <li key={v} className={cn("flex max-w-full items-center gap-0.5 rounded-4xl bg-secondary py-0.5 pr-0.5 pl-2.5 text-xs font-medium text-secondary-foreground", mono && "font-mono")}>
              <span className="truncate">{v}</span>
              <Button type="button" variant="ghost" size="icon-xs" className="rounded-full" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <InputGroup>
        <InputGroupInput
          id={id}
          placeholder={placeholder}
          value={draft}
          className={cn(mono && "font-mono text-xs")}
          aria-describedby={`${id}-desc`}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton onClick={add} aria-label={`Add to ${label.toLowerCase()}`}>
            <Plus />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <FieldDescription id={`${id}-desc`}>{description}</FieldDescription>
    </Field>
  );
}
