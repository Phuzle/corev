import type { GuardrailEvent, PatternTry, SettingMeta } from "@shared/governance";
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Ban, Bell, CalendarClock, ChartColumn, CircleDollarSign, Coins, Database, EyeOff, FileX, FolderGit2, Gauge, GitPullRequest, Globe, type LucideIcon, MessageSquareText, OctagonX, Package, Plus, Send, ShieldCheck, ShieldX, TriangleAlert, Zap } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { toast } from "sonner";
import { Code, LockBadge, Meter, PageHeader } from "@/components/kit";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ago, api, fmtTokens, fmtUsd, type UsageNow, useWsQuery, wsPath } from "@/lib/client";
import { formatValue, layerWord, plural, useRegistry, useResolved, useTenantSetting, useWs } from "./hooks";
import { ListInput, LoadError, SettingControl } from "./lib";

// Limits & guardrails: budget meters from usage, the limits.* settings, and the
// guardrails that run before anything reaches a model or a pull request. Every
// control writes the workspace layer of the same policies the Policies page shows.

function Summary({ title, icon: Icon, summary }: { title: string; icon: LucideIcon; summary: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 pr-2 sm:flex-row sm:items-center sm:justify-between">
      <span className="flex items-center gap-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden /> {title}
      </span>
      <span className="text-xs font-normal text-muted-foreground">{summary}</span>
    </span>
  );
}

/** One workspace-layer setting as a labelled row, saved on change. */
function SettingRow({ ws, def, children }: { ws: string; def: SettingMeta | undefined; children?: ReactNode }) {
  const id = useId();
  const s = useTenantSetting(ws, def?.key ?? "");
  if (!def) return null;
  const save = (v: unknown) =>
    s.set(v, {
      onSuccess: () => toast.success(`${def.label}: ${formatValue(def, v)}`, { description: "Applies from the next run." }),
      onError: (e) => toast.error(`Couldn't save ${def.label.toLowerCase()}`, { description: e.message }),
    });
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0 space-y-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {def.label}
        </label>
        {def.help && <p className="text-xs text-muted-foreground">{def.help}</p>}
        {children}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {s.loading ? (
          <Skeleton className="h-8 w-36" />
        ) : (
          <>
            <SettingControl id={id} def={def} value={s.value} disabled={!!s.lockedAbove || s.pending} onChange={save} />
            {s.pending && <Spinner />}
            {s.lockedAbove && <LockBadge layer={layerWord(s.lockedAbove.layer)} by={s.lockedAbove.by} />}
          </>
        )}
      </div>
    </div>
  );
}

function BudgetCard({ icon: Icon, label, used, limit, fmt, period, note }: { icon: LucideIcon; label: string; used: number; limit: number | null; fmt: (n: number) => string; period: string; note?: ReactNode }) {
  const pct = limit ? Math.round((used / limit) * 100) : 0;
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription className="flex min-w-0 items-center gap-1.5">
          <Icon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{label}</span>
        </CardDescription>
        <CardTitle className="text-lg tabular-nums">
          {fmt(used)} <span className="text-sm font-normal text-muted-foreground">{limit ? `of ${fmt(limit)}` : "· no limit"}</span>
        </CardTitle>
        <CardAction>
          <Badge variant="outline" className="text-muted-foreground">
            <CalendarClock /> {period}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-2">
        {limit ? <Meter value={used} max={limit} /> : <div className="h-2 rounded-full bg-muted" aria-hidden />}
        <p className={pct >= 100 ? "flex items-center gap-1.5 text-xs text-destructive" : pct >= 80 ? "flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400" : "text-xs text-muted-foreground"}>
          {pct >= 100 ? <OctagonX className="size-3.5 shrink-0" aria-hidden /> : pct >= 80 ? <TriangleAlert className="size-3.5 shrink-0" aria-hidden /> : null}
          {!limit ? "Set a limit below to stop runs past it." : pct >= 100 ? "Limit reached: new runs are refused" : pct >= 80 ? `${pct}% used · warning sent to budget alerts` : `${pct}% used`}
        </p>
        {note}
      </CardContent>
    </Card>
  );
}

