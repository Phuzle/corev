import { cn } from "cn";
import { Ban, BookOpen, Bot, Building2, CalendarClock, CalendarX, Check, CircleCheck, Copy, Eye, FileClock, FilterX, GitPullRequest, KeyRound, type LucideIcon, Play, Plug, Plus, Search, SearchX, Send, Settings2, ShieldCheck, SquareTerminal, TriangleAlert, User, Users } from "lucide-react";
import { type ReactElement, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { apiTokens, currentUser, members, permissions } from "../../data";
import { PageHeader, PersonAvatar } from "../../kit";
import { useNav } from "../../lib/nav";

type Token = (typeof apiTokens)[number];

const permGroups = [...new Set(permissions.map((p) => p.group))];

const groupIcon: Record<string, LucideIcon> = { Organization: Building2, Configuration: Settings2, Reviews: GitPullRequest };

function GroupIcon({ group }: { group: string }) {
  const Icon = groupIcon[group] ?? ShieldCheck;
  return <Icon className="size-3.5" />;
}

/** What a scope is about. slack.manage names Slack, so it gets the Slack mark. */
const scopeIcon: Record<string, LucideIcon> = {
  "org.manage": Building2,
  "members.manage": Users,
  "audit.view": FileClock,
  "connectors.manage": Plug,
  "agents.manage": Bot,
  "skills.manage": BookOpen,
  "review.view": Eye,
  "review.run": Play,
  "review.post": Send,
  "review.autopost": Send,
};

/** Badges size lucide icons themselves; the brand mark needs its size passed. */
function ScopeIcon({ id, className }: { id: string; className?: string }) {
  if (id === "slack.manage") return <BrandIcon brand="slack" tone="mono" className={className ?? "size-3"} />;
  const Icon = scopeIcon[id] ?? ShieldCheck;
  return <Icon className={className} />;
}

function Tip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

const expiryLabel: Record<string, string> = { "30": "in 30 days", "90": "in 90 days", "365": "in 1 year", never: "never" };
const expiryDate: Record<string, string> = { "30": "9 Jan 2027", "90": "10 Mar 2027", "365": "10 Dec 2027", never: "never" };

function makeToken() {
  const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(36));
  const hex = Array.from(bytes.slice(0, 2), (b) => b.toString(16).padStart(2, "0")).join("");
  const rest = Array.from(bytes.slice(2), (b) => alphabet[b % alphabet.length]).join("");
  return `corev_pat_${hex}_${rest}`;
}

const usage: { id: string; label: string; brand?: BrandId; note: string; code: string }[] = [
  {
    id: "gha",
    label: "GitHub Action",
    brand: "githubactions",
    note: "Add the token as a repository secret named COREV_TOKEN.",
    code: `# .github/workflows/corev.yml
on: pull_request
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - uses: phuzle/corev-action@v1
        with:
          server: https://corev.acme.dev
          token: \${{ secrets.COREV_TOKEN }}
          group: Standard`,
  },
  {
    id: "gitlab",
    label: "GitLab CI",
    brand: "gitlab",
    note: "Add COREV_TOKEN as a masked CI/CD variable.",
    code: `# .gitlab-ci.yml
include:
  - remote: https://corev.acme.dev/ci/gitlab.yml

corev-review:
  extends: .corev-review
  variables:
    COREV_GROUP: Standard`,
  },
  {
    id: "cli",
    label: "CLI",
    note: "The CLI reads COREV_TOKEN and COREV_SERVER from the environment.",
    code: `export COREV_SERVER=https://corev.acme.dev
export COREV_TOKEN=corev_pat_…

corev review https://github.com/acme/payments/pull/482 --group "Payments strict"`,
  },
  {
    id: "mcp",
    label: "MCP server",
    brand: "mcp",
    note: "Gives Claude Code and other agents review_pr, get_review and list_findings. Scopes still apply.",
    code: `claude mcp add corev --transport http https://corev.acme.dev/mcp \\
  --header "Authorization: Bearer $COREV_TOKEN"`,
  },
];

