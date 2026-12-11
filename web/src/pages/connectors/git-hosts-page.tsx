import type { HostIdentity, WorkspaceSettings } from "@shared/connections";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Bot, Check, Clock, ExternalLink, FolderGit2, KeyRound, Plus, Power, RefreshCw, Save, Settings, ShieldCheck, Terminal, Trash2, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Code, type HostId, HostTile, hostMeta, Kv, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import { api, useWsMutation, wsPath } from "@/lib/client";
import { useIdentity, useSaveSettings, useSettings, useWs } from "./hooks";
import { CardsSkeleton, LoadError, StatusIcon, Tip } from "./parts";

// ───────────────────────── shared bits ─────────────────────────

/** A write-only secret: shows whether one is saved; a new value replaces it; a box removes it. */
function SecretField({ id, label, has, placeholder, value, onChange, clear, onClear, description }: { id: string; label: string; has: boolean; placeholder: string; value: string; onChange: (v: string) => void; clear: boolean; onClear: (v: boolean) => void; description?: ReactNode }) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>
        {label} {has && !clear && <Badge variant="secondary">saved</Badge>}
      </FieldLabel>
      <Input id={id} type="password" autoComplete="off" disabled={clear} placeholder={has ? "Saved. Paste a new one to replace it" : placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      {description && <FieldDescription>{description}</FieldDescription>}
      {has && (
        <Field orientation="horizontal">
          <Checkbox id={`${id}-clear`} checked={clear} onCheckedChange={(v) => onClear(v === true)} />
          <FieldLabel htmlFor={`${id}-clear`} className="font-normal">
            Remove the saved {label.toLowerCase()}
          </FieldLabel>
        </Field>
      )}
    </Field>
  );
}

function ActorChoice<T extends string>({ name, value, options, onChange, disabled }: { name: string; value: T; options: { id: T; title: string; body: ReactNode; icon: ReactNode; disabled?: boolean }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <RadioGroup value={value} onValueChange={(v) => onChange(v as T)} className="sm:grid-cols-2" disabled={disabled} aria-label={name}>
      {options.map((o) => (
        <FieldLabel key={o.id} htmlFor={`${name}-${o.id}`} className={o.disabled ? "opacity-60" : undefined}>
          <Field orientation="horizontal">
            <RadioGroupItem value={o.id} id={`${name}-${o.id}`} disabled={o.disabled} />
            <FieldContent>
              <FieldTitle>
                {o.icon} {o.title}
              </FieldTitle>
              <FieldDescription>{o.body}</FieldDescription>
            </FieldContent>
          </Field>
        </FieldLabel>
      ))}
    </RadioGroup>
  );
}

function IdentityLine({ who, loading, off, onRetest, testing }: { who: HostIdentity | null | undefined; loading: boolean; off: boolean; onRetest: () => void; testing: boolean }) {
  const status = off ? "untested" : who ? "ok" : "error";
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs" aria-live="polite">
      {loading ? <Spinner className="size-4" /> : <StatusIcon status={status} />}
      <span className="font-medium">{loading ? "Checking…" : off ? "Off" : who ? `Signed in as ${who.login}` : "Not signed in"}</span>
      {who && <span className="truncate text-muted-foreground">via {who.via}</span>}
      {!off && (
        <Button variant="ghost" size="xs" className="ml-auto" disabled={testing} onClick={onRetest}>
          {testing ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />} Test
        </Button>
      )}
    </div>
  );
}

function SandboxHint({ ws, cli }: { ws: string; cli: "gh" | "glab" }) {
  return (
    <Alert>
      <Terminal />
      <AlertTitle>This workspace doesn't see your {cli} login</AlertTitle>
      <AlertDescription>
        <p>
          Workspaces are sandboxed: {cli} runs here with its own home folder. Use a token, or turn on “Use this computer's logins” in{" "}
          <Link to="/w/$ws/settings" params={{ ws }} className="underline underline-offset-2">
            Settings
          </Link>
          .
        </p>
      </AlertDescription>
    </Alert>
  );
}

// ───────────────────────── GitHub ─────────────────────────

