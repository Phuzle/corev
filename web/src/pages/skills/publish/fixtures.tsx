// Step 3: the eval fixtures corev-skills runs. Written by hand, or drafted by the workspace's model
// from the skill's own text; a draft counts only once a person keeps it.
import { type FixtureExpect, fixtureProblems, MAX_FIXTURES, NEEDED, newSideLines, type PublishFixture, tidyDiff } from "@shared/skill-publish";
import { cn } from "cn";
import { Check, ChevronDown, CircleAlert, CircleCheck, CircleDot, EyeOff, FileDiff, FlaskConical, Pencil, PenLine, Plus, Save, Trash2, WandSparkles, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia } from "@/components/ui/item";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, useWsMutation, wsPath } from "@/lib/client";
import { languageName, plural, skillPath } from "../lib";
import { LangIcon } from "../parts";
import { languages, local, type LocalFixture, localId } from "./lib";

export function FixturesStep({ ws, name, list, setList }: { ws: string; name: string; list: LocalFixture[]; setList: (f: (l: LocalFixture[]) => LocalFixture[]) => void }) {
  const [editing, setEditing] = useState<{ open: boolean; n: number; fixture?: LocalFixture }>({ open: false, n: 0 });
  const drafts = list.filter((f) => f.draft).length;
  const seeded = list.filter((f) => !f.draft && !f.clean).length;
  const clean = list.filter((f) => !f.draft && f.clean).length;
  const full = list.length >= MAX_FIXTURES;

  const draft = useWsMutation(ws, () => api<{ model: string; fixtures: PublishFixture[]; dropped: number }>(wsPath(ws, `${skillPath(name)}/publish/draft`), { body: {} }), {
    onSuccess: (out) => {
      setList((l) => {
        const taken = new Set(l.map((f) => f.name));
        return [...l, ...out.fixtures.filter((f) => !taken.has(f.name)).map((f) => local(f, true))].slice(0, MAX_FIXTURES);
      });
      toast.info(`Drafted ${plural(out.fixtures.length, "fixture")} with ${out.model}`, {
        description: `They don't count until you read and keep them.${out.dropped ? ` ${plural(out.dropped, "draft")} didn't hold together and ${out.dropped === 1 ? "was" : "were"} left out.` : ""}`,
      });
    },
  });

  const save = (f: LocalFixture) => {
    setList((l) => (l.some((x) => x.id === f.id) ? l.map((x) => (x.id === f.id ? f : x)) : [...l, f]));
    setEditing((e) => ({ ...e, open: false }));
  };

  return (
    <div className="space-y-6">
      <Alert>
        <EyeOff />
        <AlertTitle>corev never takes fixtures from your repos' code</AlertTitle>
        <AlertDescription>Write them by hand, or let your model draft some from the skill's own text. Everyone can read a published fixture, so read each one before you keep it, and don't paste code from your repos.</AlertDescription>
      </Alert>

      <div className="flex flex-wrap items-center gap-2">
        <Requirement ok={seeded >= NEEDED.seeded} label={`At least ${NEEDED.seeded} seeded fixtures`} detail={`${seeded} kept`} />
        <Requirement ok={clean >= NEEDED.clean} label={`At least ${NEEDED.clean} clean fixture`} detail={`${clean} kept`} />
        <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
          <Button variant="outline" onClick={() => setEditing((e) => ({ open: true, n: e.n + 1 }))} disabled={full}>
            <PenLine /> Write a fixture
          </Button>
          <Button variant="outline" onClick={() => draft.mutate()} disabled={draft.isPending || full}>
            {draft.isPending ? <Spinner /> : <WandSparkles />} {draft.isPending ? "Drafting…" : "Draft with a model"}
          </Button>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        A <span className="font-medium text-foreground">seeded</span> fixture is a small diff with a problem the skill should find; a <span className="font-medium text-foreground">clean</span> one is a diff where it should stay quiet.
      </p>

      {list.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FlaskConical />
            </EmptyMedia>
            <EmptyTitle>No fixtures yet</EmptyTitle>
            <EmptyDescription>Write one, or let your model draft a few and keep the good ones.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ItemGroup className="gap-2">
          {list.map((f) => (
            <FixtureRow
              key={f.id}
              f={f}
              clash={list.some((x) => x.id !== f.id && x.name === f.name)}
              onKeep={() => setList((l) => l.map((x) => (x.id === f.id ? { ...x, draft: false } : x)))}
              onEdit={() => setEditing((e) => ({ open: true, n: e.n + 1, fixture: f }))}
              onRemove={() => setList((l) => l.filter((x) => x.id !== f.id))}
            />
          ))}
        </ItemGroup>
      )}
      {drafts > 0 && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <CircleDot className="size-3.5" /> {plural(drafts, "draft")} not kept yet: {drafts === 1 ? "it's" : "they're"} left out of the pull request.
        </p>
      )}

      <FixtureDialog key={editing.n} open={editing.open} fixture={editing.fixture} taken={list.filter((x) => x.id !== editing.fixture?.id).map((x) => x.name)} onOpenChange={(o) => setEditing((e) => ({ ...e, open: o }))} onSave={save} />
    </div>
  );
}

