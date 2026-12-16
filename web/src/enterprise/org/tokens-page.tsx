import type { ApiTokenCreated, ApiTokenRow } from "@shared/orgs";
import { cn } from "cn";
import { Ban, CalendarClock, CalendarX, Check, CircleCheck, Copy, FilterX, KeyRound, Plus, Search, SearchX, ShieldCheck, SquareTerminal, TriangleAlert, User, UserX } from "lucide-react";
import { useState } from "react";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
import { CardCheck, ConfirmBulk, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { PageHeader } from "@/components/kit";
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
import { ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { copy, fmtDate, GroupIcon, MemberAvatar, PERM_GROUPS, PERM_META, PermIcon, personOption, Tip, useAccess, useMembers, useWs } from "./lib";

// API tokens (plan §6): scoped per org, for CI, the CLI and the MCP server. Each acts as its
// creator with only the scopes picked (never more than the creator can do), within their teams.

const expiryLabel: Record<string, string> = { "30": "in 30 days", "90": "in 90 days", "365": "in 1 year", never: "never" };

function usage(origin: string): { id: string; label: string; brand?: BrandId; note: string; code: string }[] {
  return [
    {
      id: "curl",
      label: "HTTP",
      note: "Send it as a bearer token. Writes also need the X-Corev: 1 header.",
      code: `curl -H "Authorization: Bearer $COREV_TOKEN" \\
  ${origin}/api/meta`,
    },
    {
      id: "gha",
      label: "GitHub Actions",
      brand: "githubactions",
      note: "Add the token as a repository secret named COREV_TOKEN.",
      code: `# .github/workflows/corev.yml
on: pull_request
jobs:
  review:
    runs-on: ubuntu-latest
    steps:
      - run: |
          curl -sf -X POST -H "Authorization: Bearer \${{ secrets.COREV_TOKEN }}" \\
            -H "X-Corev: 1" -H "Content-Type: application/json" \\
            -d '{"refs":["\${{ github.event.pull_request.html_url }}"]}' \\
            ${origin}/api/w/<org>/reviews`,
    },
    {
      id: "gitlab",
      label: "GitLab CI",
      brand: "gitlab",
      note: "Add COREV_TOKEN as a masked CI/CD variable.",
      code: `corev-review:
  rules: [{ if: $CI_MERGE_REQUEST_IID }]
  script:
    - >
      curl -sf -X POST -H "Authorization: Bearer $COREV_TOKEN"
      -H "X-Corev: 1" -H "Content-Type: application/json"
      -d "{\\"refs\\":[\\"$CI_MERGE_REQUEST_PROJECT_URL/-/merge_requests/$CI_MERGE_REQUEST_IID\\"]}"
      ${origin}/api/w/<org>/reviews`,
    },
  ];
}

type Status = ApiTokenRow["status"];
const STATUSES: Status[] = ["active", "expired", "revoked"];
const statusMeta: Record<Status, { label: string; icon: typeof Ban }> = { active: { label: "Active", icon: CircleCheck }, expired: { label: "Expired", icon: CalendarX }, revoked: { label: "Revoked", icon: Ban } };

function StatusBadge({ t }: { t: ApiTokenRow }) {
  if (t.status === "active") return null;
  return (
    <Badge variant="outline" className="text-muted-foreground">
      {t.status}
    </Badge>
  );
}

export default function TokensPage() {
  const ws = useWs();
  const access = useAccess(ws).data;
  const tokens = useWsQuery<ApiTokenRow[]>(ws, "/tokens", { key: ["org", "tokens"] });
  const people = useMembers(ws).data ?? [];
  const bulk = useBulk(ws);
  const [revoking, setRevoking] = useState<ApiTokenRow | null>(null);
  const [q, setQ] = useState("");
  const [byF, setByF] = useUrlList("by");
  const [statusF, setStatusF] = useUrlList("status");
  const [scopeF, setScopeF] = useUrlList("scope");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("org-tokens", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "created", dir: "asc" });
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const manage = !!access?.perms.includes("members.manage");
  const canMake = access?.kind === "user";
  const revoke = useWsMutation(ws, (t: ApiTokenRow) => api(wsPath(ws, `/tokens/${t.id}`), { method: "DELETE" }), { invalidate: [["org", "tokens"]], success: (_, t) => `Revoked ${t.prefix}…` });
  const examples = usage(window.location.origin);
  const avatarOf = new Map(people.map((m) => [m.id, m.avatar]));

  const all = tokens.data ?? [];
  const s = q.trim().toLowerCase();
  const shown = all.filter(
    (t) =>
      (!byF.length || byF.includes(t.created_by?.id ?? "none")) &&
      (!statusF.length || statusF.includes(t.status)) &&
      (!scopeF.length || t.scopes.some((x) => scopeF.includes(x))) &&
      (!s || t.name.toLowerCase().includes(s) || t.prefix.toLowerCase().includes(s)),
  );
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((t) => t.id));
  const picked = shown.filter((t) => selected.has(t.id));
  const filtered = !!(s || byF.length || statusF.length || scopeF.length);
  const resetFilters = () => {
    setQ("");
    clearUrl(["by", "status", "scope"]);
  };
  // The server lets anyone revoke their own tokens, and members.manage revoke anyone's.
  const mayRevoke = (t: ApiTokenRow) => t.status === "active" && (manage || (!!t.created_by && t.created_by.id === access?.id));
  const toRevoke = picked.filter(mayRevoke);
  const revokeAll = () =>
    void bulk
      .run(toRevoke, (t) => api(wsPath(ws, `/tokens/${t.id}`), { method: "DELETE" }), { done: (n) => `Revoked ${countOf(n, "token")}`, invalidate: [["org", "tokens"]], name: (t) => t.name })
      .then(() => (clear(), setConfirmRevoke(false)));

  const byCount = countBy(all, (t) => t.created_by?.id ?? "none");
  const byOpts: FilterOption[] = [...new Map(all.map((t) => [t.created_by?.id ?? "none", t.created_by])).entries()].map(([id, p]) =>
    p ? personOption({ ...p, avatar: avatarOf.get(p.id) }, byCount.get(id)) : { value: "none", label: "Nobody (left the org)", icon: <UserX />, count: byCount.get("none") },
  );
  const statusCount = countBy(all, (t) => t.status);
  const statusOpts: FilterOption[] = STATUSES.map((st) => {
    const I = statusMeta[st].icon;
    return { value: st, label: statusMeta[st].label, icon: <I />, count: statusCount.get(st) ?? 0 };
  });
  const scopeCount = countBy(all, (t) => t.scopes);
  const scopeOpts: FilterOption[] = Object.keys(PERM_META)
    .filter((p) => scopeCount.has(p))
    .map((p) => ({ value: p, label: p, hint: PERM_META[p]!.label, icon: <PermIcon id={p} />, count: scopeCount.get(p) }));

  const creator = (t: ApiTokenRow) =>
    t.created_by ? (
      <span className="flex min-w-0 items-center gap-1.5">
        <MemberAvatar name={t.created_by.name} email={t.created_by.email} src={avatarOf.get(t.created_by.id)} className="size-5" />
        <span className="truncate">{t.created_by.name || t.created_by.email}</span>
      </span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  const revokeButton = (t: ApiTokenRow) =>
    mayRevoke(t) && (
      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" aria-label={`Revoke ${t.name}`} onClick={() => setRevoking(t)}>
        <Ban /> <span className="hidden sm:inline">Revoke</span>
      </Button>
    );
  const scopes = (t: ApiTokenRow) => (
    <div className="flex flex-wrap gap-1">
      {t.scopes.map((x) => (
        <Badge key={x} variant="outline" className="font-mono">
          <PermIcon id={x} className="size-3" /> {x}
        </Badge>
      ))}
    </div>
  );

  const columns: Column<ApiTokenRow>[] = [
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
            <StatusBadge t={t} />
          </div>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="font-mono">{t.prefix}…</span>
            <span className="truncate">· {countOf(t.scopes.length, "scope")}</span>
          </div>
        </div>
      ),
    },
    { id: "scopes", header: "Scopes", hideBelow: "@5xl", sortValue: (t) => t.scopes.length, className: "max-w-72 whitespace-normal", cell: scopes },
    { id: "by", header: "Created by", hideBelow: "@2xl", sortValue: (t) => t.created_by?.name || t.created_by?.email || null, className: "max-w-48", cell: creator },
    { id: "created", header: "Created", hideBelow: "@4xl", sortValue: (t) => -t.created_at, className: "text-muted-foreground", cell: (t) => fmtDate(t.created_at) },
    { id: "used", header: "Last used", sortValue: (t) => (t.last_used ? -t.last_used : null), className: "text-muted-foreground", cell: (t) => (t.last_used ? ago(t.last_used) : "never") },
    {
      id: "expires",
      header: "Expires",
      hideBelow: "@3xl",
      sortValue: (t) => t.revoked_at ?? t.expires_at ?? null,
      className: "text-muted-foreground",
      cell: (t) => (t.revoked_at ? `revoked ${fmtDate(t.revoked_at)}` : fmtDate(t.expires_at)),
    },
    { id: "actions", header: <span className="sr-only">Actions</span>, align: "right", cell: revokeButton },
  ];

  return (
    <>
      <PageHeader
        title="API tokens"
        description={`Scoped tokens for CI, the CLI and the MCP server. Each one acts in this organization as the person who made it, with only the scopes you give it.${manage ? " You see everyone's tokens here." : ""}`}
        actions={canMake && <NewToken ws={ws} perms={access?.perms ?? []} />}
      />

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <InputGroup className="h-8 w-full sm:w-64">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search name or prefix" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tokens" />
          </InputGroup>
          {manage && <MultiSelectFilter label="Created by" icon={User} options={byOpts} value={byF} onChange={setByF} />}
          <MultiSelectFilter label="Status" icon={CircleCheck} options={statusOpts} value={statusF} onChange={setStatusF} />
          <MultiSelectFilter label="Scope" icon={ShieldCheck} options={scopeOpts} value={scopeF} onChange={setScopeF} />
          {filtered && (
            <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
              Reset
            </Button>
          )}
          <div className="flex items-center gap-2 sm:ml-auto">
            {tokens.data && (
              <span className="text-xs text-muted-foreground tabular-nums">
                {shown.length} of {all.length}
              </span>
            )}
            {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </div>
        </div>

        {tokens.error ? (
          <LoadError what="tokens" error={tokens.error} onRetry={() => void tokens.refetch()} />
        ) : tokens.isPending ? (
          <RowsSkeleton rows={3} />
        ) : all.length === 0 ? (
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
            <DataTable label="API tokens" rows={shown} columns={columns} rowId={(t) => t.id} rowLabel={(t) => t.name} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
          </Card>
        ) : (
          <CardGrid>
            {sortRows(shown, columns, sort).map((t) => (
              <Card key={t.id} size="sm" className={cn("min-w-0", selected.has(t.id) && "border-primary ring-1 ring-primary/30", t.status !== "active" && "text-muted-foreground")}>
                <CardHeader>
                  <CardTitle className="flex min-w-0 items-center gap-2">
                    <CardCheck checked={selected.has(t.id)} onChange={(v) => toggle(t.id, v)} label={t.name} />
                    <BrandIcon brand={guessBrand(t.name)} tone="mono" fallback={KeyRound} className="shrink-0 text-muted-foreground" />
                    <span className="truncate">{t.name}</span>
                    <StatusBadge t={t} />
                  </CardTitle>
                  <CardDescription className="font-mono text-xs">{t.prefix}…</CardDescription>
                  <CardAction>{revokeButton(t)}</CardAction>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {scopes(t)}
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {creator(t)}
                    <span>
                      Used {t.last_used ? ago(t.last_used) : "never"} · {t.revoked_at ? `revoked ${fmtDate(t.revoked_at)}` : `expires ${fmtDate(t.expires_at)}`}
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
            <CardDescription>Send it as a bearer token. Every call is checked against its scopes, and failures are logged in the audit log.</CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue={examples[0]!.id}>
              <TabsList className="no-scrollbar w-full justify-start overflow-x-auto overflow-y-hidden sm:w-fit">
                {examples.map((u) => (
                  <TabsTrigger key={u.id} value={u.id} className="flex-none">
                    {u.brand ? <BrandIcon brand={u.brand} /> : <SquareTerminal />} {u.label}
                  </TabsTrigger>
                ))}
              </TabsList>
              {examples.map((u) => (
                <TabsContent key={u.id} value={u.id} className="flex min-w-0 flex-col gap-2 pt-2">
                  <p className="text-sm text-muted-foreground">{u.note}</p>
                  <div className="relative min-w-0">
                    <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 pr-12 font-mono text-xs leading-relaxed">{u.code.replaceAll("<org>", ws)}</pre>
                    <Tip label="Copy snippet">
                      <Button variant="ghost" size="icon-sm" className="absolute top-2 right-2" aria-label="Copy snippet" onClick={() => copy(u.code.replaceAll("<org>", ws), "Snippet")}>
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
        <Button size="sm" variant="outline" className="h-7 rounded-full text-destructive" disabled={!toRevoke.length || bulk.pending} onClick={() => setConfirmRevoke(true)}>
          {bulk.pending ? <Spinner /> : <Ban />} Revoke{toRevoke.length < picked.length ? ` (${toRevoke.length})` : ""}
        </Button>
      </BulkBar>
      <ConfirmBulk open={confirmRevoke} onOpenChange={setConfirmRevoke} title={`Revoke ${countOf(toRevoke.length, "token")}?`} confirm="Revoke" onConfirm={revokeAll}>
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
            <AlertDialogAction variant="destructive" onClick={() => revoking && revoke.mutate(revoking)}>
              <Ban /> Revoke
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function NewToken({ ws, perms }: { ws: string; perms: string[] }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["review.view", "review.run"].filter((p) => perms.includes(p)));
  const [expiry, setExpiry] = useState("90");
  const [secret, setSecret] = useState<ApiTokenCreated | null>(null);
  const [copied, setCopied] = useState(false);
  const create = useWsMutation(ws, () => api<ApiTokenCreated>(wsPath(ws, "/tokens"), { method: "POST", body: { name, scopes, expires_days: expiry === "never" ? null : Number(expiry) } }), {
    invalidate: [["org", "tokens"]],
    onSuccess: setSecret,
  });

  const onOpenChange = (o: boolean) => {
    setOpen(o);
    if (!o) {
      setSecret(null);
      setCopied(false);
      setName("");
      setScopes(["review.view", "review.run"].filter((p) => perms.includes(p)));
    }
  };
  // Only scopes the creator has; the server checks too.
  const mine = Object.keys(PERM_META).filter((p) => perms.includes(p));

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
          <DialogDescription>{secret ? `${secret.name} · expires ${expiryLabel[expiry]}` : "Give it the fewest scopes the job needs. It can't do more than you can."}</DialogDescription>
        </DialogHeader>

        {secret ? (
          <div className="flex flex-col gap-3">
            <InputGroup>
              <InputGroupInput readOnly value={secret.token} className="font-mono text-xs" aria-label="New API token" onFocus={(e) => e.currentTarget.select()} />
              <InputGroupAddon align="inline-end">
                <InputGroupButton
                  onClick={() => {
                    copy(secret.token, "Token");
                    setCopied(true);
                  }}
                >
                  {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <Alert>
              <TriangleAlert />
              <AlertTitle>You won't see it again</AlertTitle>
              <AlertDescription>corev stores only a hash. After you close this, the list shows just {secret.prefix}….</AlertDescription>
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
                {PERM_GROUPS.map((g) => {
                  const ps = mine.filter((p) => PERM_META[p]!.group === g);
                  if (!ps.length) return null;
                  return (
                    <div key={g} className="flex flex-col gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                        <GroupIcon group={g} className="size-3.5" /> {g}
                      </span>
                      {ps.map((p) => (
                        <Field key={p} orientation="horizontal">
                          <Checkbox id={`scope-${p}`} checked={scopes.includes(p)} onCheckedChange={(v) => setScopes((s) => (v ? [...s, p] : s.filter((x) => x !== p)))} />
                          <FieldLabel htmlFor={`scope-${p}`} className="min-w-0 flex-wrap gap-x-2 font-normal">
                            <span className="inline-flex items-center gap-1.5 font-mono text-xs">
                              <PermIcon id={p} className="size-3.5 text-muted-foreground" /> {p}
                            </span>
                            <span className="text-muted-foreground">{PERM_META[p]!.label}</span>
                          </FieldLabel>
                        </Field>
                      ))}
                    </div>
                  );
                })}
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
              {expiry === "never" && <FieldDescription>It works until someone revokes it, or you leave the organization.</FieldDescription>}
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
              <Button onClick={() => create.mutate()} disabled={create.isPending || !scopes.length || !name.trim()}>
                {create.isPending ? <Spinner /> : <KeyRound />} Create token
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
