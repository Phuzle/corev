import { Ban, BookOpen, Bot, Building2, CalendarClock, Check, Copy, Eye, FileClock, GitPullRequest, KeyRound, type LucideIcon, Play, Plug, Plus, Send, Settings2, ShieldCheck, SquareTerminal, TriangleAlert, Users } from "lucide-react";
import { type ReactElement, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon, guessBrand } from "@/components/brand-icon";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { apiTokens, currentUser, permissions } from "../../data";
import { PageHeader } from "../../kit";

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
  const [tokens, setTokens] = useState<Token[]>(apiTokens);
  const [revoking, setRevoking] = useState<Token | null>(null);

  return (
    <>
      <PageHeader
        title="API tokens"
        description="Scoped tokens for CI, the CLI and the MCP server. Each one acts in Acme Inc. with only the scopes you give it."
        actions={<NewToken onCreate={(t) => setTokens((ts) => [t, ...ts])} />}
      />

      <div className="flex flex-col gap-4">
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
              {tokens.map((t) => (
                <TableRow key={t.prefix}>
                  <TableCell className="max-w-48 pl-4 sm:max-w-72">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <BrandIcon brand={guessBrand(t.name)} tone="mono" fallback={KeyRound} className="shrink-0 text-muted-foreground" />
                      <span className="truncate font-medium">{t.name}</span>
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
                          <ScopeIcon id={s} /> {s}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    <div>{t.by}</div>
                    <div className="text-xs text-muted-foreground">{t.created}</div>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{t.lastUsed}</TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{t.expires}</TableCell>
                  <TableCell className="pr-4 text-right">
                    <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setRevoking(t)}>
                      <Ban /> Revoke
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {tokens.length === 0 && (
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