export default function Screen() {
  const { go, screen, params } = useNav();
  const set = (k: string, v: string) => go(screen, { ...params, [k]: v });
  const [tokens, setTokens] = useState<Token[]>(apiTokens);
  const [revoking, setRevoking] = useState<Token | null>(null);
  const [q, setQ] = useState("");
  const byF = listParam(params, "by");
  const statusF = listParam(params, "status");
  const scopeF = listParam(params, "scope");
  const [view, setView] = useViewMode("org-tokens", "table");
  const [sort, setSort] = useState<SortState | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  // Revoked and expired tokens drop out of this mockup's list, so every row is active.
  const statusOf = (_t: Token) => "active";

  const s = q.trim().toLowerCase();
  const shown = tokens.filter(
    (t) =>
      (!byF.length || byF.includes(t.by)) &&
      (!statusF.length || statusF.includes(statusOf(t))) &&
      (!scopeF.length || t.scopes.some((x) => scopeF.includes(x))) &&
      (!s || t.name.toLowerCase().includes(s) || t.prefix.toLowerCase().includes(s)),
  );
  const picked = shown.filter((t) => selected.has(t.prefix));
  const clear = () => setSelected(new Set());
  const toggle = (id: string, on: boolean) => setSelected((x) => (on ? new Set(x).add(id) : new Set([...x].filter((y) => y !== id))));
  const filtered = !!(s || byF.length || statusF.length || scopeF.length);
  const resetFilters = () => {
    setQ("");
    go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => !["by", "status", "scope"].includes(k))));
  };

  const byCount = countBy(tokens, (t) => t.by);
  const byOpts: FilterOption[] = [...byCount].map(([name, n]) => {
    const m = members.find((x) => x.name === name);
    return { value: name, label: name, hint: m?.email, avatar: { initials: m?.initials ?? name.slice(0, 2).toUpperCase() }, count: n };
  });
  const statusCount = countBy(tokens, statusOf);
  const statusOpts: FilterOption[] = [
    { value: "active", label: "Active", icon: <CircleCheck />, count: statusCount.get("active") ?? 0 },
    { value: "expired", label: "Expired", icon: <CalendarX />, count: 0 },
    { value: "revoked", label: "Revoked", icon: <Ban />, count: 0 },
  ];
  const scopeCount = countBy(tokens, (t) => t.scopes);
  const scopeOpts: FilterOption[] = [...scopeCount].map(([id, n]) => ({ value: id, label: id, hint: permissions.find((p) => p.id === id)?.label, icon: <ScopeIcon id={id} />, count: n }));

  const creator = (t: Token) => {
    const m = members.find((x) => x.name === t.by);
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <PersonAvatar initials={m?.initials ?? t.by.slice(0, 2).toUpperCase()} className="size-5" />
        <span className="truncate">{t.by}</span>
      </span>
    );
  };
  const scopes = (t: Token) => (
    <div className="flex flex-wrap gap-1">
      {t.scopes.map((x) => (
        <Badge key={x} variant="outline" className="font-mono">
          <ScopeIcon id={x} /> {x}
        </Badge>
      ))}
    </div>
  );
  const revokeButton = (t: Token) => (
    <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" aria-label={`Revoke ${t.name}`} onClick={() => setRevoking(t)}>
      <Ban /> <span className="hidden sm:inline">Revoke</span>
    </Button>
  );

  const columns: Column<Token>[] = [
    {
      id: "name",
      header: "Token",
      sortValue: (t) => t.name,
      className: "w-full max-w-0",
      cell: (t) => (
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-1.5">
            <BrandIcon brand={guessBrand(t.name)} tone="mono" fallback={KeyRound} className="shrink-0 text-muted-foreground" />
            <span className="truncate font-medium">{t.name}</span>
          </div>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="font-mono">{t.prefix}…</span>
            <span className="truncate">· {countOf(t.scopes.length, "scope")}</span>
          </div>
        </div>
      ),
    },
    { id: "scopes", header: "Scopes", hideBelow: "@5xl", sortValue: (t) => t.scopes.length, className: "max-w-72 whitespace-normal", cell: scopes },
    { id: "by", header: "Created by", hideBelow: "@2xl", sortValue: (t) => t.by, className: "max-w-48", cell: creator },
    { id: "created", header: "Created", hideBelow: "@4xl", className: "text-muted-foreground", cell: (t) => t.created },
    { id: "used", header: "Last used", className: "text-muted-foreground", cell: (t) => t.lastUsed },
    { id: "expires", header: "Expires", hideBelow: "@3xl", className: "text-muted-foreground", cell: (t) => t.expires },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: revokeButton },
  ];

  return (
    <>
      <PageHeader
        title="API tokens"
        description="Scoped tokens for CI, the CLI and the MCP server. Each one acts in Acme Inc. with only the scopes you give it."
        actions={<NewToken onCreate={(t) => setTokens((ts) => [t, ...ts])} />}
      />

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="h-8 w-full sm:w-64">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search name or prefix" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tokens" />
          </InputGroup>
          <MultiSelectFilter label="Created by" icon={User} options={byOpts} value={byF} onChange={(v) => set("by", joinParam(v))} />
          <MultiSelectFilter label="Status" icon={CircleCheck} options={statusOpts} value={statusF} onChange={(v) => set("status", joinParam(v))} />
          <MultiSelectFilter label="Scope" icon={ShieldCheck} options={scopeOpts} value={scopeF} onChange={(v) => set("scope", joinParam(v))} />
          {filtered && (
            <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
              Reset
            </Button>
          )}
          <div className="flex items-center gap-2 sm:ml-auto">
            <span className="text-xs text-muted-foreground tabular-nums">
              {shown.length} of {tokens.length}
            </span>
            {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>

        {tokens.length === 0 ? (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KeyRound />
                </EmptyMedia>
                <EmptyTitle>No tokens</EmptyTitle>
                <EmptyDescription>Create one for a pipeline, the CLI or an agent.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          </Card>
        ) : shown.length === 0 ? (
          <Card>
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchX />
                </EmptyMedia>
                <EmptyTitle>No tokens match</EmptyTitle>
                <EmptyDescription>Try another name, creator, status or scope.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" size="sm" onClick={resetFilters}>
                  <FilterX /> Clear filters
                </Button>
              </EmptyContent>
            </Empty>
          </Card>
        ) : view === "table" ? (
          <Card className="gap-0 py-0">
            <DataTable label="API tokens" rows={shown} columns={columns} rowId={(t) => t.prefix} rowLabel={(t) => t.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
          </Card>
        ) : (
          <CardGrid>
            {sortRows(shown, columns, sort).map((t) => (
              <Card key={t.prefix} size="sm" className={cn("min-w-0", selected.has(t.prefix) && "border-primary ring-1 ring-primary/30")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2">
                    <CardCheck checked={selected.has(t.prefix)} onChange={(v) => toggle(t.prefix, v)} label={t.name} />
                    <BrandIcon brand={guessBrand(t.name)} tone="mono" fallback={KeyRound} className="shrink-0 text-muted-foreground" />
                    <span className="truncate">{t.name}</span>
                  </CardTitle>
                  <CardDescription className="font-mono text-xs">{t.prefix}…</CardDescription>
                  <CardAction>{revokeButton(t)}</CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {scopes(t)}
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {creator(t)}
                    <span>
                      Used {t.lastUsed} · expires {t.expires}
                    </span>
                  </div>
                </CardContent>
              </Card>
            ))}
          </CardGrid>
        )}

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="size-4 text-muted-foreground" /> Using a token
            </CardTitle>
            <CardDescription>Send it as a bearer token. Every call is checked against its scopes and logged in the audit log.</CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="gha">
              <TabsList className="no-scrollbar w-full justify-start overflow-x-auto overflow-y-hidden sm:w-fit">
                {usage.map((u) => (
                  <TabsTrigger key={u.id} value={u.id} className="flex-none">
                    {u.brand ? <BrandIcon brand={u.brand} /> : <SquareTerminal />} {u.label}
                  </TabsTrigger>
                ))}
              </TabsList>
              {usage.map((u) => (
                <TabsContent key={u.id} value={u.id} className="flex min-w-0 flex-col gap-2 pt-2">
                  <p className="text-sm text-muted-foreground">{u.note}</p>
                  <div className="relative min-w-0">
                    <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 pr-12 font-mono text-xs leading-relaxed">{u.code}</pre>
                    <Tip label="Copy snippet">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="absolute top-2 right-2"
                        aria-label="Copy snippet"
                        onClick={() => {
                          void navigator.clipboard?.writeText(u.code).catch(() => undefined);
                          toast.info("Snippet copied");
                        }}
                      >
                        <Copy />
                      </Button>
                    </Tip>
                  </div>
                </TabsContent>
              ))}
            </Tabs>
          </CardContent>
        </Card>
      </div>

      <BulkBar count={picked.length} onClear={clear}>
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" onClick={() => setConfirmRevoke(true)}>
          <Ban /> Revoke
        </Button>
      </BulkBar>
      <ConfirmBulk
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        title={`Revoke ${countOf(picked.length, "token")}?`}
        confirm="Revoke"
        onConfirm={() => {
          setTokens((ts) => ts.filter((t) => !selected.has(t.prefix)));
          toast.success(`Revoked ${countOf(picked.length, "token")}`, { description: "Recorded in the audit log." });
          clear();
          setConfirmRevoke(false);
        }}
      >
        Anything using them gets 401 from its next request. This can't be undone. Tokens that are already off, or that you can't revoke, are skipped.
      </ConfirmBulk>

      <AlertDialog open={!!revoking} onOpenChange={(o) => !o && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke "{revoking?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              Anything using <span className="font-mono">{revoking?.prefix}…</span> gets 401 from its next request. This can't be undone; create a new token to replace it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (!revoking) return;
                setTokens((ts) => ts.filter((t) => t.prefix !== revoking.prefix));
                toast.success(`Revoked ${revoking.prefix}…`, { description: "Recorded in the audit log." });
              }}
            >
              <Ban /> Revoke
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function NewToken({ onCreate }: { onCreate: (t: Token) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["review.view", "review.run"]);
  const [expiry, setExpiry] = useState("90");
  const [saving, setSaving] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const onOpenChange = (o: boolean) => {
    setOpen(o);
    if (!o) {
      setSecret(null);
      setCopied(false);
      setName("");
      setScopes(["review.view", "review.run"]);
    }
  };

  const create = () => {
    if (!scopes.length) {
      toast.error("Pick at least one scope");
      return;
    }
    setSaving(true);
    setTimeout(() => {
      const full = makeToken();
      onCreate({
        name: name.trim() || "Untitled token",
        prefix: full.slice(0, 14),
        scopes,
        by: currentUser.name,
        created: "10 Dec 2026",
        lastUsed: "never",
        expires: expiryDate[expiry],
      });
      setSecret(full);
      setSaving(false);
    }, 800);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button>
          <Plus /> New token
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{secret ? "Copy your token" : "New API token"}</DialogTitle>
          <DialogDescription>{secret ? `${name.trim() || "Untitled token"} · expires ${expiryLabel[expiry]}` : "Give it the fewest scopes the job needs."}</DialogDescription>
        </DialogHeader>

        {secret ? (
          <div className="flex flex-col gap-3">
            <InputGroup>
              <InputGroupInput readOnly value={secret} className="font-mono text-xs" aria-label="New API token" onFocus={(e) => e.currentTarget.select()} />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  onClick={() => {
                    void navigator.clipboard?.writeText(secret).catch(() => undefined);
                    setCopied(true);
                    toast.info("Token copied");
                  }}
                >
                  {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <Alert>
              <TriangleAlert />
              <AlertTitle>You won't see it again</AlertTitle>
              <AlertDescription>corev stores only a hash. After you close this, the list shows just {secret.slice(0, 14)}….</AlertDescription>
            </Alert>
          </div>
        ) : (
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="tok-name">Name</FieldLabel>
              <Input id="tok-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="GitHub Actions · acme/web" />
              <FieldDescription>Say where it's used, so someone can tell what breaks if it's revoked.</FieldDescription>
            </Field>
            <FieldSet>
              <FieldLegend variant="label">Scopes</FieldLegend>
              <div className="flex flex-col gap-3">
                {permGroups.map((g) => (
                  <div key={g} className="flex flex-col gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <GroupIcon group={g} /> {g}
                    </span>
                    {permissions
                      .filter((p) => p.group === g)
                      .map((p) => (
                        <Field key={p.id} orientation="horizontal">
                          <Checkbox id={`scope-${p.id}`} checked={scopes.includes(p.id)} onCheckedChange={(v) => setScopes((s) => (v ? [...s, p.id] : s.filter((x) => x !== p.id)))} />
                          <FieldLabel htmlFor={`scope-${p.id}`} className="min-w-0 flex-wrap gap-x-2 font-normal">
                            <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                              <ScopeIcon id={p.id} className="size-3.5 text-muted-foreground" /> {p.id}
                            </span>
                            <span className="text-muted-foreground">{p.label}</span>
                          </FieldLabel>
                        </Field>
                      ))}
                  </div>
                ))}
              </div>
            </FieldSet>
            <Field>
              <FieldLabel htmlFor="tok-exp">Expires</FieldLabel>
              <Select value={expiry} onValueChange={setExpiry}>
                <SelectTrigger id="tok-exp" className="w-full sm:w-48">
                  <CalendarClock className="text-muted-foreground" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="30">In 30 days</SelectItem>
                  <SelectItem value="90">In 90 days</SelectItem>
                  <SelectItem value="365">In 1 year</SelectItem>
                  <SelectItem value="never">Never</SelectItem>
                </SelectContent>
              </Select>
              {expiry === "never" && <FieldDescription>It works until someone revokes it.</FieldDescription>}
            </Field>
          </FieldGroup>
        )}

        <DialogFooter>
          {secret ? (
            <DialogClose asChild>
              <Button>
                <Check /> Done
              </Button>
            </DialogClose>
          ) : (
            <>
              <DialogClose asChild>
                <Button variant="outline">Cancel</Button>
              </DialogClose>
              <Button onClick={create} disabled={saving}>
                {saving ? <Spinner /> : <KeyRound />} Create token
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

