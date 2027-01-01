import type { GhLoginState, GitHubAppInstallsResponse, GitHubInstallation, HostIdentity, WorkspaceSettings } from "@shared/connections";
import { Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Bot, Building2, CircleAlert, ExternalLink, KeyRound, ListChecks, Lock, LogIn, LogOut, Plus, Power, RefreshCw, Save, Search, Settings, Terminal, Trash2, User, UserRound, UserRoundX, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Code, HostTile, Kv } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { useMeta } from "@/app/meta";
import { api, qk, useWsMutation, useWsQuery, wsPath } from "@/lib/client";
import { useSaveSettings } from "./hooks";
import { ActorChoice, CopyButton, IdentityLine, SecretField } from "./git-hosts-parts";

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

// ───────────────────────── GitHub ─────────────────────────

export function GitHubCard({ ws, w, who, idLoading, retest, testing }: { ws: string; w: WorkspaceSettings; who: HostIdentity | null | undefined; idLoading: boolean; retest: () => void; testing: boolean }) {
  const save = useSaveSettings(ws);
  const [host, setHost] = useState(w.github.host);
  const [ghUser, setGhUser] = useState(w.github.gh_user);
  const [token, setToken] = useState("");
  const [clear, setClear] = useState(false);
  const [org, setOrg] = useState(w.orgs[0] ?? "");
  const [forget, setForget] = useState(false);
  const [enforce, setEnforce] = useState(false);
  const enterprise = useMeta()?.edition === "enterprise";
  const app = w.github.app;
  const actor = w.github.actor;
  const dirty = host.trim() !== w.github.host || ghUser.trim() !== w.github.gh_user || !!token.trim() || clear;

  const create = useWsMutation(ws, () => api<{ action: string; manifest: string }>(wsPath(ws, "/github/app/manifest"), { body: { org: org.trim(), enforce } }), {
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

        {actor === "gh" && !w.host_credentials && <GhLogin ws={ws} host={w.github.host} who={who} idLoading={idLoading} />}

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
              {!app.people && (
                <Alert>
                  <UserRoundX />
                  <AlertTitle>People can't review from corev with this app</AlertTitle>
                  <AlertDescription>It was created before they could connect their own accounts. Forget it, then create a new one.</AlertDescription>
                </Alert>
              )}
              <AppInstalls ws={ws} />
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
                {app.people && actor === "app" && (
                  <Button variant="ghost" size="sm" asChild>
                    <Link to="/w/$ws/git-accounts" params={{ ws }}>
                      <UserRound data-icon="inline-start" /> Your account
                    </Link>
                  </Button>
                )}
                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setForget(true)}>
                  <Trash2 data-icon="inline-start" /> Forget app
                </Button>
              </div>
            </>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                create.mutate();
              }}
            >
              {enterprise && (
                <Field orientation="horizontal">
                  <Checkbox id="gh-app-enforce" checked={enforce} onCheckedChange={(v) => setEnforce(v === true)} />
                  <FieldContent>
                    <FieldLabel htmlFor="gh-app-enforce">Let corev enforce approval rules</FieldLabel>
                    <FieldDescription>Adds two permissions: administration and commit statuses (write). You can add them on GitHub later.</FieldDescription>
                  </FieldContent>
                </Field>
              )}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <Field className="sm:max-w-xs">
                  <FieldLabel htmlFor="gh-app-org">Create it in</FieldLabel>
                  <Input id="gh-app-org" value={org} onChange={(e) => setOrg(e.target.value)} placeholder="org name, or empty for your account" />
                </Field>
                <Button type="submit" disabled={create.isPending || actor === "off"}>
                  {create.isPending ? <Spinner data-icon="inline-start" /> : <BrandIcon brand="github" tone="mono" />} Create GitHub App
                </Button>
              </div>
            </form>
          )}
          <p className="text-xs text-muted-foreground">Permissions: pull requests and issues (read & write); contents, checks, commit statuses, actions and metadata (read). The webhook is off: reviews start when you ask, or by polling.</p>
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

// ───────────────────────── this workspace's gh login ─────────────────────────

