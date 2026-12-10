import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, ExternalLink, FolderGit2, Loader2, Plus, Trash2, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api, type Workspace, ws } from "@/lib/api";
import { useApp } from "@/lib/state";

const TABS = [
  ["model", "Model"],
  ["github", "GitHub"],
  ["gitlab", "GitLab"],
  ["local", "Local repos"],
  ["workspace", "Workspace"],
] as const;

function useSave() {
  const { wsId } = useApp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: object) => api<Workspace>(ws(wsId), { method: "PATCH", body: patch }),
    onSuccess: (w) => {
      qc.setQueryData(["ws", wsId], w);
      qc.invalidateQueries({ queryKey: ["identity", wsId] });
      qc.invalidateQueries({ queryKey: ["lists", wsId] });
      qc.invalidateQueries({ queryKey: ["meta"] });
      toast.success("Saved");
    },
    onError: (e) => toast.error("Couldn't save", { description: e.message }),
  });
}

export function SettingsView({ tab }: { tab: string }) {
  const { workspace } = useApp();
  if (!workspace) return <Loader2 className="mx-auto animate-spin" />;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <p className="text-sm text-muted-foreground">Workspace · {workspace.name}</p>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      </div>
      <Tabs value={tab} onValueChange={(t) => (location.hash = `#/settings/${t}`)}>
        <TabsList>
          {TABS.map(([id, label]) => (
            <TabsTrigger key={id} value={id}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {/* key: reset form state when the workspace changes */}
      <div key={workspace.id}>
        {tab === "model" && <ModelTab w={workspace} />}
        {tab === "github" && <GitHubTab w={workspace} />}
        {tab === "gitlab" && <GitLabTab w={workspace} />}
        {tab === "local" && <LocalTab w={workspace} />}
        {tab === "workspace" && <WorkspaceTab w={workspace} />}
      </div>
    </div>
  );
}

function Section({ title, description, children, footer }: { title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>{children}</CardContent>
      {footer && <CardFooter className="justify-end gap-2 border-t">{footer}</CardFooter>}
    </Card>
  );
}

function SecretField({ label, has, placeholder, value, onChange, onClear, description }: { label: string; has: boolean; placeholder: string; value: string; onChange: (v: string) => void; onClear: () => void; description?: ReactNode }) {
  return (
    <Field>
      <FieldLabel>
        {label} {has && <Badge variant="secondary">saved</Badge>}
      </FieldLabel>
      <div className="flex gap-2">
        <Input type="password" autoComplete="off" placeholder={has ? "•••••••• (type to replace)" : placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
        {has && (
          <Button type="button" variant="outline" size="icon" aria-label="Remove" onClick={onClear}>
            <Trash2 />
          </Button>
        )}
      </div>
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
  );
}

const credLabel = { workspace: "this workspace's key", env: "environment variable", profile: "ant auth login profile" } as const;

function ModelTab({ w }: { w: Workspace }) {
  const { meta } = useApp();
  const save = useSave();
  const [llm, setLlm] = useState(w.llm);
  const [akey, setAkey] = useState("");
  const [okey, setOkey] = useState("");
  useEffect(() => setLlm(w.llm), [w.llm]);
  const set = (p: Partial<Workspace["llm"]>) => setLlm((l) => ({ ...l, ...p }));
  const cred = llm.provider === "anthropic" ? w.llm.anthropic_credential : w.llm.openai_credential;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ llm: { ...llm, ...(akey ? { anthropic_key: akey } : {}), ...(okey ? { openai_key: okey } : {}) } }, { onSuccess: () => (setAkey(""), setOkey("")) });
      }}
    >
      <Section
        title="Model"
        description="Bring your own key. Keys stay on this machine (in a file only you can read) and are sent only to the model provider."
        footer={
          <Button type="submit" disabled={save.isPending}>
            {save.isPending && <Loader2 className="animate-spin" />} Save
          </Button>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel>Provider</FieldLabel>
            <ToggleGroup type="single" variant="outline" value={llm.provider} onValueChange={(v) => v && set({ provider: v as "anthropic" | "openai" })} className="justify-start">
              <ToggleGroupItem value="anthropic">Anthropic (Claude)</ToggleGroupItem>
              <ToggleGroupItem value="openai">OpenAI-compatible</ToggleGroupItem>
            </ToggleGroup>
            <FieldDescription>{cred ? `Using the ${credLabel[cred]}.` : "No key found yet."}</FieldDescription>
          </Field>

          {llm.provider === "anthropic" ? (
            <>
              <SecretField
                label="Anthropic API key"
                has={w.llm.has_anthropic_key}
                placeholder="sk-ant-…"
                value={akey}
                onChange={setAkey}
                onClear={() => save.mutate({ llm: { clear_anthropic_key: true } })}
                description={
                  <>
                    Or leave it empty and run <code>ant auth login</code> (or set <code>ANTHROPIC_API_KEY</code>) with environment credentials allowed below.
                  </>
                }
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Model</FieldLabel>
                  <Select value={llm.anthropic_model} onValueChange={(v) => set({ anthropic_model: v })}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[...new Set([...(meta?.anthropic_models ?? []), llm.anthropic_model])].map((m) => (
                        <SelectItem key={m} value={m} className="font-mono">
                          {m}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel>Effort</FieldLabel>
                  <Select value={llm.effort} onValueChange={(v) => set({ effort: v })}>
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(meta?.efforts ?? []).map((e) => (
                        <SelectItem key={e} value={e} className="capitalize">
                          {e}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>Higher effort reads more carefully and takes longer.</FieldDescription>
                </Field>
              </div>
              <Field orientation="horizontal">
                <input id="use_env" type="checkbox" className="size-4 accent-primary" checked={llm.use_env} onChange={(e) => set({ use_env: e.target.checked })} />
                <FieldLabel htmlFor="use_env" className="font-normal">
                  Allow environment credentials (<code>ANTHROPIC_API_KEY</code> or the <code>ant auth login</code> profile)
                </FieldLabel>
              </Field>
            </>
          ) : (
            <>
              <SecretField label="API key" has={w.llm.has_openai_key} placeholder="sk-…" value={okey} onChange={setOkey} onClear={() => save.mutate({ llm: { clear_openai_key: true } })} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel>Base URL</FieldLabel>
                  <Input value={llm.openai_base_url} onChange={(e) => set({ openai_base_url: e.target.value })} placeholder="https://api.openai.com/v1" />
                  <FieldDescription>OpenAI, OpenRouter, Groq, a local Ollama or vLLM…</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel>Model</FieldLabel>
                  <Input className="font-mono" value={llm.openai_model} onChange={(e) => set({ openai_model: e.target.value })} placeholder="model name" />
                </Field>
              </div>
            </>
          )}

          <Field>
            <FieldLabel>Extra review instructions</FieldLabel>
            <Textarea className="min-h-24" value={llm.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder="e.g. We use Zod at API boundaries; flag any handler that skips validation." />
            <FieldDescription>Added to every review in this workspace. Repos' own CLAUDE.md, AGENTS.md and REVIEW.md are read automatically.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel>Context budget (characters)</FieldLabel>
            <Input type="number" min={20000} step={10000} value={llm.max_context_chars} onChange={(e) => set({ max_context_chars: Number(e.target.value) })} />
            <FieldDescription>How much of the changed files to send besides the diff. About 4 characters per token.</FieldDescription>
          </Field>
        </FieldGroup>
      </Section>
    </form>
  );
}

function GitHubTab({ w }: { w: Workspace }) {
  const { identity, wsId } = useApp();
  const save = useSave();
  const qc = useQueryClient();
  const [host, setHost] = useState(w.github.host);
  const [ghUser, setGhUser] = useState(w.github.gh_user);
  const [token, setToken] = useState("");
  const [org, setOrg] = useState(w.orgs[0] ?? "");

  const create = useMutation({
    mutationFn: () => api<{ action: string; manifest: string }>(`${ws(wsId)}/github/app/manifest`, { body: { org } }),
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
    onError: (e) => toast.error(e.message),
  });
  const removeApp = useMutation({
    mutationFn: () => api<Workspace>(`${ws(wsId)}/github/app`, { method: "DELETE" }),
    onSuccess: (w) => {
      qc.setQueryData(["ws", wsId], w);
      qc.invalidateQueries({ queryKey: ["identity", wsId] });
      toast.success("Forgot the app", { description: "Delete it on GitHub too if you no longer need it." });
    },
  });

  const actors = [
    { id: "gh", title: "gh CLI", body: "Use your `gh auth login`. Reviews post as you. Works where the org blocks third-party apps." },
    { id: "token", title: "Token", body: "A personal access token (fine-grained: Pull requests read & write, Contents read)." },
    { id: "app", title: "GitHub App", body: "Your own app, created in two clicks. Reviews post as the app's bot; it sees only the repos you install it on." },
    { id: "off", title: "Off", body: "Don't use GitHub in this workspace." },
  ] as const;

  return (
    <div className="space-y-4">
      <Section title="Who acts on GitHub" description={identity?.github ? `Signed in as ${identity.github.login} (${identity.github.via}).` : "Not signed in to GitHub in this workspace."}>
        <div className="grid gap-2 sm:grid-cols-2">
          {actors.map((a) => (
            <button
              key={a.id}
              type="button"
              disabled={a.id === "app" && !w.github.app}
              onClick={() => save.mutate({ github: { actor: a.id } })}
              className="rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-50 data-[on=true]:border-primary data-[on=true]:bg-primary/5"
              data-on={w.github.actor === a.id}
            >
              <div className="text-sm font-medium">{a.title}</div>
              <div className="text-xs text-muted-foreground">{a.body}</div>
            </button>
          ))}
        </div>
      </Section>

      <Section
        title="Connection"
        footer={
          <Button onClick={() => save.mutate({ github: { host, gh_user: ghUser, ...(token ? { token } : {}) } }, { onSuccess: () => setToken("") })} disabled={save.isPending}>
            Save
          </Button>
        }
      >
        <FieldGroup>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>Host</FieldLabel>
              <Input value={host} onChange={(e) => setHost(e.target.value)} placeholder="github.com" />
              <FieldDescription>Change for GitHub Enterprise Server.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel>gh account</FieldLabel>
              <Input value={ghUser} onChange={(e) => setGhUser(e.target.value)} placeholder="active account" />
              <FieldDescription>If you're logged in to several with gh.</FieldDescription>
            </Field>
          </div>
          <SecretField label="Personal access token" has={w.github.has_token} placeholder="github_pat_…" value={token} onChange={setToken} onClear={() => save.mutate({ github: { clear_token: true } })} />
        </FieldGroup>
      </Section>

      <Section
        title="GitHub App (bring your own)"
        description="corev creates a private GitHub App in your account or org with GitHub's manifest flow, keeps its private key here, and acts as that app. Nothing goes through a corev server: there isn't one."
      >
        {w.github.app ? (
          <div className="flex items-center gap-3">
            <Bot className="size-8 text-muted-foreground" />
            <div className="flex-1">
              <div className="font-medium">{w.github.app.name}</div>
              <div className="text-xs text-muted-foreground">
                owned by {w.github.app.owner} · id {w.github.app.id}
              </div>
            </div>
            <Button asChild variant="outline" size="sm">
              <a href={`https://${w.github.host}/apps/${w.github.app.slug}/installations/new`} target="_blank" rel="noreferrer">
                Install on repos <ExternalLink />
              </a>
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Forget app" onClick={() => removeApp.mutate()}>
              <Trash2 />
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <Field className="max-w-xs flex-1">
              <FieldLabel>Create it in</FieldLabel>
              <Input value={org} onChange={(e) => setOrg(e.target.value)} placeholder="org name, or empty for your account" />
            </Field>
            <Button onClick={() => create.mutate()} disabled={create.isPending}>
              {create.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Create GitHub App
            </Button>
          </div>
        )}
        <p className="mt-3 text-xs text-muted-foreground">Permissions: pull requests (read & write), contents (read), metadata (read). No webhook: reviews still start only when you click Review.</p>
      </Section>
    </div>
  );
}

function GitLabTab({ w }: { w: Workspace }) {
  const { identity } = useApp();
  const save = useSave();
  const [host, setHost] = useState(w.gitlab.host);
  const [token, setToken] = useState("");
  return (
    <Section
      title="GitLab"
      description={identity?.gitlab ? `Signed in as ${identity.gitlab.login} (${identity.gitlab.via}).` : "Use the glab CLI's login, or paste a token with the api scope. Works with self-managed GitLab."}
      footer={
        <Button onClick={() => save.mutate({ gitlab: { host, ...(token ? { token, actor: "token" } : {}) } }, { onSuccess: () => setToken("") })} disabled={save.isPending}>
          Save
        </Button>
      }
    >
      <FieldGroup>
        <Field>
          <FieldLabel>Sign in with</FieldLabel>
          <ToggleGroup type="single" variant="outline" value={w.gitlab.actor} onValueChange={(v) => v && save.mutate({ gitlab: { actor: v } })} className="justify-start">
            <ToggleGroupItem value="glab">glab CLI</ToggleGroupItem>
            <ToggleGroupItem value="token">Token</ToggleGroupItem>
            <ToggleGroupItem value="off">Off</ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <Field>
          <FieldLabel>Host</FieldLabel>
          <Input value={host} onChange={(e) => setHost(e.target.value)} placeholder="gitlab.com" />
        </Field>
        <SecretField label="Access token" has={w.gitlab.has_token} placeholder="glpat-…" value={token} onChange={setToken} onClear={() => save.mutate({ gitlab: { clear_token: true } })} />
      </FieldGroup>
    </Section>
  );
}

function LocalTab({ w }: { w: Workspace }) {
  const { wsId } = useApp();
  const qc = useQueryClient();
  const save = useSave();
  const [path, setPath] = useState("");
  const add = useMutation({
    mutationFn: () => api<Workspace>(`${ws(wsId)}/local`, { body: { path } }),
    onSuccess: (w) => {
      qc.setQueryData(["ws", wsId], w);
      qc.invalidateQueries({ queryKey: ["list", wsId, "local"] });
      setPath("");
      toast.success("Repo added");
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Section title="Local repos" description="Review uncommitted work, or a branch against its base, in any git repo on this machine. Works with any host (Bitbucket, Gitea, Azure…). Local reviews can be copied as Markdown, not posted.">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (path.trim()) add.mutate();
        }}
      >
        <Input placeholder="~/code/my-repo" value={path} onChange={(e) => setPath(e.target.value)} className="font-mono" />
        <Button type="submit" disabled={!path.trim() || add.isPending}>
          {add.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Add
        </Button>
      </form>
      <ul className="mt-4 divide-y rounded-lg border">
        {w.local_repos.map((r) => (
          <li key={r} className="flex items-center gap-2 px-3 py-2 font-mono text-sm">
            <FolderGit2 className="size-4 text-muted-foreground" />
            <span className="flex-1 truncate">{r}</span>
            <Button variant="ghost" size="icon-xs" aria-label="Remove" onClick={() => save.mutate({ local_repos: w.local_repos.filter((x) => x !== r) })}>
              <X />
            </Button>
          </li>
        ))}
        {!w.local_repos.length && <li className="px-3 py-4 text-center text-sm text-muted-foreground">No repos yet.</li>}
      </ul>
    </Section>
  );
}

function WorkspaceTab({ w }: { w: Workspace }) {
  const { meta, setWs } = useApp();
  const save = useSave();
  const qc = useQueryClient();
  const [name, setName] = useState(w.name);
  const [orgs, setOrgs] = useState(w.orgs.join(", "));
  const del = useMutation({
    mutationFn: () => api(ws(w.id), { method: "DELETE" }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["meta"] });
      setWs(meta!.workspaces.find((x) => x.id !== w.id)!.id);
      toast.success("Workspace deleted");
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="space-y-4">
      <Section
        title="Workspace"
        description="Each workspace has its own keys, GitHub and GitLab sign-in, local repos and review history, so one org's code and credentials never mix with another's."
        footer={
          <Button onClick={() => save.mutate({ name, orgs: orgs.split(/[\s,]+/).filter(Boolean) })} disabled={save.isPending}>
            Save
          </Button>
        }
      >
        <FieldGroup>
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel>Allowed orgs and groups</FieldLabel>
            <Input value={orgs} onChange={(e) => setOrgs(e.target.value)} placeholder="e.g. my-org, my-gitlab-group (empty = any)" className="font-mono" />
            <FieldDescription>corev refuses to fetch, review or post anything outside these owners in this workspace.</FieldDescription>
          </Field>
        </FieldGroup>
      </Section>
      {(meta?.workspaces.length ?? 0) > 1 && (
        <Alert variant="destructive">
          <AlertTitle>Delete this workspace</AlertTitle>
          <AlertDescription>
            <p>Removes its saved keys, sign-ins and review history from this machine.</p>
            <Button variant="destructive" size="sm" className="mt-2" disabled={del.isPending} onClick={() => confirm(`Delete the workspace "${w.name}"?`) && del.mutate()}>
              <Trash2 /> Delete {w.name}
            </Button>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