function AddPatternDialog({ ws, open, onOpenChange, onAdd }: { ws: string; open: boolean; onOpenChange: (o: boolean) => void; onAdd: (pattern: string) => void }) {
  const [pattern, setPattern] = useState("");
  const [sample, setSample] = useState("");
  const [result, setResult] = useState<PatternTry | null>(null);
  const [error, setError] = useState("");
  const [trying, setTrying] = useState(false);
  const reset = () => (setPattern(""), setSample(""), setResult(null), setError(""));
  const tryIt = async () => {
    setTrying(true);
    setError("");
    try {
      setResult(await api<PatternTry>(wsPath(ws, "/guardrails/try"), { body: { pattern, sample } }));
    } catch (e) {
      setResult(null);
      setError((e as Error).message);
    } finally {
      setTrying(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => (onOpenChange(o), o || reset())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a redaction pattern</DialogTitle>
          <DialogDescription>Matches are masked in diffs and files before anything goes to a model. With a group, only group 1 is masked.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field data-invalid={!!error || undefined}>
            <FieldLabel htmlFor="rp-pattern">Regular expression</FieldLabel>
            <Input id="rp-pattern" className="font-mono text-xs" placeholder="sk_live_[0-9a-zA-Z]{24,}" value={pattern} aria-invalid={!!error || undefined} onChange={(e) => (setPattern(e.target.value), setResult(null))} />
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <Field>
            <FieldLabel htmlFor="rp-sample">Try it on a sample</FieldLabel>
            <Textarea id="rp-sample" className="font-mono text-xs" rows={3} placeholder="Paste a few lines that should match" value={sample} onChange={(e) => (setSample(e.target.value), setResult(null))} />
            {result && (
              <FieldDescription role="status">
                {result.hits ? `${plural(result.hits, "match", "matches")} on ${plural(result.lines, "line")}, masked:` : "No matches in the sample."}
              </FieldDescription>
            )}
            {result && result.hits > 0 && <pre className="overflow-x-auto rounded-md border bg-muted/50 p-2 font-mono text-xs">{result.text}</pre>}
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="outline" disabled={!pattern || trying} onClick={tryIt}>
            {trying ? <Spinner data-icon="inline-start" /> : <Zap data-icon="inline-start" />} Test
          </Button>
          <Button
            disabled={!pattern || !!error}
            onClick={() => {
              onAdd(pattern);
              onOpenChange(false);
              reset();
            }}
          >
            <Plus data-icon="inline-start" /> Add pattern
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ListSetting({ ws, def, placeholder, mono = true, icon }: { ws: string; def: SettingMeta | undefined; placeholder: string; mono?: boolean; icon?: (x: string) => ReactNode }) {
  const s = useTenantSetting(ws, def?.key ?? "");
  if (!def) return null;
  // Lists that add up across layers (union) show only this layer's own items as editable.
  const own = (s.entry?.value as string[] | undefined) ?? (def.merge === "union" ? [] : ((s.value as string[] | undefined) ?? []));
  const inherited = def.merge === "union" ? ((s.value as string[] | undefined) ?? []).filter((x) => !own.includes(x)) : [];
  const save = (v: string[]) => s.set(v, { onError: (e) => toast.error(`Couldn't save ${def.label.toLowerCase()}`, { description: e.message }) });
  return (
    <div className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">{def.label}</p>
        {s.lockedAbove && <LockBadge layer={layerWord(s.lockedAbove.layer)} by={s.lockedAbove.by} />}
        {s.pending && <Spinner />}
      </div>
      {def.help && <p className="text-xs text-muted-foreground">{def.help}</p>}
      {inherited.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">From the instance:</span>
          {inherited.map((x) => (
            <Badge key={x} variant="secondary" className="font-mono">
              {x}
            </Badge>
          ))}
        </div>
      )}
      <ListInput label={def.label} value={own} onChange={save} disabled={!!s.lockedAbove || s.loading} placeholder={placeholder} mono={mono} icon={icon} />
    </div>
  );
}

export default function Page() {
  const ws = useWs();
  const registry = useRegistry(ws);
  const usage = useWsQuery<UsageNow>(ws, "/usage", { key: ["usage"] });
  const events = useWsQuery<GuardrailEvent[]>(ws, "/guardrails/events", { key: ["guardrails", "events"] });
  const [addingPattern, setAddingPattern] = useState(false);
  const def = (k: string) => registry.data?.settings.find((s) => s.key === k);
  const patterns = useTenantSetting(ws, "guardrails.redact_patterns");
  const limitKeys = (registry.data?.settings ?? []).filter((s) => s.group === "limits" && s.layers.includes("tenant"));
  const nowFor: Record<string, string | undefined> = usage.data
    ? {
        "limits.daily_tokens": `${fmtTokens(usage.data.tokens_today.used)} today`,
        "limits.reviews_per_day": `${usage.data.reviews_today.used} today`,
        "limits.monthly_cost_usd": `${fmtUsd(usage.data.cost_month_usd.used)} this month`,
      }
    : {};

  if (registry.error) return <LoadError what="limits" error={registry.error} onRetry={() => registry.refetch()} />;

  return (
    <>
      <PageHeader
        title="Limits & guardrails"
        description="Spending caps, run limits, and the checks that run before anything reaches a model or a pull request. They apply to this workspace; lock them per repo in Policies."
        actions={
          <Button variant="outline" asChild>
            <Link to="/w/$ws/usage" params={{ ws }}>
              <ChartColumn data-icon="inline-start" /> View usage
            </Link>
          </Button>
        }
      />

      <section className="mb-8 space-y-3" aria-labelledby="budgets-h">
        <h2 id="budgets-h" className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <CircleDollarSign className="size-4" aria-hidden /> Budgets
        </h2>
        {usage.error ? (
          <LoadError what="usage" error={usage.error} onRetry={() => usage.refetch()} />
        ) : !usage.data ? (
          <div className="grid gap-4 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-32 rounded-xl" />
            ))}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-3">
            <BudgetCard icon={Coins} label="Tokens" used={usage.data.tokens_today.used} limit={usage.data.tokens_today.limit} fmt={fmtTokens} period="Today" />
            <BudgetCard icon={GitPullRequest} label="Reviews" used={usage.data.reviews_today.used} limit={usage.data.reviews_today.limit} fmt={(n) => n.toLocaleString()} period="Today" />
            <BudgetCard
              icon={CircleDollarSign}
              label="Cost"
              used={usage.data.cost_month_usd.used}
              limit={usage.data.cost_month_usd.limit}
              fmt={fmtUsd}
              period="This month"
              note={
                usage.data.cost_month_usd.unpriced.length > 0 && (
                  <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                    <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                    <span>
                      No price for {usage.data.cost_month_usd.unpriced.join(", ")}: not counted.{" "}
                      <Link to="/w/$ws/connectors" params={{ ws }} className="underline underline-offset-2">
                        Set a price
                      </Link>
                    </span>
                  </p>
                )
              }
            />
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          At 80% a warning goes to channels subscribed to budget alerts. At 100% new runs are refused.{" "}
          <Link to="/w/$ws/alerts" params={{ ws }} className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline">
            <Bell className="size-3.5" aria-hidden /> Alert settings
          </Link>
        </p>
      </section>

      <section className="mb-8 space-y-3" aria-labelledby="limits-h">
        {registry.isLoading ? (
          <div className="mt-3 space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-8" />
            ))}
          </div>
        ) : (
          <LimitsList ws={ws} defs={limitKeys} nowFor={nowFor} />
        )}
      </section>

      <section className="mb-8 space-y-3" aria-labelledby="guardrails-h">
        <h2 id="guardrails-h" className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <ShieldCheck className="size-4" aria-hidden /> Guardrails
        </h2>
        <Card className="min-w-0 py-0">
          <Accordion type="multiple" defaultValue={["redaction", "posting"]} className="px-4">
            <AccordionItem value="redaction">
              <AccordionTrigger className="py-4">
                <Summary title="Secret & PII redaction" icon={EyeOff} summary={`${plural(((patterns.value as string[] | undefined) ?? []).length, "custom pattern")}`} />
              </AccordionTrigger>
              <AccordionContent className="h-auto pb-4 [&_p:not(:last-child)]:mb-0">
                <p className="text-xs text-muted-foreground">Values that match are masked in diffs and files before anything goes to a model, and never appear in stored prompts.</p>
                <SettingRow ws={ws} def={def("guardrails.redact_secrets")}>
                  <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Package className="size-3.5" aria-hidden /> Built in: cloud keys, git host and chat tokens, model API keys, private keys, JWTs, passwords in URLs and config.
                  </p>
                </SettingRow>
                <Separator />
                <SettingRow ws={ws} def={def("guardrails.redact_emails")} />
                <Separator />
                <ListSetting ws={ws} def={def("guardrails.redact_patterns")} placeholder="Regular expression" />
                <Button variant="outline" size="sm" onClick={() => setAddingPattern(true)} disabled={!!patterns.lockedAbove}>
                  <Zap data-icon="inline-start" /> Test and add a pattern
                </Button>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="never-send">
              <AccordionTrigger className="py-4">
                <Summary title="Never-send paths" icon={FileX} summary="Built-in list plus yours" />
              </AccordionTrigger>
              <AccordionContent className="h-auto pb-4 [&_p:not(:last-child)]:mb-0">
                <p className="text-xs text-muted-foreground">
                  Files matching these are never read by agents, even with read_file. The built-in list always applies: <Code>.env</Code> files (not <Code>.env.example</Code>), keys, certificates and credential files.
                </p>
                <ListSetting ws={ws} def={def("guardrails.never_send_paths")} placeholder="config/credentials/**" />
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="models">
              <AccordionTrigger className="py-4">
                <Summary title="Model guardrails" icon={ShieldX} summary="Which connectors may run" />
              </AccordionTrigger>
              <AccordionContent className="h-auto pb-4 [&_p:not(:last-child)]:mb-0">
                <SettingRow ws={ws} def={def("models.local_only")} />
                <Separator />
                <ListSetting ws={ws} def={def("models.allowed_connectors")} placeholder="Connector id, e.g. anthropic" />
                <Separator />
                <div className="space-y-1 py-3">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <Globe className="size-4 text-muted-foreground" aria-hidden /> Outbound addresses
                  </p>
                  <p className="text-xs text-muted-foreground">Set for the whole instance. Cloud metadata addresses are always refused.</p>
                  {(["guardrails.outbound_allow_private", "guardrails.outbound_allow_http", "guardrails.outbound_private_ranges"] as const).map((k) => (
                    <InstanceValue key={k} ws={ws} def={def(k)} />
                  ))}
                </div>
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="posting">
              <AccordionTrigger className="py-4">
                <Summary title="Posting rules" icon={Send} summary="Nothing is posted without a click unless you allow it" />
              </AccordionTrigger>
              <AccordionContent className="h-auto pb-4 [&_p:not(:last-child)]:mb-0">
                {(["posting.enabled", "posting.autopost_allowed", "posting.min_severity", "posting.max_comments"] as const).map((k, i) => (
                  <div key={k}>
                    {i > 0 && <Separator />}
                    <SettingRow ws={ws} def={def(k)} />
                  </div>
                ))}
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="scope">
              <AccordionTrigger className="py-4">
                <Summary title="Repo scope" icon={FolderGit2} summary="Repositories reviews may run on" />
              </AccordionTrigger>
              <AccordionContent className="h-auto pb-4 [&_p:not(:last-child)]:mb-0">
                <ListSetting ws={ws} def={def("guardrails.repo_scope")} placeholder="owner/* or owner/repo" />
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="data">
              <AccordionTrigger className="py-4">
                <Summary title="Data" icon={Database} summary="Retention and stored code" />
              </AccordionTrigger>
              <AccordionContent className="h-auto pb-4 [&_p:not(:last-child)]:mb-0">
                <SettingRow ws={ws} def={def("data.retention_days")} />
                <Separator />
                <SettingRow ws={ws} def={def("data.audit_retention_days")} />
                <Separator />
                <SettingRow ws={ws} def={def("data.store_code")} />
              </AccordionContent>
            </AccordionItem>

            <AccordionItem value="content">
              <AccordionTrigger className="py-4">
                <Summary title="Content" icon={MessageSquareText} summary="Instructions and forbidden suggestions" />
              </AccordionTrigger>
              <AccordionContent className="h-auto pb-4 [&_p:not(:last-child)]:mb-0">
                <InstructionSetting ws={ws} def={def("review.instructions")} />
                <Separator />
                <ListSetting ws={ws} def={def("guardrails.forbidden_suggestions")} placeholder="Regular expression" />
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </Card>
      </section>

      <GuardrailEvents ws={ws} events={events} />

      <AddPatternDialog
        ws={ws}
        open={addingPattern}
        onOpenChange={setAddingPattern}
        onAdd={(p) => {
          const own = (patterns.entry?.value as string[] | undefined) ?? [];
          if (own.includes(p)) return;
          patterns.set([...own, p], {
            onSuccess: () => toast.success("Pattern added", { description: "Applies from the next run." }),
            onError: (e) => toast.error("Couldn't add the pattern", { description: e.message }),
          });
        }}
      />
    </>
  );
}

