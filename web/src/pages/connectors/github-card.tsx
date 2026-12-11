import type { HostIdentity, WorkspaceSettings } from "@shared/connections";
import { Bot, ExternalLink, KeyRound, Plus, Power, Save, Settings, Terminal, Trash2 } from "lucide-react";
import { useState } from "react";
import { BrandIcon } from "@/components/brand-icon";
import { Code, HostTile, Kv } from "@/components/kit";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { api, useWsMutation, wsPath } from "@/lib/client";
import { useSaveSettings } from "./hooks";
import { ActorChoice, IdentityLine, SandboxHint, SecretField } from "./git-hosts-parts";

// ───────────────────────── GitHub ─────────────────────────

export function GitHubCard({ ws, w, who, idLoading, retest, testing }: { ws: string; w: WorkspaceSettings; who: HostIdentity | null | undefined; idLoading: boolean; retest: () => void; testing: boolean }) {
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