/** `gh auth login --web` in the workspace's sandbox: shows GitHub's one-time code, then the account. */
function GhLogin({ ws, host, who, idLoading }: { ws: string; host: string; who: HostIdentity | null | undefined; idLoading: boolean }) {
  const qc = useQueryClient();
  const login = useWsQuery<GhLoginState>(ws, "/github/gh-login", { key: ["gh-login"], refetchInterval: (q) => (q.state.data?.state === "waiting" ? 2000 : false) });
  const setState = (s: GhLoginState) => qc.setQueryData(qk(ws, "gh-login"), s);
  const start = useWsMutation(ws, () => api<GhLoginState>(wsPath(ws, "/github/gh-login"), { method: "POST" }), { onSuccess: setState });
  const cancel = useWsMutation(ws, () => api<GhLoginState>(wsPath(ws, "/github/gh-login"), { method: "DELETE" }), { onSuccess: setState });
  const [confirmOut, setConfirmOut] = useState(false);
  const logout = useWsMutation(ws, () => api<{ message: string }>(wsPath(ws, "/github/gh-logout"), { method: "POST" }), {
    invalidate: [["identity"], ["gh-login"], ["lists"], ["list"]],
    success: (o) => o.message,
    onSettled: () => setConfirmOut(false),
  });

  // Only a login seen going from waiting to done gets a toast (not one finished earlier).
  const s = login.data;
  const prev = useRef(s?.state);
  useEffect(() => {
    if (prev.current === "waiting" && s?.state === "done") {
      toast.success(s.login ? `Logged in to ${host} as ${s.login}` : `Logged in to ${host}`);
      void qc.invalidateQueries({ queryKey: qk(ws, "identity") });
      void qc.invalidateQueries({ queryKey: qk(ws, "lists") });
    }
    prev.current = s?.state;
  }, [s?.state, s?.login, host, qc, ws]);

  if (s?.state === "unavailable") return null;
  const signedIn = !!who && who.via.startsWith("gh login");

  if (s?.state === "waiting" && s.code) {
    const until = s.expires_at ? new Date(s.expires_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
    return (
      <div className="space-y-3 rounded-lg border bg-muted/30 p-3" aria-live="polite">
        <p className="text-sm font-medium">Type this code on GitHub</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md border bg-background px-3 py-1.5 font-mono text-xl font-semibold tracking-widest">{s.code}</span>
          <CopyButton text={s.code} label="Copy the code" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" asChild>
            <a href={s.url ?? `https://${host}/login/device`} target="_blank" rel="noreferrer">
              <BrandIcon brand="github" tone="mono" /> Open {(s.url ?? `https://${host}/login/device`).replace(/^https?:\/\//, "")} <ExternalLink data-icon="inline-end" />
            </a>
          </Button>
          <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            <X data-icon="inline-start" /> Cancel
          </Button>
        </div>
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Spinner className="size-3" /> Waiting for you to approve it{until ? `. The code works until ${until}.` : "."}
        </p>
      </div>
    );
  }

  if (signedIn) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
        <Terminal className="size-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          This workspace's own gh login, kept in its sandbox. Your gh login on this computer isn't used or changed.
        </p>
        <Button size="sm" variant="ghost" onClick={() => setConfirmOut(true)}>
          <LogOut data-icon="inline-start" /> Log out
        </Button>
        <AlertDialog open={confirmOut} onOpenChange={setConfirmOut}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Log this workspace out of {host}?</AlertDialogTitle>
              <AlertDialogDescription>corev removes {who.login}'s gh login from this workspace's sandbox. Reviews here can't read or post on GitHub until you log in again or pick another way to sign in.</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={logout.isPending}
                onClick={(e) => {
                  e.preventDefault();
                  logout.mutate();
                }}
              >
                {logout.isPending ? <Spinner data-icon="inline-start" /> : <LogOut data-icon="inline-start" />} Log out
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    );
  }

  if (idLoading) return null;
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex items-start gap-2">
        <Terminal className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium">Log in to {host} for this workspace</p>
          <p className="text-xs text-muted-foreground">
            Workspaces are sandboxed, so gh here doesn't see your own login. corev runs <code className="font-mono">gh auth login</code> in this workspace's sandbox and shows you a one-time code to approve on GitHub. Or use a token, or turn on “Use this computer's logins” in{" "}
            <Link to="/w/$ws/settings" params={{ ws }} className="underline underline-offset-2">
              Settings
            </Link>
            .
          </p>
        </div>
      </div>
      {s?.state === "failed" && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>Couldn't log in</AlertTitle>
          <AlertDescription>{s.error}</AlertDescription>
        </Alert>
      )}
      <Button size="sm" disabled={start.isPending || login.isPending} onClick={() => start.mutate()}>
        {start.isPending ? <Spinner data-icon="inline-start" /> : <LogIn data-icon="inline-start" />} {s?.state === "failed" ? "Try again" : "Log in with GitHub"}
      </Button>
    </div>
  );
}

