import type { ApiTokenCreated, ApiTokenRow } from "@shared/orgs";
import { Ban, CalendarClock, Check, Copy, KeyRound, Plus, SquareTerminal, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ago, api, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { copy, fmtDate, GroupIcon, PERM_GROUPS, PERM_META, PermIcon, Tip, useAccess, useWs } from "./lib";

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
  const [revoking, setRevoking] = useState<ApiTokenRow | null>(null);
  const manage = !!access?.perms.includes("members.manage");
  const canMake = access?.kind === "user";
  const revoke = useWsMutation(ws, (t: ApiTokenRow) => api(wsPath(ws, `/tokens/${t.id}`), { method: "DELETE" }), { invalidate: [["org", "tokens"]], success: (_, t) => `Revoked ${t.prefix}…` });
  const examples = usage(window.location.origin);

  return (
    <>
      <PageHeader
        title="API tokens"
        description={`Scoped tokens for CI, the CLI and the MCP server. Each one acts in this organization as the person who made it, with only the scopes you give it.${manage ? " You see everyone's tokens here." : ""}`}
        actions={canMake && <NewToken ws={ws} perms={access?.perms ?? []} />}
      />

      <div className="flex flex-col gap-4">
        {tokens.error ? (
          <LoadError what="tokens" error={tokens.error} onRetry={() => void tokens.refetch()} />
        ) : tokens.isPending ? (
          <RowsSkeleton rows={3} />
        ) : (
          <Card className="min-w-0 py-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Token</TableHead>
                  <TableHead className="hidden lg:table-cell">Scopes</TableHead>
                  <TableHead className="hidden md:table-cell">Created by</TableHead>
                  <TableHead>Last used</TableHead>
                  <TableHead className="hidden md:table-cell">Expires</TableHead>
                  <TableHead className="pr-4 text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tokens.data.map((t) => (
                  <TableRow key={t.id} className={t.status !== "active" ? "text-muted-foreground" : undefined}>
                    <TableCell className="max-w-48 pl-4 sm:max-w-72">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <BrandIcon brand={guessBrand(t.name)} tone="mono" fallback={KeyRound} className="shrink-0 text-muted-foreground" />
                        <span className="truncate font-medium">{t.name}</span>
                        <StatusBadge t={t} />
                      </div>
                      <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="font-mono">{t.prefix}…</span>
                        <span className="truncate lg:hidden">
                          · {t.scopes.length} {t.scopes.length === 1 ? "scope" : "scopes"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <div className="flex flex-wrap gap-1">
                        {t.scopes.map((s) => (
                          <Badge key={s} variant="outline" className="font-mono">
                            <PermIcon id={s} className="size-3" /> {s}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <div className="truncate">{t.created_by?.name || t.created_by?.email || "—"}</div>
                      <div className="text-xs text-muted-foreground">{fmtDate(t.created_at)}</div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{t.last_used ? ago(t.last_used) : "never"}</TableCell>
                    <TableCell className="hidden text-muted-foreground md:table-cell">{t.revoked_at ? `revoked ${fmtDate(t.revoked_at)}` : fmtDate(t.expires_at)}</TableCell>
                    <TableCell className="pr-4 text-right">
                      {t.status === "active" && (
                        <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setRevoking(t)}>
                          <Ban /> Revoke
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {tokens.data.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={6}>
                      <Empty className="py-10">
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <KeyRound />
                          </EmptyMedia>
                          <EmptyTitle>No tokens</EmptyTitle>
                          <EmptyDescription>Create one for a pipeline, the CLI or an agent.</EmptyDescription>
                        </EmptyHeader>
                      </Empty>
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </Card>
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
