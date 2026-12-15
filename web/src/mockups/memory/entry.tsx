// One memory entry: the rendered note with its facets, source and usage, an edit mode,
// actions (edit, move to tab, mark reviewed, delete) and, in Enterprise, its history.
import { cn } from "cn";
import {
  Activity,
  CalendarCheck,
  CalendarClock,
  ChevronDown,
  ExternalLink,
  FileClock,
  FileText,
  Folder,
  FolderInput,
  Link2,
  MoreHorizontal,
  Pencil,
  Plus,
  Ruler,
  Save,
  Tag,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { CardCheck } from "@/components/data/collection";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type Edition, hostMeta } from "../data";
import { HostIcon } from "../kit";
import { useNav } from "../lib/nav";
import type { HistoryItem, MemEntry, MemScope, MemTab } from "./data";
import { Inline, LangBadge, LangIcon, MemoryMarkdown, ReviewDueBadge, ScopeIcon, SourceText, StaleBadge, TabIcon } from "./parts";
import type { MemPerms } from "./perms";
import { draftOf, type EntryDraft, estimateTokens, fileUrl, fmtTokens, levelLabel, plural, who } from "./lib";

// ── Facets ──

export function Facets({ paths, languages, tags }: { paths: string[]; languages: string[]; tags: string[] }) {
  if (paths.length === 0 && languages.length === 0 && tags.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {paths.length === 0 && languages.length === 0 && <span className="text-xs text-muted-foreground">Matches every change</span>}
      {paths.map((p) => (
        <Badge key={p} variant="outline" className="max-w-full gap-1 font-mono font-normal">
          <Folder />
          <span className="truncate">{p}</span>
        </Badge>
      ))}
      {languages.map((l) => (
        <LangBadge key={l} name={l} />
      ))}
      {tags.map((t) => (
        <Badge key={t} variant="secondary" className="gap-1 font-normal">
          <Tag />
          {t}
        </Badge>
      ))}
    </div>
  );
}

// ── The form, for new entries, edits and proposals ──

