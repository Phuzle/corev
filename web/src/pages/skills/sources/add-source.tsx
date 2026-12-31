// The Add source dialog: a git repo (https or ssh) or a private server, its sign-in, Test, then Add.
// Built from the mockup's AddSourceBody in skill-sources.tsx. Nothing is saved until Add.
// The same form edits a saved source: what's stored (sign-in, deploy key, host key, CA) is kept
// while the address is the same, and has to be entered again for another one.
import { type GitAccount, type HostKey, type SourceAuth, type SourceInput, sourceName, type SourceTest, type SourceType, type SourceView, urlHost } from "@shared/skill-sources";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Building2,
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  FileBadge,
  Fingerprint,
  FolderTree,
  GitBranch,
  KeyRound,
  KeySquare,
  Link2,
  Lock,
  LockOpen,
  Plus,
  Save,
  Server,
  ShieldCheck,
  Tag,
  UserCheck,
  Users,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Code } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, qk, wsPath } from "@/lib/client";
import { shortPin, SOURCE_AREAS, useAccounts, type useSourcePolicy, useSources } from "./api";
import { GitHostIcon, isSsh, urlProblem } from "./marks";

export type GitAuth = "none" | "account" | "token" | "deploy-key";
type ServerAuth = "none" | "bearer" | "basic" | "header";
type Scope = "workspace" | "instance";

/** Where the Test stands. Any change to the form goes back to idle. */
type TestState = { s: "idle" } | { s: "running" } | { s: "hostkey"; keys: HostKey[] } | { s: "ok"; result: SourceTest } | { s: "error"; message: string };
/** A deploy key made for this form; the private half stays on the server. */
export type KeyState = { s: "none" } | { s: "making" } | { s: "ready"; id: string; publicKey: string; scope: Scope } | { s: "error"; message: string };

const KEEP = "Saved. Leave empty to keep it";
const NEW_ADDRESS = "A new address. The saved sign-in, host key and CA stay with the old one.";

const ACCOUNT_BRAND: Record<GitAccount["kind"], BrandId> = { github: "github", gitlab: "gitlab", gitea: "gitea", bitbucket: "bitbucket", azure: "azuredevops" };

/** Whether a typed URL is still the saved one. The server decides; this only picks what the form asks for. */
const sameUrl = (a: string, b: string) => a.trim().replace(/\.git$/, "") === b.replace(/\.git$/, "");