// ───────────────────────── the app's installations and repo picker ─────────────────────────

function AppInstalls({ ws }: { ws: string }) {
  const q = useWsQuery<GitHubAppInstallsResponse>(ws, "/github/app/installations", { key: ["github-installs"], staleTime: 60_000 });
  const [picking, setPicking] = useState(false);
  const all = q.data?.installations.flatMap((i) => i.repos) ?? [];
  const picked = q.data?.picked ?? [];

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium">Installed on</h3>
        <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label="Refresh installations" disabled={q.isFetching} onClick={() => void q.refetch()}>
          <RefreshCw className={q.isFetching ? "animate-spin" : undefined} />
        </Button>
      </div>
      {q.isError && <p className="text-sm text-destructive">Couldn't read the app's installations: {q.error.message}</p>}
      {q.isPending && (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      )}
      {q.data && q.data.installations.length === 0 && <p className="text-sm text-muted-foreground">Not installed anywhere yet. Install it on the accounts and repos corev should review.</p>}
      {q.data && q.data.installations.length > 0 && (
        <>
          <ItemGroup className="gap-2">
            {q.data.installations.map((i) => (
              <InstallRow key={i.id} inst={i} />
            ))}
          </ItemGroup>
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/40 px-3 py-2">
            <ListChecks className="size-4 shrink-0 text-muted-foreground" />
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              {picked.length ? `corev lists pull requests from ${plural(picked.length, "picked repo")}.` : `corev lists pull requests from every repo the app can see (${plural(all.length, "repo")}).`}
            </p>
            <Button variant="outline" size="sm" disabled={!all.length} onClick={() => setPicking(true)}>
              <ListChecks data-icon="inline-start" /> Choose repos
            </Button>
          </div>
        </>
      )}
      {q.data && <RepoPicker key={picking ? "open" : "closed"} ws={ws} open={picking} onOpenChange={setPicking} data={q.data} />}
    </div>
  );
}

function InstallRow({ inst }: { inst: GitHubInstallation }) {
  const count = inst.repository_selection === "all" ? `All repositories (${plural(inst.total_repos, "repo")})` : plural(inst.total_repos, "selected repo");
  return (
    <Item variant="outline" size="sm">
      <ItemMedia variant="icon">{inst.account_type === "Organization" ? <Building2 className="text-muted-foreground" /> : <User className="text-muted-foreground" />}</ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="flex flex-wrap items-center gap-2">
          <span className="truncate font-mono text-xs">{inst.account}</span>
          {inst.suspended && <Badge variant="destructive">Suspended</Badge>}
        </ItemTitle>
        <ItemDescription className="line-clamp-2">{inst.error ? `Couldn't list repos: ${inst.error}` : inst.suspended ? "Unsuspend it on GitHub to use it again." : count}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button variant="ghost" size="sm" asChild>
          <a href={inst.manage_url} target="_blank" rel="noreferrer" aria-label={`Manage the installation on ${inst.account}`}>
            <Settings data-icon="inline-start" /> <span className="hidden sm:inline">Manage</span> <ExternalLink data-icon="inline-end" />
          </a>
        </Button>
      </ItemActions>
    </Item>
  );
}