function Chips({ label, id, value, onChange, placeholder, mono, lang }: { label: string; id: string; value: string[]; onChange: (v: string[]) => void; placeholder: string; mono?: boolean; lang?: boolean }) {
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
        <div className="flex flex-wrap gap-1.5">
          {value.map((v) => (
            <Badge key={v} variant="secondary" className={cn("max-w-full gap-1 pr-1", mono && "font-mono")}>
              {lang && <LangIcon name={v} tone="color" />}
              <span className="truncate">{v}</span>
              <button type="button" aria-label={`Remove ${v}`} className="rounded-full p-0.5 hover:bg-foreground/10" onClick={() => onChange(value.filter((x) => x !== v))}>
                <X />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <InputGroup>
        <InputGroupInput
          id={id}
          placeholder={placeholder}
          value={draft}
          className={cn(mono && "font-mono text-xs")}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton onClick={add} aria-label={`Add to ${label}`}>
            <Plus />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </Field>
  );
}

export function EntryForm({
  id,
  initial,
  tabs,
  scopes,
  showTab,
  onSave,
  onCancel,
  saveLabel = "Save",
  saveIcon,
  saveDisabled,
  note,
}: {
  id: string;
  initial: EntryDraft;
  /** Tabs to choose from (all scopes when `scopes` is given). */
  tabs: MemTab[];
  /** When given, the scope can be changed too (proposals). */
  scopes?: MemScope[];
  showTab?: boolean;
  onSave: (d: EntryDraft) => void;
  onCancel: () => void;
  saveLabel?: string;
  saveIcon?: ReactNode;
  /** Reason the save button is disabled, if it is. */
  saveDisabled?: (d: EntryDraft) => string | undefined;
  note?: ReactNode;
}) {
  const [d, setD] = useState<EntryDraft>(initial);
  const [touched, setTouched] = useState(false);
  const scopeTabs = tabs.filter((t) => t.scope === d.scope);
  const titleMissing = touched && !d.title.trim();
  const bodyMissing = touched && !d.body.trim();
  const blocked = saveDisabled?.(d);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!d.title.trim() || !d.body.trim() || blocked) return;
    onSave(d);
  };

  const setScope = (scope: string) => setD({ ...d, scope, tab: tabs.find((t) => t.scope === scope)?.id ?? "" });

  return (
    <form onSubmit={submit} className="space-y-4">
      <FieldGroup className="gap-4">
        {(scopes || showTab) && (
          <div className={cn("grid gap-4", scopes && "sm:grid-cols-2")}>
            {scopes && (
              <Field>
                <FieldLabel htmlFor={`${id}-scope`}>Scope</FieldLabel>
                <Select value={d.scope} onValueChange={setScope}>
                  <SelectTrigger id={`${id}-scope`} className="w-full min-w-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(["workspace", "org", "team", "repo"] as const).map((level) => {
                      const list = scopes.filter((s) => s.level === level);
                      if (list.length === 0) return null;
                      return (
                        <SelectGroup key={level}>
                          <SelectLabel>{levelLabel[level]}</SelectLabel>
                          {list.map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              <ScopeIcon scope={s} /> {s.name}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      );
                    })}
                  </SelectContent>
                </Select>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor={`${id}-tab`}>Tab</FieldLabel>
              <Select value={d.tab} onValueChange={(tab) => setD({ ...d, tab })} disabled={scopeTabs.length === 0}>
                <SelectTrigger id={`${id}-tab`} className="w-full min-w-0">
                  <SelectValue placeholder="No tabs in this scope yet" />
                </SelectTrigger>
                <SelectContent>
                  {scopeTabs.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      <TabIcon icon={t.icon} /> {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        )}

        <Field data-invalid={titleMissing || undefined}>
          <FieldLabel htmlFor={`${id}-title`}>Title</FieldLabel>
          <Input id={`${id}-title`} value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="Error handling" aria-invalid={titleMissing || undefined} />
          {titleMissing && <FieldDescription className="text-destructive">Give the entry a title.</FieldDescription>}
        </Field>

        <Field data-invalid={bodyMissing || undefined}>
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
                placeholder="Throw AppError subclasses from src/errors.ts, never a bare Error."
                aria-invalid={bodyMissing || undefined}
                className="min-h-36 font-mono text-xs leading-relaxed md:text-xs"
              />
            </TabsContent>
            <TabsContent value="preview">
              <div className="min-h-36 rounded-lg border px-3 py-2">{d.body.trim() ? <MemoryMarkdown body={d.body} /> : <p className="text-sm text-muted-foreground">Nothing to preview yet.</p>}</div>
            </TabsContent>
          </Tabs>
          <FieldDescription>
            Markdown, about {fmtTokens(estimateTokens(d.body))} tokens. Keep it short: every matching review reads it. Redaction runs on save, so secrets never get stored.
          </FieldDescription>
          {bodyMissing && <FieldDescription className="text-destructive">Write the note.</FieldDescription>}
        </Field>

        <div className="grid gap-4 md:grid-cols-3">
          <Chips label="Paths" id={`${id}-paths`} value={d.paths} onChange={(paths) => setD({ ...d, paths })} placeholder="src/webhooks/**" mono />
          <Chips label="Languages" id={`${id}-langs`} value={d.languages} onChange={(languages) => setD({ ...d, languages })} placeholder="TypeScript" lang />
          <Chips label="Tags" id={`${id}-tags`} value={d.tags} onChange={(tags) => setD({ ...d, tags })} placeholder="errors" />
        </div>
        <FieldDescription className="-mt-2">With no paths or languages, the entry goes into every review in its scope.</FieldDescription>

        <Field className="sm:max-w-56">
          <FieldLabel htmlFor={`${id}-review`}>Review by (optional)</FieldLabel>
          <Input id={`${id}-review`} type="date" value={d.reviewBy} onChange={(e) => setD({ ...d, reviewBy: e.target.value })} />
          <FieldDescription>corev flags it for review after this date.</FieldDescription>
        </Field>
      </FieldGroup>

      {blocked && (
        <p className="flex items-start gap-1.5 text-xs text-destructive">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {blocked}
        </p>
      )}
      {note}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          <X /> Cancel
        </Button>
        <Button type="submit" disabled={!!blocked}>
          {saveIcon ?? <Save />} {saveLabel}
        </Button>
      </div>
    </form>
  );
}

// ── The card ──

export interface EntryActions {
  onEdit: () => void;
  onCancel: () => void;
  onSave: (d: EntryDraft) => void;
  onMove: (tab: string) => void;
  onReviewed: () => void;
  onDelete: () => void;
}

function IconAction({ label, children, onClick, href }: { label: string; children: ReactNode; onClick?: () => void; href?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {href ? (
          <Button variant="ghost" size="icon-sm" aria-label={label} asChild>
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          </Button>
        ) : (
          <Button variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
            {children}
          </Button>
        )}
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function EntryCard({
  entry: e,
  scope,
  tabs,
  perms,
  edition,
  focused,
  editing,
  history,
  actions,
  selected,
  onSelect,
}: {
  entry: MemEntry;
  scope: MemScope;
  /** Tabs of this scope, for "Move to tab". */
  tabs: MemTab[];
  perms: MemPerms;
  edition: Edition;
  focused: boolean;
  editing: boolean;
  history: HistoryItem[];
  actions: EntryActions;
  /** With onSelect, shows a checkbox so the card can be picked like a table row. */
  selected?: boolean;
  onSelect?: (on: boolean) => void;
}) {
  const { href } = useNav();
  const isFile = e.source.kind === "file";
  const canEdit = perms.manage && !isFile;
  const url = e.source.kind === "file" ? fileUrl(scope, e.source.path, e.source.ref) : undefined;
  const hostName = scope.host ? hostMeta[scope.host].name : "the repo";
  const copyLink = () => toast.info("Link copied", { description: `Anyone with access to ${scope.name} memory can open it.` });

  if (editing) {
    return (
      <Card id={`mem-${e.id}`} size="sm" className="scroll-mt-24 ring-2 ring-primary/60">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Pencil className="size-4 text-muted-foreground" aria-hidden /> Edit entry
          </CardTitle>
          <CardDescription>Changes apply from the next run.</CardDescription>
        </CardHeader>
        <CardContent>
          <EntryForm id={`edit-${e.id}`} initial={draftOf(e)} tabs={tabs} onSave={actions.onSave} onCancel={actions.onCancel} saveLabel="Save entry" />
        </CardContent>
      </Card>
    );
  }

  const badges = (
    <>
      {e.stale && <StaleBadge reason={e.stale.reason} />}
      {e.reviewDue && e.reviewBy && <ReviewDueBadge date={e.reviewBy} />}
      {isFile && (
        <Badge variant="outline" className="gap-1 font-normal">
          <FileText /> Read-only: from the repo
        </Badge>
      )}
      {focused && (
        <Badge variant="secondary" className="gap-1 font-normal">
          <Link2 /> Linked from a finding
        </Badge>
      )}
    </>
  );
  const hasBadges = !!(e.stale || e.reviewDue || isFile || focused);

  return (
    <Card id={`mem-${e.id}`} size="sm" className={cn("scroll-mt-24", focused && "ring-2 ring-primary", selected && "border-primary ring-1 ring-primary/30")}>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-start gap-2.5 break-words">
          {onSelect && <CardCheck checked={!!selected} onChange={onSelect} label={e.title.replace(/`/g, "")} className="mt-0.5" />}
          <span className="min-w-0">
            <Inline text={e.title} />
          </span>
        </CardTitle>
        {hasBadges && <CardDescription className="flex flex-wrap gap-1.5 pt-1">{badges}</CardDescription>}
        <CardAction className="flex items-center gap-0.5">
          {canEdit && (
            <IconAction label="Edit" onClick={actions.onEdit}>
              <Pencil />
            </IconAction>
          )}
          {isFile && url && (
            <IconAction label={`Open the file on ${hostName}`} href={url}>
              <ExternalLink />
            </IconAction>
          )}
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="More actions">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>More actions</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-56">
              {canEdit && (
                <>
                  <DropdownMenuItem onSelect={actions.onEdit}>
                    <Pencil /> Edit
                  </DropdownMenuItem>
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger disabled={tabs.length < 2}>
                      <FolderInput /> Move to tab
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuLabel>Move to</DropdownMenuLabel>
                      <DropdownMenuRadioGroup value={e.tab} onValueChange={(t) => t !== e.tab && actions.onMove(t)}>
                        {tabs.map((t) => (
                          <DropdownMenuRadioItem key={t.id} value={t.id}>
                            <TabIcon icon={t.icon} /> {t.name}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuItem onSelect={actions.onReviewed}>
                    <CalendarCheck /> Mark reviewed
                  </DropdownMenuItem>
                </>
              )}
              {isFile && url && (
                <DropdownMenuItem asChild>
                  <a href={url} target="_blank" rel="noreferrer">
                    {scope.host && <HostIcon host={scope.host} />} Open on {hostName}
                  </a>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onSelect={copyLink}>
                <Link2 /> Copy link
              </DropdownMenuItem>
              {canEdit && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={actions.onDelete}>
                    <Trash2 /> Delete
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-3">
        {e.stale && (
          <Alert role="status" className="border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300">
            <TriangleAlert />
            <AlertDescription className="text-amber-800 dark:text-amber-300">
              <p>
                <Inline text={e.stale.detail} /> {e.stale.reason === "paths" ? "It can't match a change until its paths are fixed." : "Keep it if it's still true, or delete it."}
              </p>
              {canEdit && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {e.stale.reason === "paths" ? (
                    <Button size="xs" variant="outline" onClick={actions.onEdit}>
                      <Pencil /> Edit paths
                    </Button>
                  ) : (
                    <Button size="xs" variant="outline" onClick={actions.onReviewed}>
                      <CalendarCheck /> Keep it
                    </Button>
                  )}
                  <Button size="xs" variant="outline" onClick={actions.onDelete}>
                    <Trash2 /> Delete
                  </Button>
                </div>
              )}
            </AlertDescription>
          </Alert>
        )}
        {e.reviewDue && !e.stale && (
          <Alert role="status" className="border-amber-500/30 bg-amber-500/10">
            <CalendarClock className="text-amber-700 dark:text-amber-400" />
            <AlertDescription className="text-amber-800 dark:text-amber-300">
              <p>
                {who(e.author, edition)} asked for a review by {e.reviewBy}. Check it's still true, then mark it reviewed.
              </p>
              {canEdit && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="xs" variant="outline" onClick={actions.onReviewed}>
                    <CalendarCheck /> Mark reviewed
                  </Button>
                  <Button size="xs" variant="outline" onClick={actions.onEdit}>
                    <Pencil /> Edit
                  </Button>
                </div>
              )}
            </AlertDescription>
          </Alert>
        )}
        <MemoryMarkdown body={e.body} />
        <Facets paths={e.paths} languages={e.languages} tags={e.tags} />
        {isFile && e.source.kind === "file" && (
          <p className="text-xs text-muted-foreground">
            Read from {e.source.ref} at <span className="font-mono">{e.source.sha}</span>. Edit the file in the repo; corev reads it again when {e.source.ref} changes.
          </p>
        )}
      </CardContent>

      <CardFooter className="flex-col items-stretch gap-2 text-xs text-muted-foreground">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <SourceText entry={e} edition={edition} />
          <span className="inline-flex items-center gap-1.5">
            <Activity className="size-3.5 shrink-0" aria-hidden />
            {e.uses === 0 ? "Not used yet" : `Used ${plural(e.uses, "time")} · last ${e.lastUsed}`}
          </span>
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Ruler className="size-3.5 shrink-0" aria-hidden />
            {fmtTokens(e.tokens)} tokens
          </span>
          {e.reviewBy && !e.reviewDue && (
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock className="size-3.5 shrink-0" aria-hidden />
              Review by {e.reviewBy}
            </span>
          )}
        </div>
        {e.source.kind === "proposal" && (
          <p className="text-xs">
            <Inline text={e.source.note[edition]} />
          </p>
        )}
        {edition === "enterprise" && (
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="xs" className="group -ml-2 w-fit text-muted-foreground">
                <FileClock /> History ({history.length})
                <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <ol className="mt-1 space-y-1.5 border-l pl-3">
                {history.map((h, i) => (
                  <li key={i} className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
                    <span className="shrink-0 tabular-nums sm:w-36">{h.at}</span>
                    <span className="min-w-0 text-foreground">
                      <span className="font-medium">{h.actor}</span> <Inline text={h.action} />
                    </span>
                  </li>
                ))}
              </ol>
              <a href={href("audit")} className="mt-2 inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground">
                <FileClock className="size-3.5" aria-hidden /> Every change is in the audit log
              </a>
            </CollapsibleContent>
          </Collapsible>
        )}
      </CardFooter>
    </Card>
  );
}