function eventText(e: GuardrailEvent) {
  const d = e.detail ?? {};
  if (e.action === "guardrail.redacted") return `${plural(Number(d.count ?? 0), "value")} redacted before reaching a model`;
  if (e.action === "guardrail.post_blocked") return `Post blocked by ${String(d.by ?? "policy")}`;
  return e.action.replace(/^guardrail\./, "").replace(/_/g, " ");
}

// ───────────────────────── limits list ─────────────────────────

/** The value control for one limit; each row reads its own setting so it can save on change. */
function LimitControl({ ws, def }: { ws: string; def: SettingMeta }) {
  const s = useTenantSetting(ws, def.key);
  if (s.loading) return <Skeleton className="h-8 w-28" />;
  return (
    <div className="flex items-center gap-2">
      <SettingControl
        id={`limit-${def.key}`}
        def={def}
        value={s.value}
        disabled={!!s.lockedAbove || s.pending}
        onChange={(v) =>
          s.set(v, {
            onSuccess: () => toast.success(`${def.label}: ${formatValue(def, v)}`),
            onError: (e) => toast.error(`Couldn't save ${def.label.toLowerCase()}`, { description: e.message }),
          })
        }
      />
      {s.pending && <Spinner />}
    </div>
  );
}

/**
 * The limits.* settings as a table or cards. No checkboxes: each limit saves on its own as you change it,
 * and there's no action that makes sense for several caps at once.
 */