function RepoPicker({ ws, open, onOpenChange, data }: { ws: string; open: boolean; onOpenChange: (v: boolean) => void; data: GitHubAppInstallsResponse }) {
  const qc = useQueryClient();
  // Mounted afresh each time it opens (see the key in AppInstalls), so it starts from what's saved.
  const [mode, setMode] = useState<"all" | "some">(data.picked.length ? "some" : "all");
  const [sel, setSel] = useState<Set<string>>(() => new Set(data.picked));
  const [filter, setFilter] = useState("");

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return data.installations
      .filter((i) => !i.suspended)
      .map((i) => ({ inst: i, repos: i.repos.filter((r) => !f || r.full_name.toLowerCase().includes(f)) }))
      .filter((g) => g.repos.length);
  }, [data.installations, filter]);

  const save = useWsMutation(ws, (repos: string[]) => api<{ picked: string[] }>(wsPath(ws, "/github/app/repos"), { method: "PUT", body: { repos } }), {
    success: "Saved",
    invalidate: [["lists"], ["list"]],
    onSuccess: (out) => {
      qc.setQueryData<GitHubAppInstallsResponse>(qk(ws, "github-installs"), (d) => (d ? { ...d, picked: out.picked } : d));
      onOpenChange(false);
    },
  });
  const toggle = (name: string, on: boolean) =>
    setSel((s) => {
      const n = new Set(s);
      if (on) n.add(name);
      else n.delete(name);
      return n;
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Repos corev reviews</DialogTitle>
          <DialogDescription>Which of the app's repos show up in your lists and can be polled. To add a repo here, install the app on it first.</DialogDescription>
        </DialogHeader>
        <form
          className="min-w-0 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(mode === "all" ? [] : [...sel]);
          }}
        >
          <RadioGroup value={mode} onValueChange={(v) => setMode(v as "all" | "some")} aria-label="Which repos">
            <Field orientation="horizontal">
              <RadioGroupItem value="all" id="gh-pick-all" />
              <FieldLabel htmlFor="gh-pick-all" className="font-normal">
                Every repo the app can see, now and later
              </FieldLabel>
            </Field>
            <Field orientation="horizontal">
              <RadioGroupItem value="some" id="gh-pick-some" />
              <FieldLabel htmlFor="gh-pick-some" className="font-normal">
                Only the repos I pick
              </FieldLabel>
            </Field>
          </RadioGroup>
          {mode === "some" && (
            <div className="space-y-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input className="pl-8" placeholder="Filter repos" aria-label="Filter repos" value={filter} onChange={(e) => setFilter(e.target.value)} />
              </div>
              <div className="max-h-72 min-w-0 space-y-3 overflow-x-hidden overflow-y-auto rounded-lg border p-2">
                {groups.length === 0 && <p className="p-2 text-sm text-muted-foreground">No repo matches “{filter}”.</p>}
                {groups.map((g) => (
                  <fieldset key={g.inst.id} className="min-w-0 space-y-1">
                    <legend className="px-1 text-xs font-medium text-muted-foreground">{g.inst.account}</legend>
                    {g.repos.map((r) => {
                      const id = `gh-pick-${r.full_name.replace(/[^\w-]/g, "_")}`;
                      const key = r.full_name.toLowerCase();
                      return (
                        <Field key={r.full_name} orientation="horizontal" className="min-w-0 rounded-md px-1 py-1 hover:bg-muted/50">
                          <Checkbox id={id} checked={sel.has(key)} onCheckedChange={(v) => toggle(key, v === true)} />
                          <FieldLabel htmlFor={id} className="min-w-0 flex-1 overflow-hidden font-normal" title={r.full_name}>
                            <span className="truncate font-mono text-xs">{r.full_name}</span>
                            {r.private && <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Private" />}
                          </FieldLabel>
                        </Field>
                      );
                    })}
                  </fieldset>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{plural(sel.size, "repo")} picked</p>
            </div>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={save.isPending || (mode === "some" && sel.size === 0)}>
              {save.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