function Requirement({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <Badge variant="outline" className={cn("h-auto gap-1.5 py-1 font-normal", ok ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>
      {ok ? <CircleCheck /> : <CircleDot />} {label}
      <span className="text-muted-foreground">· {detail}</span>
    </Badge>
  );
}

function FixtureRow({ f, clash, onKeep, onEdit, onRemove }: { f: LocalFixture; clash: boolean; onKeep: () => void; onEdit: () => void; onRemove: () => void }) {
  const problems = [...fixtureProblems(f), ...(clash ? ["another fixture has this name"] : [])];
  return (
    <Item variant="outline" className={cn("items-start bg-card", f.draft && "border-dashed bg-muted/30")}>
      <ItemMedia variant="icon">
        <FileDiff />
      </ItemMedia>
      <ItemContent className="min-w-0 basis-56 gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-sm font-medium break-all">{f.name}</span>
          <Badge variant="secondary">
            {f.clean ? <CircleCheck /> : <FlaskConical />} {f.clean ? "Clean · expects nothing" : `Seeded · ${plural(f.expect.length, "finding")}`}
          </Badge>
          <Badge variant="outline">
            {f.origin === "model" ? <WandSparkles /> : <PenLine />} {f.origin === "model" ? "Drafted by a model" : "Hand-written"}
          </Badge>
          {f.draft && (
            <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
              <CircleDot /> Draft: read it first
            </Badge>
          )}
        </div>
        <ItemDescription className="line-clamp-none text-sm">{f.description}</ItemDescription>
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <LangIcon id={f.language} className="size-3.5" /> {languageName(f.language)} · {plural(f.diff.trimEnd().split("\n").length, "diff line")}
        </p>
        {problems.map((p) => (
          <p key={p} className="flex items-start gap-1.5 text-xs text-destructive">
            <CircleAlert className="mt-px size-3.5 shrink-0" /> {p}
          </p>
        ))}
        <Collapsible defaultOpen={f.draft}>
          <CollapsibleTrigger asChild>
            <Button variant="link" size="xs" className="group h-auto px-0">
              <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" /> Diff and expected findings
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-2 pt-2">
            <DiffView diff={f.diff} />
            {f.expect.length > 0 ? (
              <ul className="space-y-1.5">
                {f.expect.map((e, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-mono text-muted-foreground">
                      {e.path}:{e.line}
                    </span>
                    must mention
                    {e.mentions.map((m) => (
                      <Badge key={m} variant="outline" className="font-mono font-normal">
                        {m}
                      </Badge>
                    ))}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">Passes when the skill reports nothing on this diff.</p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </ItemContent>
      <ItemActions>
        {f.draft && (
          <Button size="sm" variant="outline" onClick={onKeep} disabled={problems.length > 0}>
            <Check /> Keep
          </Button>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`Edit ${f.name}`} onClick={onEdit}>
              <Pencil />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Edit</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`Remove ${f.name}`} onClick={onRemove}>
              <Trash2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Remove</TooltipContent>
        </Tooltip>
      </ItemActions>
    </Item>
  );
}

function DiffView({ diff }: { diff: string }) {
  return (
    <pre className="max-h-96 overflow-auto rounded-md border bg-muted/40 py-2 font-mono text-xs leading-relaxed" tabIndex={0} role="region" aria-label="Diff">
      {diff
        .trimEnd()
        .split("\n")
        .map((line, i) => (
          <div
            key={i}
            className={cn(
              "w-max min-w-full px-3",
              line.startsWith("+") && !line.startsWith("+++") && "bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
              line.startsWith("-") && !line.startsWith("---") && "bg-red-500/10 text-red-800 dark:text-red-300",
              (line.startsWith("@@") || line.startsWith("diff ")) && "text-muted-foreground",
            )}
          >
            {line || " "}
          </div>
        ))}
    </pre>
  );
}

/** An expected finding while it's being typed. */
interface Row {
  where: string;
  words: string;
}
const rowsOf = (e: FixtureExpect[]): Row[] => (e.length ? e.map((x) => ({ where: `${x.path}:${x.line}`, words: x.mentions.join(", ") })) : [{ where: "", words: "" }]);
const expectOf = (r: Row): FixtureExpect => {
  const m = /^(.*):(\d+)$/.exec(r.where.trim());
  return { path: m?.[1] ?? r.where.trim(), line: Number(m?.[2] ?? 0), mentions: r.words.split(",").map((w) => w.trim()).filter(Boolean) };
};

function FixtureDialog({ open, fixture, taken, onOpenChange, onSave }: { open: boolean; fixture?: LocalFixture; taken: string[]; onOpenChange: (o: boolean) => void; onSave: (f: LocalFixture) => void }) {
  const [name, setName] = useState(fixture?.name ?? "");
  const [description, setDescription] = useState(fixture?.description ?? "");
  const [clean, setClean] = useState(fixture?.clean ?? false);
  const [language, setLanguage] = useState(fixture?.language ?? "typescript");
  const [diff, setDiff] = useState(fixture?.diff ?? "");
  const [rows, setRows] = useState<Row[]>(rowsOf(fixture?.expect ?? []));
  const [tried, setTried] = useState(false);

  const tidy = useMemo(() => (diff.trim() ? tidyDiff(diff) : ""), [diff]);
  // The lines a finding may point at, to pick from.
  const places = useMemo(() => [...newSideLines(tidy)].flatMap(([path, lines]) => [...lines].map(([n, text]) => ({ at: `${path}:${n}`, text }))).slice(0, 200), [tidy]);
  const next: LocalFixture = {
    id: fixture?.id ?? "",
    name: name.trim(),
    description: description.trim(),
    language,
    diff: tidy,
    clean,
    expect: clean ? [] : rows.filter((r) => r.where.trim() || r.words.trim()).map(expectOf),
    origin: fixture?.origin ?? "hand",
    draft: false,
  };
  const problems = [...fixtureProblems(next), ...(taken.includes(next.name) ? ["another fixture has this name"] : [])];
  const setRow = (i: number, patch: Partial<Row>) => setRows((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const submit = () => {
    setTried(true);
    if (!problems.length) onSave({ ...next, id: next.id || localId() });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b p-4">
          <DialogTitle>{fixture ? `Edit ${fixture.name}` : "Write a fixture"}</DialogTitle>
          <DialogDescription>A small diff and the findings the skill should produce on it. Make it up; don't paste code from your repos.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <FieldGroup className="gap-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="fx-name">Name</FieldLabel>
                <Input id="fx-name" className="font-mono" placeholder="float-cents-sum" value={name} onChange={(e) => setName(e.target.value)} />
                <FieldDescription>Lower-case letters, digits and hyphens. It names the file.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="fx-lang">Language</FieldLabel>
                <Select value={language} onValueChange={setLanguage}>
                  <SelectTrigger id="fx-lang" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {languages.map((id) => (
                      <SelectItem key={id} value={id}>
                        <LangIcon id={id} /> {languageName(id)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="fx-desc">What the case shows</FieldLabel>
              <Input id="fx-desc" placeholder="The cart total switches from integer cents to a float sum" value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            <FieldSet>
              <FieldLegend variant="label">Kind</FieldLegend>
              <RadioGroup value={clean ? "clean" : "seeded"} onValueChange={(v) => setClean(v === "clean")} className="grid-cols-1 sm:grid-cols-2">
                {(
                  [
                    { id: "seeded", title: "Seeded", note: "Has a problem the skill should find.", icon: <FlaskConical /> },
                    { id: "clean", title: "Clean", note: "The skill should report nothing.", icon: <CircleCheck /> },
                  ] as const
                ).map((o) => (
                  <FieldLabel key={o.id} htmlFor={`fx-kind-${o.id}`}>
                    <Field orientation="horizontal">
                      <RadioGroupItem value={o.id} id={`fx-kind-${o.id}`} />
                      <FieldContent>
                        <FieldTitle>
                          {o.icon} {o.title}
                        </FieldTitle>
                        <FieldDescription>{o.note}</FieldDescription>
                      </FieldContent>
                    </Field>
                  </FieldLabel>
                ))}
              </RadioGroup>
            </FieldSet>
            <Field>
              <FieldLabel htmlFor="fx-diff">Diff</FieldLabel>
              <Textarea
                id="fx-diff"
                rows={9}
                spellCheck={false}
                className="font-mono text-xs md:text-xs"
                placeholder={"--- a/src/cart/total.ts\n+++ b/src/cart/total.ts\n@@ -1,1 +1,1 @@\n-  return sumMinor(items);\n+  return items.reduce((s, l) => s + l.price, 0);"}
                value={diff}
                onChange={(e) => setDiff(e.target.value)}
              />
              <FieldDescription>A unified diff, kept small. corev counts the lines in the @@ headers for you.</FieldDescription>
            </Field>
            {clean ? (
              <p className="text-sm text-muted-foreground">A clean fixture passes when the skill reports nothing. A finding here counts as a false positive.</p>
            ) : (
              <FieldSet>
                <FieldLegend variant="label">Expected findings</FieldLegend>
                <FieldDescription>The file and line the finding must sit on, and words it must contain, separated by commas.</FieldDescription>
                <datalist id="fx-places">
                  {places.map((p) => (
                    <option key={p.at} value={p.at}>
                      {p.text.trim().slice(0, 80)}
                    </option>
                  ))}
                </datalist>
                <div className="space-y-2">
                  {rows.map((r, i) => (
                    <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-lg border p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                      <Input list="fx-places" className="font-mono text-xs md:text-xs" placeholder="src/cart/total.ts:1" aria-label="File and line" value={r.where} onChange={(ev) => setRow(i, { where: ev.target.value })} />
                      <Input className="max-sm:row-start-2" placeholder="cents, float" aria-label="Words the finding must contain" value={r.words} onChange={(ev) => setRow(i, { words: ev.target.value })} />
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="ghost" size="icon" aria-label="Remove finding" disabled={rows.length === 1} onClick={() => setRows((xs) => xs.filter((_, j) => j !== i))}>
                            <X />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Remove finding</TooltipContent>
                      </Tooltip>
                    </div>
                  ))}
                  <Button variant="ghost" size="sm" onClick={() => setRows((xs) => [...xs, { where: "", words: "" }])}>
                    <Plus /> Add finding
                  </Button>
                </div>
              </FieldSet>
            )}
            {tried && problems.length > 0 && <FieldError errors={problems.map((message) => ({ message }))} />}
          </FieldGroup>
        </div>
        <DialogFooter className="border-t p-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit}>
            <Save /> {fixture?.draft ? "Save and keep" : "Save fixture"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