function LimitsList({ ws, defs, nowFor }: { ws: string; defs: SettingMeta[]; nowFor: Record<string, string | undefined> }) {
  const resolved = useResolved(ws);
  const [view, setView] = useViewMode("limits", "table");
  const [sort, setSort] = useState<SortState | null>(null);
  const r = (d: SettingMeta) => resolved.data?.[d.key];
  const lockOf = (d: SettingMeta) => {
    const l = r(d)?.locked_by;
    return l && l.layer !== "tenant" ? l : undefined;
  };
  const lockCell = (d: SettingMeta) => {
    const l = lockOf(d);
    return l ? <LockBadge layer={layerWord(l.layer)} by={l.by} /> : null;
  };
  const columns: Column<SettingMeta>[] = [
    {
      id: "limit",
      header: "Limit",
      sortValue: (d) => d.label,
      className: "whitespace-normal",
      cell: (d) => (
        <>
          <label htmlFor={`limit-${d.key}`} className="font-medium">
            {d.label}
          </label>
          {d.help && <p className="hidden text-xs text-muted-foreground @3xl:block">{d.help}</p>}
        </>
      ),
    },
    { id: "value", header: "Value", sortValue: (d) => (typeof r(d)?.value === "number" ? (r(d)!.value as number) : null), cell: (d) => <LimitControl ws={ws} def={d} /> },
    { id: "now", header: "Now", hideBelow: "@xl", sortValue: (d) => nowFor[d.key] ?? null, className: "text-muted-foreground", cell: (d) => nowFor[d.key] ?? "—" },
    { id: "lock", header: <span className="sr-only">Lock</span>, align: "right", cell: lockCell },
  ];
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0">
          <h2 id="limits-h" className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <Gauge className="size-4" aria-hidden /> Limits
          </h2>
          <p className="text-xs text-muted-foreground">Checked before a run starts and while it runs. Empty means no limit.</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>
      {view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Limits" rows={defs} columns={columns} rowId={(d) => d.key} rowLabel={(d) => d.label} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(defs, columns, sort).map((d) => (
            <Card key={d.key} size="sm" className="min-w-0">
              <CardHeader>
                <CardTitle>
                  <label htmlFor={`limit-${d.key}`}>{d.label}</label>
                </CardTitle>
                {d.help && <CardDescription className="text-xs">{d.help}</CardDescription>}
                <CardAction>{lockCell(d)}</CardAction>
              </CardHeader>
              <CardContent className="space-y-2">
                <LimitControl ws={ws} def={d} />
                {nowFor[d.key] && <p className="text-xs text-muted-foreground">{nowFor[d.key]}</p>}
              </CardContent>
            </Card>
          ))}
        </CardGrid>
      )}
    </>
  );
}

