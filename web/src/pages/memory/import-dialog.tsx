// Import a memory export: load or paste the JSON, preview what it would change, then import.
// The file is data: it's parsed with JSON.parse and sent to the server, which validates every item.
import { useMutation } from "@tanstack/react-query";
import { Eye, Import, Loader2, TriangleAlert } from "lucide-react";
import { type ChangeEvent, useId, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { api, wsPath } from "@/lib/client";
import { type ImportAction, type ImportItem, plural, scopeName, useMemoryMutation } from "./lib";

const MAX_FILE = 10 * 1024 * 1024;

const actionText: Record<ImportAction, string> = {
  create: "New",
  merge: "Joins a tab with the same name",
  unchanged: "Already stored",
  overwrite: "Replaces what's stored",
  conflict: "Differs from what's stored: skipped",
  invalid: "Invalid: skipped",
};
const ACTIONS: ImportAction[] = ["create", "merge", "overwrite", "unchanged", "conflict", "invalid"];

/** Items that change something when imported. */
const writes = (items: ImportItem[]) => items.filter((i) => i.action === "create" || i.action === "overwrite" || (i.kind === "entry" && i.action === "merge")).length;

export function ImportDialog({ ws, open, onClose }: { ws: string; open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-2xl">{open && <ImportForm ws={ws} onClose={onClose} />}</DialogContent>
    </Dialog>
  );
}

function ImportForm({ ws, onClose }: { ws: string; onClose: () => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const [overwrite, setOverwrite] = useState(false);
  const [parseError, setParseError] = useState<string>();
  const [items, setItems] = useState<ImportItem[] | null>(null);

  // A preview changes nothing, so it refreshes nothing; its error shows inline.
  const preview = useMutation({ mutationFn: (data: unknown) => api<ImportItem[]>(wsPath(ws, "/memory/import/preview"), { body: { data, overwrite } }) });
  const run = useMemoryMutation(ws, "import memory", (data: unknown) => api<ImportItem[]>(wsPath(ws, "/memory/import"), { body: { data, overwrite } }));

  const reset = () => {
    setItems(null);
    setParseError(undefined);
    preview.reset();
  };

  const parse = () => {
    try {
      return { data: JSON.parse(text) as unknown };
    } catch (e) {
      setParseError(`This isn't valid JSON: ${(e as Error).message}`);
      return null;
    }
  };

  const pickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    reset();
    if (f.size > MAX_FILE) {
      setParseError(`${f.name} is ${(f.size / 1024 / 1024).toFixed(1)} MB; a memory export is far smaller. Pick the file corev exported.`);
      return;
    }
    setText(await f.text());
  };

  const doPreview = () => {
    const p = parse();
    if (p) preview.mutate(p.data, { onSuccess: setItems });
  };

  const doImport = () => {
    const p = parse();
    if (!p) return;
    run.mutate(p.data, {
      onSuccess: (done) => {
        const entries = done.filter((i) => i.kind === "entry" && (i.action === "create" || i.action === "overwrite" || i.action === "merge")).length;
        const tabs = done.filter((i) => i.kind === "tab" && (i.action === "create" || i.action === "overwrite")).length;
        const skipped = done.filter((i) => i.action === "conflict" || i.action === "invalid").length;
        toast.success(`Imported ${plural(entries, "entry", "entries")} and ${plural(tabs, "tab")}`, { description: skipped ? `Skipped ${plural(skipped, "item")}.` : "Reviews use them from the next run." });
        onClose();
      },
    });
  };

  const count = (kind: ImportItem["kind"], a: ImportAction) => items?.filter((i) => i.kind === kind && i.action === a).length ?? 0;
  const problems = items?.filter((i) => i.action === "conflict" || i.action === "invalid") ?? [];
  const masked = items?.reduce((n, i) => n + (i.masked?.length ?? 0), 0) ?? 0;
  const scopes = [...new Set(items?.flatMap((i) => (i.scope ? [i.scope] : [])) ?? [])];
  const toWrite = items ? writes(items) : 0;

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Import memory</DialogTitle>
        <DialogDescription>Load a file exported from corev's memory page. You see what it would change before anything is saved.</DialogDescription>
      </DialogHeader>

      <div className="-mx-4 min-h-0 space-y-4 overflow-y-auto px-4 py-1">
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel htmlFor={`${id}-file`}>Export file</FieldLabel>
            <Input id={`${id}-file`} type="file" accept="application/json,.json" onChange={pickFile} />
          </Field>
          <Field data-invalid={!!parseError || undefined}>
            <FieldLabel htmlFor={`${id}-json`}>Or paste the JSON</FieldLabel>
            <Textarea
              id={`${id}-json`}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                reset();
              }}
              spellCheck={false}
              placeholder='{ "format": "corev.memory", "version": 1, "tabs": [...], "entries": [...] }'
              aria-invalid={!!parseError || undefined}
              className="max-h-48 min-h-24 font-mono text-xs md:text-xs"
            />
            {parseError && <FieldError>{parseError}</FieldError>}
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${id}-overwrite`}>Replace what's stored</FieldLabel>
              <FieldDescription>Off: entries and tabs that differ from the stored ones are skipped. On: the file's version replaces them.</FieldDescription>
            </FieldContent>
            <Switch
              id={`${id}-overwrite`}
              checked={overwrite}
              onCheckedChange={(v) => {
                setOverwrite(v);
                setItems(null);
              }}
            />
          </Field>
        </FieldGroup>

        {preview.error && (
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>Couldn't read this export</AlertTitle>
            <AlertDescription>{preview.error.message}</AlertDescription>
          </Alert>
        )}

        {items && (
          <section aria-labelledby={`${id}-preview`} className="space-y-3" role="status">
            <h3 id={`${id}-preview`} className="text-sm font-medium">
              What the import would do
            </h3>
            {scopes.length > 0 && <p className="text-xs text-muted-foreground">Scopes: {scopes.map(scopeName).join(", ")}</p>}
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="whitespace-normal">Result</TableHead>
                    <TableHead className="text-right">Tabs</TableHead>
                    <TableHead className="text-right">Entries</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ACTIONS.filter((a) => count("tab", a) + count("entry", a) > 0).map((a) => (
                    <TableRow key={a}>
                      <TableCell className="whitespace-normal">{actionText[a]}</TableCell>
                      <TableCell className="text-right tabular-nums">{count("tab", a)}</TableCell>
                      <TableCell className="text-right tabular-nums">{count("entry", a)}</TableCell>
                    </TableRow>
                  ))}
                  {items.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={3} className="text-muted-foreground">
                        The file has no tabs or entries.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
            {masked > 0 && <p className="text-xs text-muted-foreground">Redaction masks {plural(masked, "secret")} in the imported notes before saving.</p>}
            {problems.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-xs font-medium">Skipped</h4>
                <ul className="max-h-40 space-y-1 overflow-y-auto rounded-lg border p-2 text-xs">
                  {problems.slice(0, 100).map((p, i) => (
                    <li key={`${p.kind}-${p.id}-${i}`} className="break-words">
                      <span className="text-muted-foreground">
                        {p.kind} <span className="font-mono">{p.id || "(no id)"}</span>:
                      </span>{" "}
                      {p.reason}
                    </li>
                  ))}
                  {problems.length > 100 && <li className="text-muted-foreground">and {plural(problems.length - 100, "more")}</li>}
                </ul>
              </div>
            )}
            {toWrite === 0 && <p className="text-sm text-muted-foreground">Nothing to import: everything is already stored or skipped.</p>}
          </section>
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        {!items ? (
          <Button type="button" disabled={!text.trim() || preview.isPending} onClick={doPreview}>
            {preview.isPending ? <Loader2 className="animate-spin" /> : <Eye />} Preview
          </Button>
        ) : (
          <Button type="button" disabled={toWrite === 0 || run.isPending} onClick={doImport}>
            {run.isPending ? <Loader2 className="animate-spin" /> : <Import />} Import {plural(toWrite, "item")}
          </Button>
        )}
      </DialogFooter>
    </div>
  );
}