function GitHubCard({ ws, w, who, idLoading, retest, testing }: { ws: string; w: WorkspaceSettings; who: HostIdentity | null | undefined; idLoading: boolean; retest: () => void; testing: boolean }) {
  const save = useSaveSettings(ws);
  const [host, setHost] = useState(w.github.host);
  const [ghUser, setGhUser] = useState(w.github.gh_user);
  const [token, setToken] = useState("");
  const [clear, setClear] = useState(false);
  const [org, setOrg] = useState(w.orgs[0] ?? "");
  const [forget, setForget] = useState(false);
  const app = w.github.app;
  const actor = w.github.actor;
  const dirty = host.trim() !== w.github.host || ghUser.trim() !== w.github.gh_user || !!token.trim() || clear;

  const create = useWsMutation(ws, () => api<{ action: string; manifest: string }>(wsPath(ws, "/github/app/manifest"), { body: { org: org.trim() } }), {
    onSuccess: ({ action, manifest }) => {
      // GitHub's manifest flow takes a form POST from the browser.
      const f = document.createElement("form");
      f.method = "post";
      f.action = action;
      const i = document.createElement("input");
      i.type = "hidden";
      i.name = "manifest";
      i.value = manifest;
      f.appendChild(i);
      document.body.appendChild(f);
      f.submit();
    },
  });
  const removeApp = useWsMutation(ws, () => api(wsPath(ws, "/github/app"), { method: "DELETE" }), {
    invalidate: [["settings"], ["identity"]],
    success: "Forgot the GitHub App. Delete it on GitHub too if you no longer need it.",
  });

  const web = `https://${w.github.host}`;

  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <HostTile host="github" size="lg" />
          <div className="min-w-0 space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              GitHub {actor === "off" && <Badge variant="outline">Off</Badge>}
            </CardTitle>
            <CardDescription className="truncate font-mono text-xs">{w.github.host}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <IdentityLine who={who} loading={idLoading} off={actor === "off"} onRetest={retest} testing={testing} />

        <Field>
          <FieldLabel>Who acts on GitHub</FieldLabel>
          <ActorChoice
            name="gh-actor"
            value={actor}
            disabled={save.isPending}
            onChange={(v) => save.mutate({ github: { actor: v } })}
            options={[
              { id: "gh", title: "gh CLI", icon: <Terminal className="size-4 text-muted-foreground" />, body: "Your gh auth login. Reviews post as you. Works where the org blocks third-party apps." },
              { id: "token", title: "Token", icon: <KeyRound className="size-4 text-muted-foreground" />, body: "A personal access token: pull requests read & write, contents read." },
              { id: "app", title: "GitHub App", icon: <Bot className="size-4 text-muted-foreground" />, body: app ? `Post as ${app.slug}[bot], on the repos you install it on.` : "Create the app below first.", disabled: !app },
              { id: "off", title: "Off", icon: <Power className="size-4 text-muted-foreground" />, body: "Don't use GitHub in this workspace." },
            ]}
          />
        </Field>

        {actor === "gh" && !w.host_credentials && !who && !idLoading && <SandboxHint ws={ws} cli="gh" />}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(
              { github: { host: host.trim(), gh_user: ghUser.trim(), ...(token.trim() ? { token: token.trim() } : {}), ...(clear ? { clear_token: true } : {}) } },
              {
                onSuccess: () => {
                  setToken("");
                  setClear(false);
                },
              },
            );
          }}
        >
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="gh-host">Host</FieldLabel>
                <Input id="gh-host" className="font-mono text-xs" value={host} onChange={(e) => setHost(e.target.value)} placeholder="github.com" />
                <FieldDescription>Change it for GitHub Enterprise Server.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="gh-user">
                  gh account <span className="font-normal text-muted-foreground">(optional)</span>
                </FieldLabel>
                <Input id="gh-user" value={ghUser} onChange={(e) => setGhUser(e.target.value)} placeholder="the active account" />
                <FieldDescription>If you're logged in to several with gh.</FieldDescription>
              </Field>
            </div>
            <SecretField id="gh-token" label="Token" has={w.github.has_token} placeholder="github_pat_…" value={token} onChange={setToken} clear={clear} onClear={setClear} description="Fine-grained: Pull requests read & write, Contents read. Stored encrypted; never shown again." />
            <div className="flex justify-end">
              <Button type="submit" variant="outline" disabled={!dirty || save.isPending}>
                {save.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} Save connection
              </Button>
            </div>
          </FieldGroup>
        </form>

        <div className="space-y-3 rounded-lg border p-3">
          <div className="flex items-start gap-2">
            <Bot className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <p className="text-sm font-medium">GitHub App (your own)</p>
              <p className="text-xs text-muted-foreground">corev creates a private app in your account or org with GitHub's manifest flow and keeps its private key here. Nothing goes through a corev server.</p>
            </div>
          </div>
          {app ? (
            <>
              <div className="divide-y">
                <Kv k="App">{app.name}</Kv>
                <Kv k="Owner">{app.owner}</Kv>
                <Kv k="App ID">
                  <Code>{app.id}</Code>
                </Kv>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" asChild>
                  <a href={`${web}/apps/${app.slug}/installations/new`} target="_blank" rel="noreferrer">
                    <Plus data-icon="inline-start" /> Install on repos <ExternalLink data-icon="inline-end" />
                  </a>
                </Button>
                <Button variant="ghost" size="sm" asChild>
                  <a href={app.html_url} target="_blank" rel="noreferrer">
                    <Settings data-icon="inline-start" /> App settings <ExternalLink data-icon="inline-end" />
                  </a>
                </Button>
                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setForget(true)}>
                  <Trash2 data-icon="inline-start" /> Forget app
                </Button>
              </div>
            </>
          ) : (
            <form
              className="flex flex-col gap-2 sm:flex-row sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                create.mutate();
              }}
            >
              <Field className="sm:max-w-xs">
                <FieldLabel htmlFor="gh-app-org">Create it in</FieldLabel>
                <Input id="gh-app-org" value={org} onChange={(e) => setOrg(e.target.value)} placeholder="org name, or empty for your account" />
              </Field>
              <Button type="submit" disabled={create.isPending || actor === "off"}>
                {create.isPending ? <Spinner data-icon="inline-start" /> : <BrandIcon brand="github" tone="mono" />} Create GitHub App
              </Button>
            </form>
          )}
          <p className="text-xs text-muted-foreground">Permissions: pull requests (read & write), contents (read), metadata (read). No webhook: reviews start only when you ask.</p>
        </div>
      </CardContent>
      <AlertDialog open={forget} onOpenChange={setForget}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Forget {app?.name}?</AlertDialogTitle>
            <AlertDialogDescription>corev deletes the app's private key from this workspace{actor === "app" ? " and goes back to your gh login" : ""}. The app itself stays on GitHub: delete it there if you no longer need it.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removeApp.mutate()}>
              <Trash2 data-icon="inline-start" /> Forget app
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