// ───────────────────────── guardrail events ─────────────────────────

type EventKind = "redacted" | "post_blocked" | "other";
const kindOf = (e: GuardrailEvent): EventKind => (e.action === "guardrail.redacted" ? "redacted" : e.action === "guardrail.post_blocked" ? "post_blocked" : "other");
const KIND: Record<EventKind, { label: string; icon: LucideIcon }> = {
  redacted: { label: "Redacted", icon: EyeOff },
  post_blocked: { label: "Post blocked", icon: Ban },
  other: { label: "Other", icon: ShieldX },
};

function KindIcon({ e }: { e: GuardrailEvent }) {
  const Icon = KIND[kindOf(e)].icon;
  return (
    <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted">
      <Icon className="size-3.5 text-muted-foreground" aria-hidden />
    </span>
  );
}

/**
 * Recent guardrail entries from the audit log, as a table or cards. Read-only, so no checkboxes:
 * there's nothing to do to several audit entries at once.
 */
function GuardrailEvents({ ws, events }: { ws: string; events: UseQueryResult<GuardrailEvent[], Error> }) {
  const [kinds, setKinds] = useUrlList("kind");
  const [view, setView] = useViewMode("guardrail-events", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "when", dir: "desc" });
  const all = events.data ?? [];
  const shown = all.filter((e) => !kinds.length || kinds.includes(kindOf(e)));
  const kindCount = countBy(all, kindOf);
  const kindOpts: FilterOption[] = (Object.keys(KIND) as EventKind[]).filter((k) => kindCount.has(k)).map((k) => {
    const Icon = KIND[k].icon;
    return { value: k, label: KIND[k].label, icon: <Icon />, count: kindCount.get(k) };
  });
  const review = (e: GuardrailEvent) =>
    e.target ? (
      <Link to="/w/$ws/reviews/$id" params={{ ws, id: e.target }} className="relative block min-w-0 truncate font-mono text-xs underline-offset-2 hover:underline" onClick={(ev) => ev.stopPropagation()}>
        {e.target}
      </Link>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  const columns: Column<GuardrailEvent>[] = [
    {
      id: "event",
      header: "Event",
      sortValue: eventText,
      className: "w-full max-w-0",
      cell: (e) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <KindIcon e={e} />
          <span className="truncate">{eventText(e)}</span>
        </div>
      ),
    },
    { id: "review", header: "Review", hideBelow: "@xl", sortValue: (e) => e.target, className: "max-w-48", cell: review },
    { id: "when", header: "When", sortValue: (e) => e.at, className: "text-muted-foreground", cell: (e) => ago(e.at) },
  ];
  return (
    <section className="space-y-3" aria-labelledby="events-h">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0">
          <h2 id="events-h" className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <ShieldCheck className="size-4" aria-hidden /> Recent guardrail events
          </h2>
          <p className="text-xs text-muted-foreground">From this workspace's audit log.</p>
        </div>
        <MultiSelectFilter label="Kind" icon={ShieldCheck} options={kindOpts} value={kinds} onChange={setKinds} />
        <div className="ml-auto flex items-center gap-2">
          {events.data && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {shown.length} of {all.length}
            </span>
          )}
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>
      {events.error ? (
        <LoadError what="guardrail events" error={events.error} onRetry={() => events.refetch()} />
      ) : !events.data ? (
        <Skeleton className="h-24 rounded-xl" />
      ) : all.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ShieldCheck />
              </EmptyMedia>
              <EmptyTitle>Nothing yet</EmptyTitle>
              <EmptyDescription>Redactions and blocked posts show here.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Recent guardrail events" rows={shown} columns={columns} rowId={(e) => String(e.id)} rowLabel={eventText} sort={sort} onSortChange={setSort} empty="No events of this kind." />
        </Card>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">No events of this kind.</p>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((e) => (
            <Card key={e.id} size="sm" className="min-w-0">
              <CardHeader>
                <CardTitle className="flex min-w-0 items-center gap-2.5">
                  <KindIcon e={e} />
                  <span className="min-w-0 leading-snug">{eventText(e)}</span>
                </CardTitle>
                <CardAction className="text-xs text-muted-foreground">{ago(e.at)}</CardAction>
              </CardHeader>
              <CardContent>{review(e)}</CardContent>
            </Card>
          ))}
        </CardGrid>
      )}
    </section>
  );
}