export function AddSourceDialog({ ws, open, onOpenChange, pol, editing }: { ws: string; open: boolean; onOpenChange: (v: boolean) => void; pol: ReturnType<typeof useSourcePolicy>; editing?: SourceView }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:max-w-xl">
        {/* Lives inside the content, so it resets on every open. */}
        <AddSourceBody ws={ws} pol={pol} editing={editing} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function AddSourceBody({ ws, pol, editing, onClose }: { ws: string; pol: ReturnType<typeof useSourcePolicy>; editing?: SourceView; onClose: () => void }) {
  const qc = useQueryClient();
  const enterprise = pol.enterprise;
  const accounts = useAccounts(ws);
  const git = editing?.type === "git" ? editing : undefined;
  const server = editing?.type === "server" ? editing : undefined;
  const [type, setType] = useState<SourceType>(editing?.type ?? "git");
  const [newName, setNewName] = useState(editing?.name ?? "");
  const [gitUrl, setGitUrl] = useState(git?.url ?? "");
  const [ref, setRef] = useState(git?.ref ?? "");
  const [folder, setFolder] = useState(git?.subfolder ?? "");
  const [gitAuth, setGitAuth] = useState<GitAuth>((git?.auth as GitAuth) ?? "none");
  const [account, setAccount] = useState((git?.auth === "account" && git.auth_user) || "");
  const [hostKey, setHostKey] = useState<string | null>(null);
  const [serverUrl, setServerUrl] = useState(server?.url ?? "");
  const [serverAuth, setServerAuth] = useState<ServerAuth>((server?.auth as ServerAuth) ?? "none");
  const [headerName, setHeaderName] = useState((server?.auth === "header" && server.auth_user) || "X-Api-Key");
  const [dropCa, setDropCa] = useState(false);
  const [ca, setCa] = useState<string | null>(null);
  const [caDraft, setCaDraft] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const [user, setUser] = useState((server?.auth === "basic" && server.auth_user) || "");
  const [scope, setScope] = useState<Scope>("workspace");
  const [test, setTest] = useState<TestState>({ s: "idle" });
  const [key, setKey] = useState<KeyState>({ s: "none" });
  const [adding, setAdding] = useState(false);
  /** Anything but the name was changed: it has to be tested before it's saved. */
  const [touched, setTouched] = useState(false);

  const base = scope === "instance" ? "/api/instance/skill-sources" : wsPath(ws, "/skill-sources");
  const url = type === "git" ? gitUrl : serverUrl;
  const problem = urlProblem(url, type);
  const ssh = type === "git" && isSsh(gitUrl);
  const host = urlHost(url) || "the source's host";
  const auth: SourceAuth = type === "git" ? gitAuth : serverAuth;
  const hasSecret = auth !== "none" && auth !== "account";
  const accountList = accounts.data?.accounts ?? [];
  const fits = accountList.filter((a) => a.host === urlHost(gitUrl) || (!a.host.includes(":") && urlHost(gitUrl) === a.host));
  const pickedAccount = account || fits[0]?.id || "";
  const sources = useSources(ws);
  const name = editing ? newName.trim() : sourceName(url, type, sources.data?.sources.map((s) => s.name));

  // What's stored stays with the address it was entered for.
  const same = !!editing && sameUrl(url, editing.url);
  const leaves = !!editing && !same && (editing.has_secret || editing.ca || editing.host_keys.length > 0);
  const savedSecret = same && editing.has_secret && editing.auth === auth;
  const savedHostKey = ssh && same && !hostKey && editing.host_keys.length > 0;
  const savedCa = type === "server" && same && editing.ca && !dropCa && !ca;
  const elsewhere = !!editing && (!same || (type === "git" && ((ref.trim() || "main") !== (editing.ref ?? "main") || folder.trim().replace(/^\/+|\/+$/g, "") !== (editing.subfolder ?? ""))));
  const waits = !!editing && enterprise && pol.policy === "approved" && !pol.canManage && editing.approved && (elsewhere || !!ca || (editing.ca && !savedCa));

  const changed = () => {
    setTest({ s: "idle" });
    setTouched(true);
  };

  const makeKey = async (forScope: Scope) => {
    setKey({ s: "making" });
    try {
      const k = await api<{ key_id: string; public_key: string }>(`${forScope === "instance" ? "/api/instance/skill-sources" : wsPath(ws, "/skill-sources")}/deploy-key`, { method: "POST" });
      setKey({ s: "ready", id: k.key_id, publicKey: k.public_key, scope: forScope });
    } catch (e) {
      setKey({ s: "error", message: (e as Error).message });
    }
  };

  const input = (): SourceInput => ({
    name,
    type,
    url: url.trim(),
    ref: type === "git" ? ref.trim() || null : null,
    subfolder: type === "git" ? folder.trim().replace(/\/$/, "") || null : null,
    auth,
    auth_user: auth === "account" ? pickedAccount : auth === "basic" ? user : auth === "header" ? headerName : null,
    secret: hasSecret && auth !== "deploy-key" ? secret : null,
    key_id: auth === "deploy-key" && key.s === "ready" ? key.id : null,
    ca: type === "server" ? (savedCa ? undefined : ca) : null,
    host_key: ssh ? hostKey : null,
  });

  const runTest = async (askHost = ssh && !hostKey && !savedHostKey) => {
    if (askHost) {
      setTest({ s: "running" });
      try {
        const { keys } = await api<{ keys: HostKey[] }>(`${base}/host-keys`, { body: { url: gitUrl.trim() } });
        setTest({ s: "hostkey", keys });
      } catch (e) {
        setTest({ s: "error", message: (e as Error).message });
      }
      return;
    }
    await fetchTest(hostKey);
  };
  const fetchTest = async (hk: string | null) => {
    setTest({ s: "running" });
    try {
      const result = await api<SourceTest>(`${base}/test`, { body: { ...input(), host_key: ssh ? hk : null, id: editing?.id } });
      setTest({ s: "ok", result });
    } catch (e) {
      setTest({ s: "error", message: (e as Error).message });
    }
  };
  const trustHost = (keys: HostKey[]) => {
    const lines = keys.map((k) => k.line).join("\n");
    setHostKey(lines);
    void fetchTest(lines);
  };

  const add = async () => {
    setAdding(true);
    try {
      const res = await api<{ source: SourceView }>(base, { body: input() });
      void qc.invalidateQueries({ queryKey: qk(ws, "skill-sources") });
      const n = test.s === "ok" ? test.result.skills.length : 0;
      const approval = scope === "workspace" && (enterprise ? pol.policy === "approved" || !res.source.approved : !res.source.approved);
      toast.success(`Added ${res.source.name}`, {
        description: approval ? `Approve it to show its ${n} skills.` : `${n} ${n === 1 ? "skill now shows" : "skills now show"} in Browse. Nothing is installed yet.`,
      });
      onClose();
    } catch (e) {
      toast.error("Couldn't add the source", { description: (e as Error).message });
    } finally {
      setAdding(false);
    }
  };

  const save = async () => {
    setAdding(true);
    try {
      const { source } = await api<{ source: SourceView }>(wsPath(ws, `/skill-sources/${encodeURIComponent(editing!.id)}`), { method: "PUT", body: input() });
      for (const area of SOURCE_AREAS) void qc.invalidateQueries({ queryKey: qk(ws, ...area) });
      toast.success(`Saved ${source.name}`, {
        description:
          editing!.approved && !source.approved
            ? "Its skills stay hidden until an admin approves it again."
            : source.updates
              ? `${source.updates} installed ${source.updates === 1 ? "skill has an update" : "skills have updates"} to review.`
              : undefined,
      });
      onClose();
    } catch (e) {
      toast.error("Couldn't save the source", { description: (e as Error).message });
    } finally {
      setAdding(false);
    }
  };

  const ready =
    !!name &&
    !!url.trim() &&
    !problem &&
    (auth !== "account" || !!pickedAccount) &&
    (auth !== "deploy-key" || savedSecret || (key.s === "ready" && key.scope === scope)) &&
    (!hasSecret || auth === "deploy-key" || savedSecret || !!secret) &&
    (auth !== "basic" || !!user.trim()) &&
    (auth !== "header" || !!headerName.trim());

  return (
    <>
      <DialogHeader className="border-b p-4 pr-12">
        <DialogTitle>{editing ? `Edit ${editing.name}` : "Add a source"}</DialogTitle>
        <DialogDescription>{editing ? "Installed skills keep their text and version until someone applies an update." : "corev reads it, never writes to it, and checks it for updates once a day."}</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <FieldGroup className="gap-5">
          {editing ? (
            <Field>
              <FieldLabel htmlFor="src-name">Name</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <Tag />
                </InputGroupAddon>
                <InputGroupInput id="src-name" className="font-mono text-xs md:text-xs" value={newName} disabled={editing.installed > 0} onChange={(e) => (setNewName(e.target.value), setTest({ s: "idle" }))} />
              </InputGroup>
              <FieldDescription>
                {editing.installed > 0 ? (
                  <>
                    {editing.installed} {editing.installed === 1 ? "skill is" : "skills are"} installed as <Code>{editing.name}/…</Code>, so the name can't change. Uninstall {editing.installed === 1 ? "it" : "them"} first.
                  </>
                ) : (
                  <>
                    Its skills install as <Code>{name || "name"}/…</Code>
                  </>
                )}
              </FieldDescription>
            </Field>
          ) : (
            <Field>
              <FieldTitle id="src-type-label">Type</FieldTitle>
              <ToggleGroup
                type="single"
                variant="outline"
                spacing={0}
                value={type}
                onValueChange={(v) => {
                  if (!v) return;
                  setType(v as SourceType);
                  setSecret("");
                  changed();
                }}
                aria-labelledby="src-type-label"
                className="w-full sm:w-fit"
              >
                <ToggleGroupItem value="git" className="flex-1 px-3 sm:flex-none">
                  <GitBranch /> Git repo
                </ToggleGroupItem>
                <ToggleGroupItem value="server" className="flex-1 px-3 sm:flex-none">
                  <Server /> Private server
                </ToggleGroupItem>
              </ToggleGroup>
              <FieldDescription>
                {type === "git" ? (
                  <>
                    Any host. corev finds skills in <Code>skills/*/SKILL.md</Code>, <Code>.claude/skills</Code>, <Code>.corev/skills</Code>, a root <Code>SKILL.md</Code>, <Code>.claude-plugin/marketplace.json</Code>, or an <Code>index.json</Code> like corev-skills has.
                  </>
                ) : (
                  <>An https server with an index.json and one zip per skill, the same layout as a corev-skills release.</>
                )}
              </FieldDescription>
            </Field>
          )}

          {type === "git" ? (
            <>
              <Field data-invalid={!!problem || undefined}>
                <FieldLabel htmlFor="src-git-url">Repository URL</FieldLabel>
                <InputGroup>
                  <InputGroupAddon>
                    <GitHostIcon url={gitUrl} />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="src-git-url"
                    placeholder="https://github.com/acme/review-skills or git@host:org/repo.git"
                    className="font-mono text-xs md:text-xs"
                    value={gitUrl}
                    aria-invalid={!!problem}
                    onChange={(e) => {
                      setGitUrl(e.target.value);
                      setHostKey(null);
                      changed();
                    }}
                  />
                </InputGroup>
                {problem ? <FieldError>{problem}</FieldError> : <FieldDescription>{leaves ? NEW_ADDRESS : "https or ssh."}</FieldDescription>}
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="src-ref">Branch, tag or commit</FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <GitBranch />
                    </InputGroupAddon>
                    <InputGroupInput id="src-ref" placeholder="default branch" className="font-mono text-xs md:text-xs" value={ref} onChange={(e) => (setRef(e.target.value), changed())} />
                  </InputGroup>
                </Field>
                <Field>
                  <FieldLabel htmlFor="src-folder">
                    Folder <span className="font-normal text-muted-foreground">(optional)</span>
                  </FieldLabel>
                  <InputGroup>
                    <InputGroupAddon>
                      <FolderTree />
                    </InputGroupAddon>
                    <InputGroupInput id="src-folder" placeholder="whole repo" className="font-mono text-xs md:text-xs" value={folder} onChange={(e) => (setFolder(e.target.value), changed())} />
                  </InputGroup>
                </Field>
              </div>
              <GitSignIn
                idPrefix="src"
                auth={gitAuth}
                setAuth={(a) => {
                  setGitAuth(a);
                  setSecret("");
                  changed();
                  if (a === "deploy-key" && !(same && editing.auth === a) && !(key.s === "ready" && key.scope === scope)) void makeKey(scope);
                }}
                accounts={scope === "instance" ? null : { list: accountList, fits, loading: accounts.isLoading, ws }}
                account={pickedAccount}
                setAccount={(v) => (setAccount(v), changed())}
                secret={secret}
                setSecret={(v) => (setSecret(v), changed())}
                deployKey={key}
                onRetryKey={() => (void makeKey(scope), changed())}
                saved={savedSecret ? "kept" : editing?.auth === auth && !same ? "old" : undefined}
              />
              {savedHostKey && test.s !== "hostkey" && (
                <Field>
                  <FieldTitle>Trusted host key</FieldTitle>
                  {editing.host_keys.map((k) => (
                    <Code key={k.fingerprint} className="rounded-lg border px-2.5 py-2 text-xs break-all">
                      {k.type} {k.fingerprint}
                    </Code>
                  ))}
                  <Button size="sm" variant="outline" className="w-fit self-start" disabled={!ready || test.s === "running"} onClick={() => (changed(), void runTest(true))}>
                    <Fingerprint /> Read it again
                  </Button>
                  <FieldDescription>Only needed when the host has a new key.</FieldDescription>
                </Field>
              )}
              <CloneNote />
            </>
          ) : (
            <>
              <Field data-invalid={!!problem || undefined}>
                <FieldLabel htmlFor="src-server-url">Index URL</FieldLabel>
                <InputGroup>
                  <InputGroupAddon>
                    <Link2 />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="src-server-url"
                    placeholder="https://skills.example.com/index.json"
                    className="font-mono text-xs md:text-xs"
                    value={serverUrl}
                    aria-invalid={!!problem}
                    onChange={(e) => {
                      setServerUrl(e.target.value);
                      changed();
                    }}
                  />
                </InputGroup>
                {problem ? <FieldError>{problem}</FieldError> : <FieldDescription>{leaves ? NEW_ADDRESS : "https only. Zips are fetched from the same host."}</FieldDescription>}
              </Field>
              <Field>
                <FieldTitle id="src-server-auth-label">Sign-in</FieldTitle>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  spacing={0}
                  value={serverAuth}
                  onValueChange={(v) => {
                    if (!v) return;
                    setServerAuth(v as ServerAuth);
                    setSecret("");
                    changed();
                  }}
                  aria-labelledby="src-server-auth-label"
                  className="w-full flex-wrap sm:w-fit"
                >
                  <ToggleGroupItem value="none" className="flex-1 sm:flex-none">
                    <LockOpen /> None
                  </ToggleGroupItem>
                  <ToggleGroupItem value="bearer" className="flex-1 sm:flex-none">
                    <KeySquare /> Bearer token
                  </ToggleGroupItem>
                  <ToggleGroupItem value="basic" className="flex-1 sm:flex-none">
                    <UserCheck /> Basic
                  </ToggleGroupItem>
                  <ToggleGroupItem value="header" className="flex-1 sm:flex-none">
                    <KeyRound /> Header
                  </ToggleGroupItem>
                </ToggleGroup>
              </Field>
              {serverAuth === "bearer" && (
                <Field>
                  <FieldLabel htmlFor="src-bearer">Token</FieldLabel>
                  <Input id="src-bearer" type="password" autoComplete="off" placeholder={savedSecret ? KEEP : "Sent as Authorization: Bearer …"} value={secret} onChange={(e) => (setSecret(e.target.value), changed())} />
                </Field>
              )}
              {serverAuth === "basic" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="src-basic-user">Username</FieldLabel>
                    <Input id="src-basic-user" autoComplete="off" value={user} onChange={(e) => (setUser(e.target.value), changed())} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="src-basic-pass">Password</FieldLabel>
                    <Input id="src-basic-pass" type="password" autoComplete="off" placeholder={savedSecret ? KEEP : undefined} value={secret} onChange={(e) => (setSecret(e.target.value), changed())} />
                  </Field>
                </div>
              )}
              {serverAuth === "header" && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="src-header-name">Header name</FieldLabel>
                    <Input id="src-header-name" autoComplete="off" className="font-mono text-xs md:text-xs" value={headerName} onChange={(e) => (setHeaderName(e.target.value), changed())} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="src-header-value">Value</FieldLabel>
                    <Input id="src-header-value" type="password" autoComplete="off" placeholder={savedSecret ? KEEP : undefined} value={secret} onChange={(e) => (setSecret(e.target.value), changed())} />
                  </Field>
                </div>
              )}
              <Field>
                <FieldTitle>
                  CA certificate <span className="font-normal text-muted-foreground">(optional)</span>
                </FieldTitle>
                {ca || savedCa ? (
                  <div className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
                    <FileBadge className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{ca ? `PEM certificate · ${ca.split("\n").length} lines` : "Saved PEM certificate"}</span>
                    <Button variant="ghost" size="xs" onClick={() => (setCa(null), setDropCa(true), changed())}>
                      Remove
                    </Button>
                  </div>
                ) : caDraft !== null ? (
                  <div className="space-y-2">
                    <Textarea aria-label="CA certificate in PEM" placeholder="-----BEGIN CERTIFICATE-----" className="h-24 font-mono text-xs" value={caDraft} onChange={(e) => setCaDraft(e.target.value)} />
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" disabled={!/-----BEGIN CERTIFICATE-----/.test(caDraft)} onClick={() => (setCa(caDraft.trim()), setCaDraft(null), changed())}>
                        <Check /> Use this certificate
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setCaDraft(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button size="sm" variant="outline" className="w-fit self-start" onClick={() => setCaDraft("")}>
                    <FileBadge /> Add a CA certificate
                  </Button>
                )}
                <FieldDescription>For a server signed by your own CA. corev always checks the certificate; there's no option to skip it.</FieldDescription>
              </Field>
            </>
          )}

          {test.s === "hostkey" && (
            <Alert>
              <Fingerprint />
              <AlertTitle>Check the host key of {urlHost(gitUrl)}</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>First time corev connects to this host over ssh. Compare the fingerprint with the one your git admin publishes.</p>
                {test.keys.map((k) => (
                  <Code key={k.line} className="block rounded-md border px-2.5 py-1.5 text-xs break-all">
                    {k.type} {k.fingerprint}
                  </Code>
                ))}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" onClick={() => trustHost(test.keys)}>
                    <ShieldCheck /> It matches, trust this host
                  </Button>
                  <Button size="sm" variant="outline" onClick={changed}>
                    Cancel
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-3" aria-live="polite">
            <Button variant="outline" size="sm" onClick={() => void runTest()} disabled={!ready || test.s === "running" || test.s === "hostkey"}>
              {test.s === "running" ? <Spinner /> : <Zap />} Test
            </Button>
            {test.s === "ok" && (
              <span className="flex min-w-0 items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
                <CircleCheck className="size-4 shrink-0" />
                <span className="min-w-0">
                  {test.result.skills.length} {test.result.skills.length === 1 ? "skill" : "skills"} at <Code className="text-xs">{shortPin(test.result.pin)}</Code> · installs as{" "}
                  <Code className="text-xs">{name}/…</Code>
                </span>
              </span>
            )}
            {test.s === "idle" && <span className="text-xs text-muted-foreground">{type === "git" ? "Clones the ref and lists its skills." : "Fetches the index and lists its skills."}</span>}
          </div>
          {test.s === "error" && (
            <Alert variant="destructive">
              <CircleAlert />
              <AlertTitle>The test failed</AlertTitle>
              <AlertDescription>{test.message}</AlertDescription>
            </Alert>
          )}
          {test.s === "ok" && test.result.errors.length > 0 && (
            <Alert>
              <CircleAlert />
              <AlertTitle>{test.result.errors.length === 1 ? "One thing was left out" : `${test.result.errors.length} things were left out`}</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {test.result.errors.slice(0, 5).map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          {enterprise && pol.instanceAdmin && !editing && (
            <Field>
              <FieldTitle id="src-scope-label">Added for</FieldTitle>
              <RadioGroup
                value={scope}
                onValueChange={(v) => {
                  setScope(v as Scope);
                  if (v === "instance" && gitAuth === "account") setGitAuth("none");
                  if (gitAuth === "deploy-key") void makeKey(v as Scope);
                  changed();
                }}
                aria-labelledby="src-scope-label"
                className="gap-2"
              >
                <FieldLabel htmlFor="src-scope-org">
                  <Field orientation="horizontal">
                    <RadioGroupItem value="workspace" id="src-scope-org" />
                    <FieldContent>
                      <FieldTitle>
                        <Users className="size-4 text-muted-foreground" /> {pol.orgName}
                      </FieldTitle>
                      <FieldDescription className="text-xs">The org's own source. Its admins can see and change it.</FieldDescription>
                    </FieldContent>
                  </Field>
                </FieldLabel>
                <FieldLabel htmlFor="src-scope-instance">
                  <Field orientation="horizontal">
                    <RadioGroupItem value="instance" id="src-scope-instance" />
                    <FieldContent>
                      <FieldTitle>
                        <Building2 className="size-4 text-muted-foreground" /> Whole instance
                      </FieldTitle>
                      <FieldDescription className="text-xs">Instance admins only. corev fetches it itself; orgs can install from it but never see the sign-in.</FieldDescription>
                    </FieldContent>
                  </Field>
                </FieldLabel>
              </RadioGroup>
            </Field>
          )}

          <SecretNote host={host} show={hasSecret} enterprise={enterprise} instance={scope === "instance"} />
          {editing && editing.installed > 0 && elsewhere && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <CircleAlert className="mt-px size-3.5 shrink-0" /> Installed skills stay as they are. Where the new place has other text, you get an update to review.
            </p>
          )}
          {waits && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="mt-px size-3.5 shrink-0" /> Saving sends the source back to an admin. Its skills stay hidden until it's approved again.
            </p>
          )}
          {!editing && scope === "workspace" && enterprise && pol.policy === "approved" && !pol.canManage && (
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="mt-px size-3.5 shrink-0" /> New sources start unapproved. Their skills stay hidden until an admin approves the source.
            </p>
          )}
        </FieldGroup>
      </div>
      <DialogFooter className="m-0">
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        {editing ? (
          <Button onClick={() => void save()} disabled={!ready || adding || (touched ? test.s !== "ok" : name === editing.name)}>
            {adding ? <Spinner /> : <Save />} Save
          </Button>
        ) : (
          <Button onClick={() => void add()} disabled={test.s !== "ok" || adding}>
            {adding ? <Spinner /> : <Plus />} Add source
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

/** Where a sign-in secret goes, and where it never goes. */
export function SecretNote({ host, show, enterprise, instance }: { host: string; show: boolean; enterprise: boolean; instance?: boolean }) {
  if (!show) return null;
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <Lock className="mt-px size-3.5 shrink-0" />
      <span>
        Encrypted for {instance ? "the instance" : enterprise ? "this org" : "this workspace"} and sent only to <span className="font-mono text-foreground">{host}</span>. If it redirects to another host, corev drops the sign-in. It's never
        shown again.
      </span>
    </p>
  );
}

/** Git sign-in: none, a connected git account, a token, or a deploy key corev generates. */
export function GitSignIn({
  idPrefix,
  auth,
  setAuth,
  accounts,
  account,
  setAccount,
  secret,
  setSecret,
  deployKey,
  onRetryKey,
  saved,
}: {
  idPrefix: string;
  auth: GitAuth;
  setAuth: (a: GitAuth) => void;
  /** null where connected accounts can't be used (an instance source, an import). */
  accounts: { list: GitAccount[]; fits: GitAccount[]; loading: boolean; ws: string } | null;
  account: string;
  setAccount: (v: string) => void;
  secret: string;
  setSecret: (v: string) => void;
  /** null where a deploy key can't be used. */
  deployKey: KeyState | null;
  onRetryKey?: () => void;
  /** Editing a source with a sign-in of this kind: kept while its field is empty, or left with the old address. */
  saved?: "kept" | "old";
}) {
  const labelId = `${idPrefix}-auth-label`;
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => toast.success("Copied the public key"),
      () => toast.error("Couldn't copy the public key"),
    );
  return (
    <>
      <Field>
        <FieldTitle id={labelId}>Sign-in</FieldTitle>
        <ToggleGroup type="single" variant="outline" spacing={0} value={auth} onValueChange={(v) => v && setAuth(v as GitAuth)} aria-labelledby={labelId} className="w-full flex-wrap sm:w-fit">
          <ToggleGroupItem value="none" className="flex-1 sm:flex-none">
            <LockOpen /> None
          </ToggleGroupItem>
          {accounts && (
            <ToggleGroupItem value="account" className="flex-1 sm:flex-none">
              <UserCheck /> Connected account
            </ToggleGroupItem>
          )}
          <ToggleGroupItem value="token" className="flex-1 sm:flex-none">
            <KeySquare /> Token
          </ToggleGroupItem>
          {deployKey && (
            <ToggleGroupItem value="deploy-key" className="flex-1 sm:flex-none">
              <KeyRound /> Deploy key
            </ToggleGroupItem>
          )}
        </ToggleGroup>
        {auth === "none" && <FieldDescription>For public repos.</FieldDescription>}
      </Field>
      {auth === "account" && accounts && (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-account`}>Account</FieldLabel>
          {accounts.loading ? (
            <Spinner />
          ) : accounts.list.length === 0 ? (
            <Empty className="border p-4">
              <EmptyHeader>
                <EmptyTitle>No git accounts connected</EmptyTitle>
                <EmptyDescription>
                  Connect one in{" "}
                  <Link to="/w/$ws/connectors" params={{ ws: accounts.ws }} className="underline underline-offset-4">
                    Connectors
                  </Link>
                  , or use a token.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Select value={account} onValueChange={setAccount}>
              <SelectTrigger id={`${idPrefix}-account`} className="w-full sm:w-72">
                <SelectValue placeholder="Pick an account" />
              </SelectTrigger>
              <SelectContent>
                {accounts.list.map((a) => (
                  <SelectItem key={a.id} value={a.id} disabled={!accounts.fits.some((f) => f.id === a.id)}>
                    <BrandIcon brand={ACCOUNT_BRAND[a.kind]} tone="mono" /> {a.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <FieldDescription>One of your git connectors. Its token is used for this host only{accounts.list.length > 0 && accounts.fits.length === 0 ? ", and none of yours is for this host" : ""}.</FieldDescription>
        </Field>
      )}
      {auth === "token" && (
        <Field>
          <FieldLabel htmlFor={`${idPrefix}-token`}>Access token</FieldLabel>
          <Input id={`${idPrefix}-token`} type="password" autoComplete="off" placeholder={saved === "kept" ? KEEP : "Read access to this repo only"} value={secret} onChange={(e) => setSecret(e.target.value)} />
        </Field>
      )}
      {auth === "deploy-key" && deployKey && (
        <Field>
          <FieldTitle>{saved && deployKey.s === "none" ? "Deploy key" : "Public key"}</FieldTitle>
          {saved && deployKey.s === "none" ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <KeyRound className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">{saved === "kept" ? "The saved key is used" : "The saved key stays with the old address"}</span>
              <Button variant="outline" size="xs" onClick={onRetryKey}>
                Make a new key
              </Button>
            </div>
          ) : deployKey.s === "ready" ? (
            <div className="flex items-start gap-2">
              <Code className="min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-xs break-all">{deployKey.publicKey}</Code>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="Copy public key" onClick={() => copy(deployKey.publicKey)}>
                    <Copy />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Copy public key</TooltipContent>
              </Tooltip>
            </div>
          ) : deployKey.s === "error" ? (
            <Alert variant="destructive">
              <CircleAlert />
              <AlertTitle>Couldn't make a key</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>{deployKey.message}</p>
                <Button size="sm" variant="outline" onClick={onRetryKey}>
                  Try again
                </Button>
              </AlertDescription>
            </Alert>
          ) : (
            <span className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner /> Making a key…
            </span>
          )}
          {!(saved && deployKey.s === "none") && <FieldDescription>Add it to the repo as a read-only deploy key, then Test. corev keeps the private half and uses it over ssh.</FieldDescription>}
        </Field>
      )}
    </>
  );
}

/** Clone limits, said once where a clone starts. */
export function CloneNote() {
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <CircleAlert className="mt-px size-3.5 shrink-0" />
      Shallow clone of one commit in a sandbox: no hooks, submodules or LFS. Scripts in a skill are kept as reference and never run.
    </p>
  );
}