// ───────────────────────── GitLab ─────────────────────────

function GitLabCard({ ws, w, who, idLoading, retest, testing }: { ws: string; w: WorkspaceSettings; who: HostIdentity | null | undefined; idLoading: boolean; retest: () => void; testing: boolean }) {
  const save = useSaveSettings(ws);
  const [host, setHost] = useState(w.gitlab.host);
  const [token, setToken] = useState("");
  const [clear, setClear] = useState(false);
  const actor = w.gitlab.actor;
  const dirty = host.trim() !== w.gitlab.host || !!token.trim() || clear;
  return (
    <Card>
      <CardHeader>
        <div className="flex min-w-0 items-start gap-3">
          <HostTile host="gitlab" size="lg" />
          <div className="min-w-0 space-y-1">
            <CardTitle className="flex flex-wrap items-center gap-2">
              GitLab {actor === "off" && <Badge variant="outline">Off</Badge>}
            </CardTitle>
            <CardDescription className="truncate font-mono text-xs">{w.gitlab.host}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <IdentityLine who={who} loading={idLoading} off={actor === "off"} onRetest={retest} testing={testing} />
        <Field>
          <FieldLabel>Sign in with</FieldLabel>
          <ActorChoice
            name="gl-actor"
            value={actor}
            disabled={save.isPending}
            onChange={(v) => save.mutate({ gitlab: { actor: v } })}
            options={[
              { id: "glab", title: "glab CLI", icon: <Terminal className="size-4 text-muted-foreground" />, body: "Your glab auth login. Reviews post as you." },
              { id: "token", title: "Token", icon: <KeyRound className="size-4 text-muted-foreground" />, body: "A personal, group or project token with the api scope." },
              { id: "off", title: "Off", icon: <Power className="size-4 text-muted-foreground" />, body: "Don't use GitLab in this workspace." },
            ]}
          />
        </Field>
        {actor === "glab" && !w.host_credentials && !who && !idLoading && <SandboxHint ws={ws} cli="glab" />}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(
              { gitlab: { host: host.trim(), ...(token.trim() ? { token: token.trim(), ...(actor === "glab" ? { actor: "token" } : {}) } : {}), ...(clear ? { clear_token: true } : {}) } },
              {
                onSuccess: () => {
                  setToken("");
                  setClear(false);
                },
              },
            );
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="gl-host">Host</FieldLabel>
              <Input id="gl-host" className="font-mono text-xs" value={host} onChange={(e) => setHost(e.target.value)} placeholder="gitlab.com" />
              <FieldDescription>Works with self-managed GitLab.</FieldDescription>
            </Field>
            <SecretField id="gl-token" label="Token" has={w.gitlab.has_token} placeholder="glpat-…" value={token} onChange={setToken} clear={clear} onClear={setClear} description="Saving a token switches GitLab to it. Stored encrypted; never shown again." />
            <div className="flex justify-end">
              <Button type="submit" variant="outline" disabled={!dirty || save.isPending}>
                {save.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} Save connection
              </Button>
            </div>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}

// ───────────────────────── coming later ─────────────────────────

const LATER: { host: HostId; body: string }[] = [
  { host: "gitea", body: "Gitea and Forgejo, with a token or an OAuth app." },
  { host: "bitbucket", body: "Bitbucket Cloud and Data Center." },
  { host: "azure", body: "Azure DevOps Services and Server." },
];

function ComingCard({ ws, host, body }: { ws: string; host: HostId; body: string }) {
  return (
    <Card size="sm" className="bg-muted/30">
      <CardHeader>
        <div className="flex min-w-0 items-center gap-3">
          <HostTile host={host} />
          <CardTitle className="min-w-0 truncate">{hostMeta[host].name}</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <p className="text-sm text-muted-foreground">{body}</p>
        <div className="mt-auto flex items-center justify-between gap-2">
          <Badge variant="outline" className="gap-1 text-muted-foreground">
            <Clock /> Coming in M5
          </Badge>
          <Tip label="Until then, review a local clone of the repo">
            <Button variant="ghost" size="xs" asChild>
              <Link to="/w/$ws/repos" params={{ ws }}>
                <FolderGit2 data-icon="inline-start" /> Use a local clone
              </Link>
            </Button>
          </Tip>
        </div>
      </CardContent>
    </Card>
  );
}

// ───────────────────────── page ─────────────────────────

export default function GitHostsPage() {
  const ws = useWs();
  const settings = useSettings(ws);
  const identity = useIdentity(ws);
  const search = useSearch({ strict: false }) as { app?: string };
  const navigate = useNavigate();
  const [testing, setTesting] = useState(false);

  // Back from GitHub's app setup (see the manifest's setup_url).
  useEffect(() => {
    if (!search.app) return;
    if (search.app === "installed") toast.success("GitHub App installed", { id: "gh-app", description: "Pick “GitHub App” below to post reviews as the app." });
    else if (search.app === "created") toast.success("GitHub App created", { id: "gh-app", description: "Install it on the repos corev should review." });
    void settings.refetch();
    void identity.refetch();
    void navigate({ to: "/w/$ws/git-hosts", params: { ws }, search: {}, replace: true });
    // Only when the query arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search.app]);

  const retest = async () => {
    setTesting(true);
    const r = await identity.refetch();
    setTesting(false);
    if (r.error) toast.error(r.error.message);
  };

  return (
    <>
      <PageHeader title="Git hosts" description="Where your pull requests live. corev reads diffs there and posts its comments. Each workspace signs in on its own." />

      {settings.isPending ? (
        <CardsSkeleton count={2} className="h-96" />
      ) : settings.isError ? (
        <LoadError what="this workspace's git hosts" error={settings.error} retry={() => void settings.refetch()} />
      ) : (
        <div className="space-y-6">
          {identity.isError && (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertTitle>Couldn't check who's signed in</AlertTitle>
              <AlertDescription>{identity.error.message}</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-4 xl:grid-cols-2">
            <GitHubCard key={`gh-${settings.dataUpdatedAt}`} ws={ws} w={settings.data} who={identity.data?.github} idLoading={identity.isPending} retest={retest} testing={testing} />
            <GitLabCard key={`gl-${settings.dataUpdatedAt}`} ws={ws} w={settings.data} who={identity.data?.gitlab} idLoading={identity.isPending} retest={retest} testing={testing} />
          </div>

          <section className="space-y-3" aria-labelledby="later-hosts">
            <h2 id="later-hosts" className="text-sm font-medium text-muted-foreground">
              More hosts
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {LATER.map((h) => (
                <ComingCard key={h.host} ws={ws} {...h} />
              ))}
              <Card size="sm">
                <CardHeader>
                  <div className="flex min-w-0 items-center gap-3">
                    <HostTile host="local" />
                    <CardTitle className="min-w-0 truncate">Local git</CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col gap-3">
                  <p className="text-sm text-muted-foreground">Uncommitted work or a branch in any repo on this machine, from any host. Copy the review as Markdown.</p>
                  <Button variant="outline" size="sm" className="mt-auto w-fit" asChild>
                    <Link to="/w/$ws/repos" params={{ ws }}>
                      <FolderGit2 data-icon="inline-start" /> Manage folders
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            </div>
          </section>

          <Card size="sm" className="bg-muted/30">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-muted-foreground" /> What corev posts, on every host
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0" /> Only comments. It never approves, requests changes or votes.
                </li>
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0" /> The first line says AI agents wrote it, and lists the agents that ran.
                </li>
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0" /> No double posts: a review is posted to a pull request once.
                </li>
                <li className="flex gap-2">
                  <Check className="mt-0.5 size-4 shrink-0" /> Findings it can't anchor to a changed line go into the summary.
                </li>
              </ul>
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