function InstanceValue({ ws, def }: { ws: string; def: SettingMeta | undefined }) {
  const s = useTenantSetting(ws, def?.key ?? "");
  if (!def) return null;
  return (
    <div className="flex items-baseline justify-between gap-3 text-xs">
      <span className="text-muted-foreground">{def.label}</span>
      <span className="truncate font-medium">{s.loading ? "…" : formatValue(def, s.value)}</span>
    </div>
  );
}

/** The workspace-wide instruction: a textarea saved with a button, since it's long text. */
function InstructionSetting({ ws, def }: { ws: string; def: SettingMeta | undefined }) {
  const s = useTenantSetting(ws, def?.key ?? "");
  const [draft, setDraft] = useState<string | null>(null);
  const own = (s.entry?.value as string | undefined) ?? "";
  const text = draft ?? own;
  if (!def) return null;
  return (
    <form
      className="space-y-2 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        s.set(text.trim() ? text : null, {
          onSuccess: () => (setDraft(null), toast.success("Instruction saved", { description: "Added to every agent's instructions from the next run." })),
          onError: (err) => toast.error("Couldn't save the instruction", { description: err.message }),
        });
      }}
    >
      <div className="flex items-center gap-2">
        <label htmlFor="ws-instruction" className="text-sm font-medium">
          Workspace-wide instruction
        </label>
        {s.lockedAbove && <LockBadge layer={layerWord(s.lockedAbove.layer)} by={s.lockedAbove.by} />}
      </div>
      <Textarea id="ws-instruction" rows={4} value={text} disabled={!!s.lockedAbove || s.loading} onChange={(e) => setDraft(e.target.value)} placeholder="e.g. Money is in integer cents. Flag any float arithmetic on amounts." />
      <p className="text-xs text-muted-foreground">{def.help} Repo policies add their own after it.</p>
      <Button type="submit" size="sm" variant="outline" disabled={draft === null || draft === own || s.pending}>
        {s.pending ? <Spinner data-icon="inline-start" /> : <MessageSquareText data-icon="inline-start" />} Save instruction
      </Button>
    </form>
  );
}
