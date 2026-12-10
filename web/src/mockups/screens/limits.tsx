import { Ban, Bell, Braces, Briefcase, Building2, CalendarClock, ChartColumn, CircleAlert, CircleDollarSign, Cloud, Database, Download, EyeOff, FileClock, FileLock, FileX, FolderGit2, Gauge, Globe, HardDrive, Info, KeyRound, LockKeyhole, LogIn, type LucideIcon, Mail, MessageSquareText, OctagonAlert, OctagonX, Package, Pencil, Plus, Send, ShieldCheck, ShieldX, Timer, Trash2, TriangleAlert, User, UsersRound, Webhook, X, Zap } from "lucide-react";
import { type ComponentProps, type ReactElement, type ReactNode, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { allowedConnectors, blockedRepos, budgets, type Edition, forbiddenPatterns, guardrailEvents, limits, modelConnectors, neverSendPaths, orgInstruction, rateLimits, redactionRules, repos, repoScope, severities } from "../data";
import { Code, HostIcon, Locked, LockBadge, Meter, PageHeader } from "../kit";
import { useNav } from "../lib/nav";

// ───────────────────────── helpers ─────────────────────────

function BusyButton({ children, icon, onDone, ms = 900, ...props }: Omit<ComponentProps<typeof Button>, "onClick"> & { icon?: ReactNode; onDone: () => void; ms?: number }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      {...props}
      disabled={busy || props.disabled}
      onClick={() => {
        setBusy(true);
        setTimeout(() => {
          setBusy(false);
          onDone();
        }, ms);
      }}
    >
      {busy ? <Spinner data-icon="inline-start" /> : icon}
      {children}
    </Button>
  );
}

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function SeverityIcon({ severity }: { severity: string }) {
  if (severity === "critical") return <OctagonAlert className="text-destructive" />;
  if (severity === "major") return <TriangleAlert className="text-amber-600 dark:text-amber-400" />;
  if (severity === "minor") return <CircleAlert className="text-sky-600 dark:text-sky-400" />;
  return <Info className="text-muted-foreground" />;
}

/** Redaction pattern → icon. Patterns named after a product get its mark. */
const redactionBrand: Partial<Record<string, BrandId>> = { "AWS access keys": "aws", "GitHub tokens": "github" };
function RedactionIcon({ name }: { name: string }) {
  const brand = redactionBrand[name];
  if (brand) return <BrandIcon brand={brand} tone="mono" className="text-muted-foreground" />;
  const Icon = /email/i.test(name) ? Mail : /\.env/.test(name) ? FileLock : /hostname/i.test(name) ? Globe : KeyRound;
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}

/** Rate-limit row → icon. Slack commands get the Slack mark. */
function RateIcon({ label }: { label: string }) {
  if (/slack/i.test(label)) return <BrandIcon brand="slack" tone="mono" className="text-muted-foreground" />;
  const Icon = /trigger/i.test(label) ? Webhook : /sign-in|unlock/i.test(label) ? LogIn : Braces;
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}

function BudgetScopeIcon({ scope }: { scope: string }) {
  const Icon = scope.startsWith("Org") ? Building2 : scope.startsWith("Team") ? UsersRound : scope.startsWith("Member") ? User : Briefcase;
  return <Icon className="size-3.5 shrink-0" />;
}

