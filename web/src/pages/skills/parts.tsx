// Pieces shared by the skills library, the skill page and the import dialog.
import type { SkillItem } from "@shared/engine";
import { useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import { Bot, ChevronsUpDown, Code, Database, Download, Folder, GitFork, Loader2, Package, Plus, Power, RotateCcw, ShieldAlert, Store, Trash2, TriangleAlert, User, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, qk, useWsMutation, wsPath } from "@/lib/client";
import { useCan } from "@/lib/can";
import { useEnable } from "./hooks";
import { languageName, skillPath } from "./lib";

// ── Markdown ──
// Skill bodies can be imported, so they're data: react-markdown builds elements (no raw HTML),
// its URL filter drops javascript: links, and images show as their alt text so a skill
// can't make the browser fetch a remote URL.

const md: Components = {
  h1: ({ children }) => <h1 className="mb-3 font-heading text-xl font-semibold tracking-tight">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-6 mb-2 font-heading text-base font-semibold first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-4 mb-2 text-sm font-semibold first:mt-0">{children}</h3>,
  h4: ({ children }) => <h4 className="mt-4 mb-2 text-sm font-medium first:mt-0">{children}</h4>,
  p: ({ children }) => <p className="my-3 leading-relaxed break-words first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-3 list-disc space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ul>,
  ol: ({ children }) => <ol className="my-3 list-decimal space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noreferrer noopener" className="break-all underline underline-offset-4">
      {children}
    </a>
  ),
  img: ({ alt }) => <span className="text-muted-foreground">[image{alt ? `: ${alt}` : ""}]</span>,
  blockquote: ({ children }) => <blockquote className="my-3 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>,
  code: ({ children, className }) => <code className={cn("rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] break-words", className)}>{children}</code>,
  pre: ({ children }) => (
    <pre className="my-4 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-[1em]">{children}</pre>
  ),
  table: ({ children }) => (
    <div className="my-4 overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b bg-muted/50 px-3 py-1.5 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border-b px-3 py-1.5 align-top">{children}</td>,
  hr: () => <hr className="my-6" />,
};

export function SkillMarkdown({ body, className }: { body: string; className?: string }) {
  return (
    <div className={cn("min-w-0 text-sm text-foreground", className)}>
      <Markdown remarkPlugins={[remarkGfm]} components={md} skipHtml>
        {body}
      </Markdown>
    </div>
  );
}

// ── Icons and badges ──

export function LangIcon({ id, className }: { id: string; className?: string }) {
  return <BrandIcon brand={guessBrand(languageName(id))} tone="mono" fallback={id === "sql" ? Database : Code} className={className} />;
}

/** Built-in, Yours, or Edited built-in. */
export function SourceBadge({ skill }: { skill: Pick<SkillItem, "source" | "forks_builtin"> }) {
  if (skill.source === "builtin")
    return (
      <Badge variant="outline" className="gap-1">
        <Package /> Built-in
      </Badge>
    );
  if (skill.forks_builtin)
    return (
      <Badge variant="secondary" className="gap-1">
        <GitFork /> Edited built-in
      </Badge>
    );
  return (
    <Badge variant="secondary" className="gap-1">
      <User /> Yours
    </Badge>
  );
}

/** Languages, paths and agents as chips. `max` caps the paths shown (built-ins can have a dozen). */
export function Facets({ skill, max }: { skill: Pick<SkillItem, "languages" | "paths" | "agents">; max?: number }) {
  const paths = max ? skill.paths.slice(0, max) : skill.paths;
  const more = skill.paths.length - paths.length;
  if (!skill.languages.length && !skill.paths.length && !skill.agents.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {skill.languages.map((l) => (
        <Badge key={l} variant="outline" className="gap-1 font-normal">
          <LangIcon id={l} />
          {languageName(l)}
        </Badge>
      ))}
      {paths.map((p) => (
        <Badge key={p} variant="outline" className="max-w-full gap-1 font-mono font-normal">
          <Folder className="text-muted-foreground" />
          <span className="truncate">{p}</span>
        </Badge>
      ))}
      {more > 0 && <span className="text-xs text-muted-foreground">+{more} more</span>}
      {skill.agents.map((a) => (
        <Badge key={a} variant="secondary" className="gap-1 font-normal">
          <Bot /> {a}
        </Badge>
      ))}
    </div>
  );
}

// ── Enable switch ──

/** Labelled by `id`'s label when given, otherwise by its own aria-label. */
export function EnabledSwitch({ ws, skill, id }: { ws: string; skill: SkillItem; id?: string }) {
  const en = useEnable(ws, skill);
  return (
    <>
      <Switch id={id} checked={en.on} disabled={en.pending} onCheckedChange={en.set} aria-label={id ? undefined : `Use ${skill.ref} in reviews`} />
      <AllowRevokedDialog ws={ws} skill={skill} en={en} />
    </>
  );
}

// ── Revoked and deprecated ──

/** What the marketplace says about a skill, when it says anything. */
export function MarketBadge({ skill }: { skill: Pick<SkillItem, "market"> }) {
  const m = skill.market;
  if (!m || m.status === "active") return null;
  const revoked = m.status === "revoked";
  return (
    <Badge variant="outline" title={m.reason ?? undefined} className={revoked ? "gap-1 border-destructive/40 text-destructive" : "gap-1 text-amber-700 dark:text-amber-400"}>
      {revoked ? <ShieldAlert /> : <TriangleAlert />} {revoked ? "Revoked" : "Deprecated"}
    </Badge>
  );
}

/** Asks before a revoked skill goes back on; people who aren't admins only learn why it is off. */
export function AllowRevokedDialog({ ws, skill, en }: { ws: string; skill: Pick<SkillItem, "ref" | "market">; en: ReturnType<typeof useEnable> }) {
  const admin = useCan(ws)("policy.manage");
  return (
    <AlertDialog open={en.asking} onOpenChange={en.setAsking}>
      <AlertDialogContent onClick={(e) => e.stopPropagation()}>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive">
            <ShieldAlert />
          </AlertDialogMedia>
          <AlertDialogTitle>{admin ? `Turn ${skill.ref} back on?` : `${skill.ref} was revoked`}</AlertDialogTitle>
          <AlertDialogDescription>
            {skill.market?.reason ? `Its publisher revoked it: ${skill.market.reason}` : "Its publisher revoked it, without saying why."} {admin ? "Reviews here would follow it again, until you turn it off." : "Only an admin can turn it back on."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{admin ? "Keep it off" : "Close"}</AlertDialogCancel>
          {admin && (
            <AlertDialogAction
              variant="destructive"
              disabled={en.pending}
              onClick={(e) => {
                e.preventDefault();
                en.allowRevoked();
              }}
            >
              <Power /> Turn on anyway
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ── Delete or reset ──

/** Deletes a tenant skill; for an edited built-in that brings the shipped version back. */
export function DeleteSkillDialog({
  ws,
  skill: given,
  installed: givenInstalled,
  open,
  onOpenChange,
  onDone,
}: {
  ws: string;
  skill: Pick<SkillItem, "name" | "ref" | "forks_builtin"> | null;
  /** A third-party install: removed with skill-installs/uninstall, which takes its source/skill ref. */
  installed?: boolean;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone?: () => void;
}) {
  const qc = useQueryClient();
  // The caller clears the skill on close; keep the last one so the closing frame still names it.
  const [shown, setShown] = useState({ skill: given, installed: givenInstalled });
  if (given && (given !== shown.skill || givenInstalled !== shown.installed)) setShown({ skill: given, installed: givenInstalled });
  const { skill, installed } = given ? { skill: given, installed: givenInstalled } : shown;
  const reset = !!skill?.forks_builtin;
  const m = useWsMutation(ws, (name: string) => (installed ? api(wsPath(ws, "/skill-installs/uninstall"), { body: { ref: name } }) : api(wsPath(ws, skillPath(name)), { method: "DELETE" })), {
    success: (_, name) => (reset ? `${name} is back to the built-in` : installed ? `Uninstalled ${name}` : `Deleted ${name}`),
    onSuccess: (_, name) => {
      // A deleted skill's detail would 404 on refetch; a reset one refetches as the built-in.
      if (!reset) qc.removeQueries({ queryKey: qk(ws, "skills", name) });
      void qc.invalidateQueries({ queryKey: qk(ws, "skills") });
      if (installed) for (const k of ["skill-installs", "skill-updates", "skill-sources"]) void qc.invalidateQueries({ queryKey: qk(ws, k) });
      onOpenChange(false);
      onDone?.();
    },
  });
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className={reset ? undefined : "bg-destructive/10 text-destructive"}>{reset ? <RotateCcw /> : <Trash2 />}</AlertDialogMedia>
          <AlertDialogTitle>{reset ? `Reset ${skill?.ref} to the built-in?` : installed ? `Uninstall ${skill?.ref}?` : `Delete ${skill?.ref}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {reset
              ? "Your edits are deleted and reviews in this workspace use the shipped version again. Export first to keep a copy."
              : installed
                ? "Reviews in this workspace stop using it. Install it again from Marketplace to get it back."
                : "Reviews in this workspace stop using it. This can't be undone; export first to keep a copy."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={reset ? "default" : "destructive"}
            disabled={m.isPending}
            onClick={(e) => {
              e.preventDefault();
              if (skill) m.mutate(skill.ref);
            }}
          >
            {m.isPending ? <Loader2 className="animate-spin" /> : reset ? <RotateCcw /> : <Trash2 />}
            {reset ? "Reset to built-in" : installed ? "Uninstall" : "Delete skill"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ── Publish (no registry yet) ──

export function PublishDialog({ name, open, onOpenChange, onExport }: { name: string; open: boolean; onOpenChange: (v: boolean) => void; onExport: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Store className="size-4 text-muted-foreground" /> Publishing is coming soon
          </DialogTitle>
          <DialogDescription>
            There's no skills marketplace to publish <span className="font-mono text-foreground">{name}</span> to yet. To share it today, export the SKILL.md and send the file; anyone running corev can bring it in with Import.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            onClick={() => {
              onExport();
              onOpenChange(false);
            }}
          >
            <Download /> Export {name}.md
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Form controls ──

/** A free-text list (paths): type, press Enter or the add button. */
export function ChipsField({
  label,
  id,
  value,
  onChange,
  placeholder,
  description,
  mono,
  icon,
}: {
  label: string;
  id: string;
  value: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  description?: ReactNode;
  mono?: boolean;
  icon?: (v: string) => ReactNode;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft("");
  };
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <RemovableChips value={value} onChange={onChange} mono={mono} icon={icon} />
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
          onBlur={add}
        />
        <InputGroupAddon align="inline-end">
          <Tooltip>
            <TooltipTrigger asChild>
              <InputGroupButton onClick={add} aria-label={`Add to ${label.toLowerCase()}`} disabled={!draft.trim()}>
                <Plus />
              </InputGroupButton>
            </TooltipTrigger>
            <TooltipContent>Add to {label.toLowerCase()}</TooltipContent>
          </Tooltip>
        </InputGroupAddon>
      </InputGroup>
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}

function RemovableChips({ value, onChange, mono, icon, render }: { value: string[]; onChange: (v: string[]) => void; mono?: boolean; icon?: (v: string) => ReactNode; render?: (v: string) => string }) {
  if (!value.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {value.map((v) => (
        <li key={v} className="max-w-full">
          <Badge variant="secondary" className={cn("max-w-full gap-1 pr-0.5", mono && "font-mono")}>
            {icon?.(v)}
            <span className="truncate">{render ? render(v) : v}</span>
            <button
              type="button"
              aria-label={`Remove ${render ? render(v) : v}`}
              className="inline-flex size-5 items-center justify-center rounded-full outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => onChange(value.filter((x) => x !== v))}
            >
              <X />
            </button>
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/** Pick several from a list (languages, agents). `custom` also accepts typed values, e.g. lang-*. */
export function MultiPick({
  label,
  id,
  value,
  onChange,
  options,
  render = (v) => v,
  icon,
  placeholder,
  description,
  custom,
  invalid,
}: {
  label: string;
  id: string;
  value: string[];
  onChange: (v: string[]) => void;
  options: readonly string[];
  render?: (v: string) => string;
  icon?: (v: string) => ReactNode;
  placeholder: string;
  description?: ReactNode;
  custom?: boolean;
  invalid?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  const typed = search.trim();
  const canAdd = custom && typed && !options.includes(typed) && !value.includes(typed);
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <RemovableChips value={value} onChange={onChange} icon={icon} render={render} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} variant="outline" role="combobox" aria-expanded={open} aria-invalid={invalid || undefined} className="w-full justify-between font-normal text-muted-foreground">
            <span className="truncate">{value.length ? `${value.length} selected` : placeholder}</span>
            <ChevronsUpDown className="opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-56 p-0" align="start">
          <Command>
            <CommandInput placeholder={custom ? "Search or type a new one" : "Search"} value={search} onValueChange={setSearch} />
            <CommandList>
              <CommandEmpty>No match</CommandEmpty>
              {canAdd && (
                <CommandGroup>
                  <CommandItem
                    value={`add ${typed}`}
                    onSelect={() => {
                      toggle(typed);
                      setSearch("");
                    }}
                  >
                    <Plus /> Add <span className="font-mono">{typed}</span>
                  </CommandItem>
                </CommandGroup>
              )}
              <CommandGroup>
                {options.map((o) => (
                  <CommandItem key={o} value={`${o} ${render(o)}`} data-checked={value.includes(o)} onSelect={() => toggle(o)}>
                    {icon?.(o)}
                    {render(o)}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}