function SettingRow({ id, label, description, children }: { id?: string; label: string; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="min-w-0 space-y-0.5">
        <Label htmlFor={id} className="text-sm">{label}</Label>
        {description && <div className="text-xs text-muted-foreground">{description}</div>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

function ChipList({ items, onRemove, mono = true, icon }: { items: string[]; onRemove: (x: string) => void; mono?: boolean; icon?: (x: string) => ReactNode }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((x) => (
        <Badge key={x} variant="outline" className={mono ? "max-w-full gap-1 pr-1 font-mono" : "max-w-full gap-1 pr-1"}>
          {icon?.(x)}
          <span className="truncate">{x}</span>
          <Tip label="Remove">
            <Button variant="ghost" size="icon-xs" className="size-4" aria-label={`Remove ${x}`} onClick={() => onRemove(x)}>
              <X />
            </Button>
          </Tip>
        </Badge>
      ))}
    </div>
  );
}

function AddInline({ placeholder, onAdd, mono = true }: { placeholder: string; onAdd: (v: string) => void; mono?: boolean }) {
  const [v, setV] = useState("");
  return (
    <div className="flex gap-2">
      <Input className={mono ? "font-mono text-xs" : undefined} placeholder={placeholder} value={v} onChange={(e) => setV(e.target.value)} aria-label={placeholder} />
      <Button
        variant="outline"
        disabled={!v.trim()}
        onClick={() => {
          onAdd(v.trim());
          setV("");
        }}
      >
        <Plus data-icon="inline-start" /> Add
      </Button>
    </div>
  );
}

function Summary({ title, icon: Icon, summary }: { title: string; icon: LucideIcon; summary: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5 pr-2 sm:flex-row sm:items-center sm:justify-between">
      <span className="flex items-center gap-2">
        <Icon className="size-4 shrink-0 text-muted-foreground" /> {title}
      </span>
      <span className="text-xs font-normal text-muted-foreground">{summary}</span>
    </span>
  );
}

function scopeLabel(scope: string, edition: Edition) {
  if (edition === "personal") return "workspace";
  return scope;
}

function lockFor(scope: string, edition: Edition) {
  if (edition === "personal") return { layer: "workspace Personal", by: "you" };
  if (scope === "org") return { layer: "org Acme Inc.", by: "Maya Chen" };
  if (scope === "team Web") return { layer: "team Web", by: "Liam O'Brien" };
  return { layer: scope, by: "Arjun Mehta" };
}

function nsLock(layer: string, edition: Edition) {
  if (edition === "personal") return { layer: "workspace Personal", by: layer === "instance" ? "corev defaults" : "you" };
  if (layer === "instance") return { layer: "instance", by: "setup" };
  if (layer === "org") return { layer: "org Acme Inc.", by: "Maya Chen" };
  return { layer, by: "Kenji Tanaka" };
}

function eventIcon(text: string) {
  if (text.includes("redacted")) return EyeOff;
  if (text.startsWith("Post blocked")) return Ban;
  if (text.startsWith("Forbidden")) return ShieldX;
  if (text.includes("budget")) return CircleDollarSign;
  return FileX;
}

// ───────────────────────── add pattern ─────────────────────────

function AddPatternDialog({ open, onOpenChange, onAdd }: { open: boolean; onOpenChange: (o: boolean) => void; onAdd: (name: string, example: string) => void }) {
  const [name, setName] = useState("");
  const [pattern, setPattern] = useState("");
  const [result, setResult] = useState<string | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setName("");
          setPattern("");
          setResult(null);
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a redaction pattern</DialogTitle>
          <DialogDescription>Matches are masked in diffs and files before anything goes to a model.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="rp-name">Name</FieldLabel>
            <Input id="rp-name" placeholder="e.g. Stripe secret keys" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="rp-pattern">Regular expression</FieldLabel>
            <Input id="rp-pattern" className="font-mono text-xs" placeholder="sk_live_[0-9a-zA-Z]{24,}" value={pattern} onChange={(e) => setPattern(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="rp-sample">Try it on a sample</FieldLabel>
            <Textarea id="rp-sample" className="font-mono text-xs" rows={3} defaultValue={'const key = "sk_live_51Hx…";\nSTRIPE_KEY=sk_live_9Qa…'} />
            {result && <FieldDescription>{result}</FieldDescription>}
          </Field>
        </FieldGroup>
        <DialogFooter>
          <BusyButton variant="outline" icon={<Zap data-icon="inline-start" />} disabled={!pattern} ms={600} onDone={() => setResult("2 matches on 2 lines. Both would be masked.")}>
            Test
          </BusyButton>
          <Button
            disabled={!name || !pattern}
            onClick={() => {
              onAdd(name, pattern);
              onOpenChange(false);
              setName("");
              setPattern("");
              setResult(null);
            }}
          >
            <Plus data-icon="inline-start" /> Add pattern
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ───────────────────────── page ─────────────────────────

export default function Screen() {
  const { edition } = useNav();
  // Remount on edition switch so edition-seeded state resets.
  return <LimitsPage key={edition} />;
}

function LimitsPage() {
  const { edition, go } = useNav();
  const enterprise = edition === "enterprise";
  const tenantName = enterprise ? "Acme Inc." : "this workspace";

  const [rules, setRules] = useState(() => redactionRules.map((r) => ({ ...r, on: true })));
  const [addingPattern, setAddingPattern] = useState(false);
  const [ns, setNs] = useState(() => neverSendPaths.filter((p) => enterprise || !p.layer.startsWith("team")));
  const [allowed, setAllowed] = useState(() => new Set(allowedConnectors[edition]));
  const [localOnly, setLocalOnly] = useState(false);
  const [blocked, setBlocked] = useState(blockedRepos[edition]);
  const [scope, setScope] = useState(repoScope[edition]);
  const [forbidden, setForbidden] = useState(forbiddenPatterns);

  const myBudgets = budgets.filter((b) => b.editions.includes(edition));
  const totalHits = rules.reduce((n, r) => n + r.hits30d, 0);
  const lockedNs = ns.filter((p) => p.locked).length;

  return (
    <>
      <PageHeader
        title="Limits & guardrails"
        description={`Spending caps, run limits, and the checks that run before anything reaches a model or a pull request. They apply to ${tenantName}${enterprise ? " and can be locked for teams and repos in Policies" : ""}.`}
        actions={
          <Button variant="outline" onClick={() => go("usage")}>
            <ChartColumn data-icon="inline-start" /> View usage
          </Button>
        }
      />

      <section className="mb-8 space-y-3">
        <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <CircleDollarSign className="size-4" /> Budgets
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {myBudgets.map((b) => {
            const pct = Math.round((b.used / b.limit) * 100);
            const fmt = (n: number) => (b.unit === "$" ? `$${n.toFixed(2)}` : `${n}M`);
            return (
              <Card key={`${b.scope}-${b.period}`} size="sm">
                <CardHeader>
                  <CardDescription className="flex min-w-0 items-center gap-1.5">
                    <BudgetScopeIcon scope={b.scope} />
                    <span className="truncate">{b.scope}</span>
                  </CardDescription>
                  <CardTitle className="text-lg tabular-nums">
                    {fmt(b.used)} <span className="text-sm font-normal text-muted-foreground">of {b.unit === "$" ? `$${b.limit}` : `${b.limit}M tokens`}</span>
                  </CardTitle>
                  <CardAction>
                    <Badge variant="outline" className="text-muted-foreground">
                      <CalendarClock /> {b.period}
                    </Badge>
                  </CardAction>
                </CardHeader>
                <CardContent className="space-y-2">
                  <Meter value={b.used} max={b.limit} />
                  <p className={pct >= 100 ? "flex items-center gap-1.5 text-xs text-destructive" : pct >= 80 ? "flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400" : "text-xs text-muted-foreground"}>
                    {pct >= 100 ? <OctagonX className="size-3.5 shrink-0" /> : pct >= 80 ? <TriangleAlert className="size-3.5 shrink-0" /> : null}
                    {pct >= 100 ? "Hard stop: new runs are refused" : pct >= 80 ? `${pct}% used · warning sent` : `${pct}% used`}
                  </p>
                </CardContent>
              </Card>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">
          At 80% a warning goes to the channels subscribed to budget alerts. At 100% new runs are refused, and running ones stop before their next model call.{" "}
          <Button variant="link" size="xs" className="h-auto px-0" onClick={() => go("alerts")}>
            <Bell data-icon="inline-start" /> Alert settings
          </Button>
        </p>
      </section>

      <section className="mb-8 grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="gap-0 py-0">
          <CardHeader className="border-b py-3">
            <CardTitle className="flex items-center gap-2">
              <Gauge className="size-4 text-muted-foreground" /> Limits
            </CardTitle>
            <CardDescription>Checked before a run starts and while it runs.</CardDescription>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Limit</TableHead>
                <TableHead>Value</TableHead>
                <TableHead className="hidden md:table-cell">Applies to</TableHead>
                <TableHead className="hidden sm:table-cell">Now</TableHead>
                <TableHead className="pr-4 text-right">
                  <span className="sr-only">Lock</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {limits.map((l) => {
                const value = enterprise ? l.value : l.value.replace(/\s*\(.*\)$/, "");
                const lock = lockFor(l.scope, edition);
                return (
                  <TableRow key={l.label}>
                    <TableCell className="pl-4 font-medium">{l.label}</TableCell>
                    <TableCell>
                      {l.locked ? (
                        <span className="text-muted-foreground">{value}</span>
                      ) : (
                        <Input aria-label={l.label} defaultValue={value} className="h-7 w-32 text-xs sm:w-44" />
                      )}
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">{scopeLabel(l.scope, edition)}</TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">{l.usage ?? "—"}</TableCell>
                    <TableCell className="pr-4 text-right">{l.locked && <LockBadge layer={lock.layer} by={lock.by} />}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="border-b py-3">
            <CardTitle className="flex items-center gap-2">
              <Timer className="size-4 text-muted-foreground" /> Rate limits
            </CardTitle>
            <CardDescription>Requests over the limit get a 429 and are logged.</CardDescription>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">What</TableHead>
                <TableHead>Limit</TableHead>
                <TableHead className="pr-4 text-right">Hits, 24 h</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rateLimits.map((r) => {
                const label = !enterprise && r.label === "Sign-in attempts" ? "Unlock attempts" : r.label;
                const value = enterprise ? r.value : r.value.replace("per member", "per allowed user");
                return (
                  <TableRow key={r.label}>
                    <TableCell className="max-w-[8rem] pl-4 font-medium sm:max-w-none">
                      <span className="flex min-w-0 items-center gap-2">
                        <RateIcon label={label} />
                        <span className="truncate">{label}</span>
                      </span>
                    </TableCell>
                    <TableCell className="text-xs whitespace-normal text-muted-foreground">{value}</TableCell>
                    <TableCell className="pr-4 text-right">
                      {r.hits24h > 0 ? <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">{r.hits24h}</Badge> : <span className="text-muted-foreground">0</span>}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      </section>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <ShieldCheck className="size-4" /> Guardrails
        </h2>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <Card className="py-0">
            <Accordion type="multiple" defaultValue={["redaction", "posting"]} className="px-4">
              <AccordionItem value="redaction">
                <AccordionTrigger className="py-4">
                  <Summary title="Secret & PII redaction" icon={EyeOff} summary={`${rules.filter((r) => r.on).length} of ${rules.length} patterns on · ${totalHits} hits in 30 days`} />
                </AccordionTrigger>
                <AccordionContent className="space-y-3 pb-4 [&_p:not(:last-child)]:mb-0">
                  <p className="text-xs text-muted-foreground">Values that match are masked in diffs and files before anything goes to a model. Masked values never appear in stored prompts.</p>
                  <div className="overflow-hidden rounded-lg border">
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead>Pattern</TableHead>
                          <TableHead className="hidden md:table-cell">Example</TableHead>
                          <TableHead className="text-right">Hits</TableHead>
                          <TableHead className="hidden sm:table-cell">Source</TableHead>
                          <TableHead className="text-right">On</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rules.map((r) => (
                          <TableRow key={r.name}>
                            <TableCell className="max-w-[10rem] font-medium sm:max-w-none">
                              <span className="flex min-w-0 items-center gap-2">
                                <RedactionIcon name={r.name} />
                                <span className="truncate">{r.name}</span>
                              </span>
                            </TableCell>
                            <TableCell className="hidden max-w-[14rem] truncate font-mono text-xs text-muted-foreground md:table-cell">{r.example}</TableCell>
                            <TableCell className="text-right tabular-nums">{r.hits30d}</TableCell>
                            <TableCell className="hidden sm:table-cell">
                              <Badge variant="outline" className="text-muted-foreground">
                                {r.builtin ? <Package /> : <Pencil />}
                                {r.builtin ? "Built-in" : "Custom"}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right">
                              <Switch checked={r.on} aria-label={`Redact ${r.name}`} onCheckedChange={(v) => setRules(rules.map((x) => (x.name === r.name ? { ...x, on: v } : x)))} />
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setAddingPattern(true)}>
                    <Plus data-icon="inline-start" /> Add pattern
                  </Button>
                </AccordionContent>
              </AccordionItem>

              <AccordionItem value="never-send">
                <AccordionTrigger className="py-4">
                  <Summary title="Never-send paths" icon={FileX} summary={`${ns.length} globs · ${lockedNs} locked`} />
                </AccordionTrigger>
                <AccordionContent className="space-y-3 pb-4 [&_p:not(:last-child)]:mb-0">
                  <p className="text-xs text-muted-foreground">Files matching these are never read by agents, even with read_file. They apply before repo exclusions.</p>
                  <div className="space-y-1.5">
                    {ns.map((p) => {
                      const lock = nsLock(p.layer, edition);
                      return (
                        <div key={p.glob} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5">
                          <span className="min-w-0 flex-1 break-all font-mono text-xs">{p.glob}</span>
                          {p.locked ? (
                            <LockBadge layer={lock.layer} by={lock.by} />
                          ) : (
                            <>
                              <Badge variant="outline" className="text-muted-foreground">{enterprise ? p.layer : "workspace"}</Badge>
                              <Tip label="Remove path">
                                <Button variant="ghost" size="icon-xs" aria-label={`Remove ${p.glob}`} onClick={() => setNs(ns.filter((x) => x.glob !== p.glob))}>
                                  <X />
                                </Button>
                              </Tip>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <AddInline placeholder="e.g. config/credentials/**" onAdd={(g) => setNs([...ns, { glob: g, layer: enterprise ? "org" : "workspace", locked: false }])} />
                </AccordionContent>
              </AccordionItem>

              <AccordionItem value="models">
                <AccordionTrigger className="py-4">
                  <Summary title="Model guardrails" icon={ShieldX} summary={localOnly ? "Local models only" : `${allowed.size} connectors allowed`} />
                </AccordionTrigger>
                <AccordionContent className="space-y-1 pb-4 [&_p:not(:last-child)]:mb-0">
                  <SettingRow id="local-only" label="Local models only" description="Only connectors marked local. Code never leaves your machines.">
                    <Switch id="local-only" checked={localOnly} onCheckedChange={setLocalOnly} />
                  </SettingRow>
                  <Separator />
                  <div className="space-y-2 py-3">
                    <Label className="text-sm">Allowed connectors</Label>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {modelConnectors.map((c) => {
                        const off = localOnly && c.kind === "hosted";
                        return (
                          <Label key={c.id} className="gap-2 rounded-md border px-2.5 py-2 font-normal" data-disabled={off ? "true" : undefined}>
                            <Checkbox
                              checked={allowed.has(c.id) && !off}
                              disabled={off}
                              onCheckedChange={(v) => {
                                const next = new Set(allowed);
                                if (v) next.add(c.id);
                                else next.delete(c.id);
                                setAllowed(next);
                              }}
                            />
                            <BrandIcon brand={guessBrand(c.preset)} />
                            <span className={off ? "min-w-0 flex-1 truncate text-muted-foreground" : "min-w-0 flex-1 truncate"}>{c.name}</span>
                            <Badge variant="outline" className="text-muted-foreground">
                              {c.kind === "local" ? <HardDrive /> : <Cloud />}
                              {c.kind === "local" ? "Local" : "Hosted"}
                            </Badge>
                          </Label>
                        );
                      })}
                    </div>
                    {localOnly && <p className="text-xs text-muted-foreground">Hosted connectors are off while local-only is on.</p>}
                  </div>
                  <Separator />
                  <SettingRow id="repo-model" label="Per-repo model choice" description="Repos can pick their own model from the allowed list.">
                    <Switch id="repo-model" defaultChecked />
                  </SettingRow>
                </AccordionContent>
              </AccordionItem>

              <AccordionItem value="posting">
                <AccordionTrigger className="py-4">
                  <Summary title="Posting rules" icon={Send} summary={`Approval required · cap 25 · ${blocked.length} blocked`} />
                </AccordionTrigger>
                <AccordionContent className="pb-4 [&_p:not(:last-child)]:mb-0">
                  <SettingRow id="require-approval" label="Require approval before posting" description="Turns auto-post off everywhere, whatever repos and runs pick.">
                    <Switch id="require-approval" defaultChecked />
                  </SettingRow>
                  <Separator />
                  <div className="space-y-2 py-3">
                    <Label className="text-sm">Repos where posting is blocked</Label>
                    <p className="text-xs text-muted-foreground">Reviews still run; results stay in corev.</p>
                    <ChipList
                      items={blocked}
                      onRemove={(x) => setBlocked(blocked.filter((b) => b !== x))}
                      icon={(x) => {
                        const host = repos.find((r) => r.name === x)?.host;
                        return host ? <HostIcon host={host} /> : <FolderGit2 />;
                      }}
                    />
                    <Select value="" onValueChange={(v) => v && !blocked.includes(v) && setBlocked([...blocked, v])}>
                      <SelectTrigger size="sm" className="w-full sm:w-60" aria-label="Block a repo">
                        <SelectValue placeholder="Block a repo…" />
                      </SelectTrigger>
                      <SelectContent>
                        {repos
                          .filter((r) => (enterprise ? r.host !== "local" : true) && !blocked.includes(r.name))
                          .map((r) => (
                            <SelectItem key={r.id} value={r.name}>
                              <HostIcon host={r.host} /> {r.name}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Separator />
                  <SettingRow id="cap" label="Comments per pull request" description="Findings past the cap go into the summary.">
                    <Input id="cap" type="number" defaultValue={25} className="h-8 w-24" />
                  </SettingRow>
                  <Separator />
                  <SettingRow id="min-sev" label="Minimum severity to post" description="Lower findings stay in corev.">
                    <Select defaultValue="minor">
                      <SelectTrigger id="min-sev" size="sm" className="w-32 capitalize">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {severities.map((s) => (
                          <SelectItem key={s} value={s} className="capitalize">
                            <SeverityIcon severity={s} /> {s}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </SettingRow>
                  <Separator />
                  <SettingRow id="ai-header" label="AI header on every post" description="The first line says AI agents wrote it and lists them.">
                    <Locked layer="corev · not configurable">
                      <Switch id="ai-header" checked disabled />
                    </Locked>
                  </SettingRow>
                </AccordionContent>
              </AccordionItem>

              <AccordionItem value="scope">
                <AccordionTrigger className="py-4">
                  <Summary title="Repo scope" icon={FolderGit2} summary={`${scope.length} patterns`} />
                </AccordionTrigger>
                <AccordionContent className="space-y-3 pb-4 [&_p:not(:last-child)]:mb-0">
                  <p className="text-xs text-muted-foreground">Runs on repos outside these are refused, whatever started them.{enterprise ? " Teams can narrow this further." : ""}</p>
                  <ChipList items={scope} onRemove={(x) => setScope(scope.filter((s) => s !== x))} />
                  <AddInline placeholder="owner/* or owner/repo" onAdd={(v) => setScope([...scope, v])} />
                </AccordionContent>
              </AccordionItem>

              <AccordionItem value="data">
                <AccordionTrigger className="py-4">
                  <Summary title="Data" icon={Database} summary={enterprise ? "Retention 30 days" : "Retention 90 days"} />
                </AccordionTrigger>
                <AccordionContent className="pb-4 [&_p:not(:last-child)]:mb-0">
                  <SettingRow id="retention" label="Retention" description="Stored diffs and prompts are deleted after this.">
                    <Select defaultValue={enterprise ? "30" : "90"}>
                      <SelectTrigger id="retention" size="sm" className="w-32">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["365", "1 year"], ["0", "Forever"]].map(([v, l]) => (
                          <SelectItem key={v} value={v}>{l}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </SettingRow>
                  <Separator />
                  <SettingRow id="findings-only" label="Store findings only" description="Keep findings and summaries. Drop diffs, file contents and prompts when a run ends.">
                    <Switch id="findings-only" />
                  </SettingRow>
                  <Separator />
                  <div className="flex flex-wrap gap-2 pt-3">
                    <BusyButton
                      variant="outline"
                      size="sm"
                      ms={1400}
                      icon={<Download data-icon="inline-start" />}
                      onDone={() => toast.success("Export ready", { description: `corev-${enterprise ? "acme" : "personal"}-2026-12-10.zip · 48 MB` })}
                    >
                      Export all data
                    </BusyButton>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="destructive" size="sm">
                          <Trash2 data-icon="inline-start" /> Delete all data
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>{enterprise ? "Delete all data for Acme Inc.?" : "Delete all data in this workspace?"}</AlertDialogTitle>
                          <AlertDialogDescription>
                            Reviews, findings, stored prompts and usage history are deleted. Connectors, agents and settings stay. This can't be undone.
                            {enterprise ? " The audit log records who did it." : ""}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction variant="destructive" onClick={() => toast.info("All review data deleted", { description: "Mock: nothing was deleted." })}>
                            <Trash2 data-icon="inline-start" /> Delete all data
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                </AccordionContent>
              </AccordionItem>

              {enterprise && (
                <AccordionItem value="access">
                  <AccordionTrigger className="py-4">
                    <Summary title="Access" icon={LockKeyhole} summary="2 IP ranges · sessions 7 days" />
                  </AccordionTrigger>
                  <AccordionContent className="pb-4 [&_p:not(:last-child)]:mb-0">
                    <div className="space-y-2 py-3">
                      <Label htmlFor="ip-allow" className="text-sm">IP allowlist</Label>
                      <Textarea id="ip-allow" className="font-mono text-xs" rows={3} defaultValue={"10.20.0.0/16\n198.51.100.0/24"} />
                      <p className="text-xs text-muted-foreground">One CIDR per line. Empty allows any address. Your address, 10.20.4.2, is in the list.</p>
                    </div>
                    <Separator />
                    <SettingRow id="session" label="Session lifetime" description="Members sign in again after this.">
                      <Select defaultValue="7d">
                        <SelectTrigger id="session" size="sm" className="w-32">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[["8h", "8 hours"], ["24h", "24 hours"], ["7d", "7 days"], ["30d", "30 days"]].map(([v, l]) => (
                            <SelectItem key={v} value={v}>{l}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </SettingRow>
                    <Separator />
                    <SettingRow id="idle" label="Idle timeout" description="Sign out after no activity for this long.">
                      <Select defaultValue="1h">
                        <SelectTrigger id="idle" size="sm" className="w-32">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[["15m", "15 min"], ["30m", "30 min"], ["1h", "1 hour"], ["4h", "4 hours"], ["never", "Never"]].map(([v, l]) => (
                            <SelectItem key={v} value={v}>{l}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </SettingRow>
                    <Separator />
                    <SettingRow id="sso" label="Required sign-in method" description="Members must use this to sign in to Acme Inc.">
                      <Select defaultValue="any">
                        <SelectTrigger id="sso" size="sm" className="w-44">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="any">
                            <KeyRound /> Any enabled method
                          </SelectItem>
                          <SelectItem value="okta">
                            <BrandIcon brand="okta" /> Okta (OIDC)
                          </SelectItem>
                          <SelectItem value="github">
                            <BrandIcon brand="github" /> GitHub
                          </SelectItem>
                          <SelectItem value="slack">
                            <BrandIcon brand="slack" /> Slack
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </SettingRow>
                  </AccordionContent>
                </AccordionItem>
              )}

              <AccordionItem value="content">
                <AccordionTrigger className="py-4">
                  <Summary title="Content" icon={MessageSquareText} summary={`Instruction set · ${forbidden.length} forbidden patterns`} />
                </AccordionTrigger>
                <AccordionContent className="space-y-4 pb-4 [&_p:not(:last-child)]:mb-0">
                  <div className="space-y-2">
                    <Label htmlFor="instruction" className="text-sm">{enterprise ? "Org-wide instruction" : "Workspace-wide instruction"}</Label>
                    <Textarea id="instruction" rows={4} defaultValue={orgInstruction} />
                    <p className="text-xs text-muted-foreground">Appended to every agent's prompt.</p>
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm">Forbidden suggestions</Label>
                    <p className="text-xs text-muted-foreground">The Verify step removes suggestions that match, and logs each removal.</p>
                    <ChipList items={forbidden} onRemove={(x) => setForbidden(forbidden.filter((f) => f !== x))} />
                    <AddInline placeholder="Text or regex" onAdd={(v) => setForbidden([...forbidden, v])} />
                  </div>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          </Card>

          <Card size="sm" className="h-fit xl:sticky xl:top-20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-muted-foreground" /> Recent guardrail events
              </CardTitle>
              <CardDescription>Each one is also written to the audit log.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-3">
                {guardrailEvents.map((e) => {
                  const Icon = eventIcon(e.text);
                  return (
                    <li key={`${e.at}-${e.repo}`} className="flex gap-2.5">
                      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-muted">
                        <Icon className="size-3.5 text-muted-foreground" />
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-sm leading-snug">{e.text}</p>
                        <p className="flex min-w-0 gap-1.5 text-xs text-muted-foreground">
                          <Code className="min-w-0 truncate">{e.repo}</Code>
                          <span className="shrink-0">{e.at}</span>
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </CardContent>
            {enterprise && (
              <CardFooter>
                <Button variant="link" size="sm" className="h-auto px-0" onClick={() => go("audit")}>
                  <FileClock data-icon="inline-start" /> Open the audit log
                </Button>
              </CardFooter>
            )}
          </Card>
        </div>
      </section>

      <AddPatternDialog
        open={addingPattern}
        onOpenChange={setAddingPattern}
        onAdd={(name, example) => {
          setRules([...rules, { name, example, hits30d: 0, builtin: false, on: true }]);
          toast.success(`Added “${name}”`, { description: "Applies from the next run." });
        }}
      />
    </>
  );
}
