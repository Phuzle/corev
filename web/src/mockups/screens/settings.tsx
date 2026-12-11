import { cn } from "cn";
import { Archive, Ban, Briefcase, Building2, Check, CircleCheck, CirclePause, CircleStop, Clock, Copy, Cpu, Database, Download, ExternalLink, Eye, FolderLock, FolderPlus, FolderX, Gauge, HardDrive, Info, KeyRound, Lock, LockOpen, LogIn, Monitor, MonitorSmartphone, Moon, Network, Palette, Play, RefreshCw, RotateCw, Rows2, Rows4, Server, Settings2, Shield, ShieldCheck, Sparkles, Sun, SunMoon, Trash2, Upload, Wrench, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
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
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { about, allowedRoots, capacity, modelConnectors, orgs, rateLimits, refusedPaths, workers, workspaces } from "../data";
import { Code, Kv, Locked, Monogram, PageHeader } from "../kit";
import { type AccentId, AccentPicker, accents, setAccent, type ThemeChoice, ThemePicker, useAccent, useThemeChoice } from "../lib/appearance";
import { CoriSettings } from "../cori";
import { useNav } from "../lib/nav";

type SectionId = "general" | "security" | "repos" | "data" | "workers" | "appearance" | "cori" | "about";

function useMediaQuery(query: string) {
  const [match, setMatch] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

function useBusy() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = (key: string, message: string, description?: string) => {
    setBusy(key);
    setTimeout(() => {
      setBusy(null);
      toast.success(message, description ? { description } : undefined);
    }, 800);
  };
  return { busy, run };
}

export default function Screen() {
  const { edition, params } = useNav();
  const personal = edition === "personal";
  const wide = useMediaQuery("(min-width: 1024px)");
  const [tab, setTab] = useState<SectionId>((params.section as SectionId) || "general");

  const sections: { id: SectionId; label: string; icon: typeof Info }[] = [
    { id: "general", label: "General", icon: Settings2 },
    { id: "security", label: "Security", icon: Shield },
    ...(personal ? [{ id: "repos" as const, label: "Local repos", icon: FolderLock }] : []),
    { id: "data", label: "Data", icon: Database },
    { id: "workers", label: "Workers", icon: Cpu },
    { id: "appearance", label: "Appearance", icon: Palette },
    { id: "cori", label: "Cori", icon: Sparkles },
    { id: "about", label: "About", icon: Info },
  ];
  const current = sections.some((s) => s.id === tab) ? tab : "general";

  return (
    <>
      <PageHeader
        title="Settings"
        description={personal ? "This install of corev: workspaces, security, data and workers. Policies and limits live on their own pages." : "Instance settings for corev.acme.dev. Org policies and limits live on their own pages."}
      />
      <Tabs value={current} onValueChange={(v) => setTab(v as SectionId)} orientation={wide ? "vertical" : "horizontal"} className="gap-4 lg:gap-8">
        <TabsList
          variant={wide ? "line" : "default"}
          className={cn(wide ? "sticky top-20 w-48 shrink-0 items-stretch self-start" : "no-scrollbar w-full justify-start overflow-x-auto overflow-y-hidden")}
        >
          {sections.map((s) => (
            <TabsTrigger key={s.id} value={s.id} className={cn(wide ? "px-2.5 py-1.5" : "flex-none")}>
              <s.icon /> {s.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="min-w-0 flex-1">
          <TabsContent value="general">{personal ? <GeneralPersonal /> : <GeneralEnterprise />}</TabsContent>
          <TabsContent value="security">{personal ? <SecurityPersonal /> : <SecurityEnterprise />}</TabsContent>
          {personal && (
            <TabsContent value="repos">
              <LocalRepos />
            </TabsContent>
          )}
          <TabsContent value="data">
            <DataSection />
          </TabsContent>
          <TabsContent value="workers">
            <Workers />
          </TabsContent>
          <TabsContent value="appearance">
            <Appearance />
          </TabsContent>
          <TabsContent value="cori">
            <CoriSettings />
          </TabsContent>
          <TabsContent value="about">
            <About />
          </TabsContent>
        </div>
      </Tabs>
    </>
  );
}

function Section({ title, icon, description, action, children, footer }: { title: string; icon?: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          {icon && <span className="flex shrink-0 text-muted-foreground [&_svg:not([class*='size-'])]:size-4">{icon}</span>}
          {title}
        </CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="min-w-0">{children}</CardContent>
      {footer && <CardFooter className="flex flex-wrap justify-end gap-2">{footer}</CardFooter>}
    </Card>
  );
}

function SaveButton({ what }: { what: string }) {
  const { busy, run } = useBusy();
  return (
    <Button onClick={() => run("save", `${what} saved`)} disabled={busy === "save"}>
      {busy === "save" ? <Spinner /> : <Check />} Save
    </Button>
  );
}

// ───────────────────────── General ─────────────────────────

function GeneralPersonal() {
  return (
    <div className="flex flex-col gap-4">
      <Section title="Workspace" icon={<Briefcase />} description="Settings for the workspace you're in. Each workspace keeps its own data, keys and worker." footer={<SaveButton what="Workspace settings" />}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="ws-name">Workspace name</FieldLabel>
            <Input id="ws-name" defaultValue={workspaces[0].name} />
          </Field>
          <Field>
            <FieldLabel htmlFor="ws-model">Default model</FieldLabel>
            <ModelSelect id="ws-model" />
            <FieldDescription>Used by agents set to "default". Agents and repos can pick their own.</FieldDescription>
          </Field>
        </FieldGroup>
      </Section>
    </div>
  );
}

function ModelSelect({ id }: { id: string }) {
  return (
    <Select defaultValue="anthropic/claude-sonnet-5-5">
      <SelectTrigger id={id} className="w-full sm:w-80">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {modelConnectors
          .filter((c) => c.status !== "error")
          .map((c) => (
            <SelectGroup key={c.id}>
              <SelectLabel className="flex items-center gap-1.5">
                <BrandIcon brand={guessBrand(c.preset)} className="size-3.5" />
                {c.name}
                {c.kind === "local" ? " · local" : ""}
              </SelectLabel>
              {c.models.map((mo) => (
                <SelectItem key={mo.id} value={`${c.id}/${mo.id}`}>
                  <BrandIcon brand={guessBrand(mo.id)} tone="mono" fallback={Cpu} />
                  <span className="font-mono text-xs">{mo.id}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
      </SelectContent>
    </Select>
  );
}

function GeneralEnterprise() {
  return (
    <div className="flex flex-col gap-4">
      <Section title="Instance" icon={<Server />} description="Shown on the sign-in page and in emails." footer={<SaveButton what="Instance settings" />}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="inst-name">Instance name</FieldLabel>
            <Input id="inst-name" defaultValue="Acme code review" />
          </Field>
          <Field>
            <FieldLabel htmlFor="inst-url">Base URL</FieldLabel>
            <Input id="inst-url" defaultValue="https://corev.acme.dev" className="font-mono" />
            <FieldDescription>Used for sign-in callbacks, webhook URLs and links in Slack and email. Must be HTTPS.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="inst-model">Default model for new orgs</FieldLabel>
            <ModelSelect id="inst-model" />
          </Field>
        </FieldGroup>
      </Section>
      <Section title="Setup" icon={<Wrench />}>
        <div className="divide-y">
          <Kv k="Set up by">Maya Chen · maya@acme.dev</Kv>
          <Kv k="Set up on">3 Oct 2026, through the one-time setup URL</Kv>
          <Kv k="Instance admins">Maya Chen, Arjun Mehta</Kv>
          <Kv k="Organizations">{orgs.map((o) => o.name).join(", ")}</Kv>
        </div>
      </Section>
    </div>
  );
}

// ───────────────────────── Security ─────────────────────────

function SecurityPersonal() {
  const [passphrase, setPassphrase] = useState(true);
  const [ghLogin, setGhLogin] = useState<Record<string, boolean>>({ personal: true, northwind: false, side: false });
  const { go } = useNav();

  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Passphrase"
        icon={<KeyRound />}
        description="Encrypts the vault with a key derived from your passphrase. After a restart, reviews and secrets stay locked until you enter it."
        action={
          passphrase ? (
            <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
              <Lock /> On
            </Badge>
          ) : (
            <Badge variant="outline">
              <LockOpen /> Off
            </Badge>
          )
        }
      >
        {passphrase ? (
          <div className="flex flex-col gap-4">
            <div className="divide-y">
              <Kv k="Set">12 Nov 2026</Kv>
              <Kv k="Last unlocked">today, 09:12 from this browser</Kv>
            </div>
            <div className="flex flex-wrap gap-2">
              <ChangePassphrase />
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline">
                    <LockOpen /> Remove passphrase
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Remove the passphrase?</AlertDialogTitle>
                    <AlertDialogDescription>
                      corev goes back to a key file at {about.dataDir.personal}/master.key and stops asking to unlock. It will also refuse to bind to anything but loopback.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      onClick={() => {
                        setPassphrase(false);
                        toast.success("Passphrase removed", { description: "The vault now uses master.key (0600)." });
                      }}
                    >
                      <LockOpen /> Remove
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted-foreground">The vault uses a key file. Anyone who can read {about.dataDir.personal} can read your saved keys.</p>
            <Button
              onClick={() => {
                setPassphrase(true);
                toast.success("Passphrase set", { description: "corev locks after 8 h idle and after every restart." });
              }}
            >
              <KeyRound /> Set a passphrase
            </Button>
          </div>
        )}
      </Section>

      <Section title="Locking and network" icon={<Network />} footer={<SaveButton what="Security settings" />}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="autolock">Auto-lock after</FieldLabel>
            <Select defaultValue="8" disabled={!passphrase}>
              <SelectTrigger id="autolock" className="w-full sm:w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="1">1 hour idle</SelectItem>
                <SelectItem value="4">4 hours idle</SelectItem>
                <SelectItem value="8">8 hours idle</SelectItem>
                <SelectItem value="24">24 hours idle</SelectItem>
                <SelectItem value="never">Only on restart</SelectItem>
              </SelectContent>
            </Select>
            {!passphrase && <FieldDescription>Needs a passphrase.</FieldDescription>}
          </Field>
          <Field>
            <FieldLabel htmlFor="bind">Bind address</FieldLabel>
            <Input id="bind" defaultValue="127.0.0.1:4985" className="font-mono sm:w-64" />
            <FieldDescription>
              corev refuses a non-loopback address (like <Code>0.0.0.0</Code> or a LAN IP) unless a passphrase is set. Takes effect after a restart.
            </FieldDescription>
          </Field>
        </FieldGroup>
      </Section>

      <Section
        title="Use this machine's gh login"
        icon={<BrandIcon brand="github" tone="mono" />}
        description="When on, gh and git in that workspace use your own ~/.config/gh. When off, they run with a sandboxed HOME inside the workspace and see only the tokens you saved there. Off for new workspaces."
      >
        <div className="flex flex-col divide-y">
          {workspaces.map((w) => (
            <Field key={w.id} orientation="horizontal" className="py-3 first:pt-0 last:pb-0">
              <Monogram text={w.initials} />
              <FieldContent className="min-w-0">
                <FieldTitle>{w.name}</FieldTitle>
                <FieldDescription className="truncate">{ghLogin[w.id] ? "Uses gh auth on this machine" : "Sandboxed HOME · own tokens only"}</FieldDescription>
              </FieldContent>
              <Switch
                checked={!!ghLogin[w.id]}
                aria-label={`Use this machine's gh login in ${w.name}`}
                onCheckedChange={(v) => {
                  setGhLogin((s) => ({ ...s, [w.id]: v }));
                  toast.info(v ? `${w.name} now uses this machine's gh login` : `${w.name} now uses a sandboxed HOME`, { description: "The workspace's worker restarts to pick it up." });
                }}
              />
            </Field>
          ))}
        </div>
      </Section>

      <Section title="Sessions" icon={<MonitorSmartphone />}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">1 browser session open: this one. Locking ends it.</p>
          <Button variant="outline" disabled={!passphrase} onClick={() => go("unlock")}>
            <Lock /> Lock now
          </Button>
        </div>
      </Section>
    </div>
  );
}

function ChangePassphrase() {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <KeyRound /> Change passphrase
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change passphrase</DialogTitle>
          <DialogDescription>The vault is re-encrypted with the new key. Saved secrets and reviews are kept.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="pp-current">Current passphrase</FieldLabel>
            <Input id="pp-current" type="password" autoComplete="current-password" />
          </Field>
          <Field>
            <FieldLabel htmlFor="pp-new">New passphrase</FieldLabel>
            <Input id="pp-new" type="password" autoComplete="new-password" />
            <FieldDescription>At least 12 characters. It can't be recovered if you forget it.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="pp-confirm">Repeat new passphrase</FieldLabel>
            <Input id="pp-confirm" type="password" autoComplete="new-password" />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            disabled={saving}
            onClick={() => {
              setSaving(true);
              setTimeout(() => {
                setSaving(false);
                setOpen(false);
                toast.success("Passphrase changed", { description: "Vault re-encrypted. Other sessions were signed out." });
              }, 900);
            }}
          >
            {saving ? <Spinner /> : <Check />} Change
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SecurityEnterprise() {
  const signin = rateLimits.find((r) => r.label === "Sign-in attempts");
  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Master key"
        icon={<KeyRound />}
        description="Wraps each org's data key. Read from the environment at start-up; it can't be changed here."
        action={
          <Badge variant="outline">
            <Eye /> Read-only
          </Badge>
        }
      >
        <div className="divide-y">
          <Kv k="Source">
            <Code>COREV_MASTER_KEY_FILE</Code>
          </Kv>
          <Kv k="Path">
            <span className="font-mono text-xs">/run/secrets/corev_master_key</span>
          </Kv>
          <Kv k="Loaded">3 d 4 h ago · AES-256-GCM</Kv>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">corev won't start without a master key. It never leaves the main process; workers only get their own org's unwrapped data key.</p>
      </Section>

      <Section title="Sessions and sign-in" icon={<LogIn />} footer={<SaveButton what="Session settings" />}>
        <FieldGroup>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="lifetime">Session lifetime</FieldLabel>
              <Select defaultValue="14d">
                <SelectTrigger id="lifetime" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="1d">1 day</SelectItem>
                  <SelectItem value="7d">7 days</SelectItem>
                  <SelectItem value="14d">14 days</SelectItem>
                  <SelectItem value="30d">30 days</SelectItem>
                </SelectContent>
              </Select>
              <FieldDescription>Then people sign in again.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="idle">Idle timeout</FieldLabel>
              <Select defaultValue="8h">
                <SelectTrigger id="idle" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="30m">30 minutes</SelectItem>
                  <SelectItem value="2h">2 hours</SelectItem>
                  <SelectItem value="8h">8 hours</SelectItem>
                  <SelectItem value="24h">24 hours</SelectItem>
                </SelectContent>
              </Select>
              <FieldDescription>Orgs can set a shorter one.</FieldDescription>
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="ratelimit">Sign-in rate limit</FieldLabel>
            <InputGroup className="sm:w-80">
              <InputGroupInput id="ratelimit" defaultValue="10" inputMode="numeric" />
              <InputGroupAddon align="inline-end">attempts per 10 min per IP</InputGroupAddon>
            </InputGroup>
            <FieldDescription>{signin ? `${signin.hits24h} hits in the last 24 h.` : null} Failed attempts are logged in each org's audit log.</FieldDescription>
          </Field>
        </FieldGroup>
      </Section>

      <Alert>
        <Shield />
        <AlertTitle>Cookies</AlertTitle>
        <AlertDescription>
          Sessions are stored on the server. The cookie is HttpOnly, Secure (behind TLS) and SameSite=Lax, and every write also needs the <Code>X-Corev</Code> header.
        </AlertDescription>
      </Alert>
    </div>
  );
}

// ───────────────────────── Local repos ─────────────────────────

function LocalRepos() {
  const [roots, setRoots] = useState(allowedRoots);
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim();
    if (!v) return;
    setRoots((r) => [...r, v]);
    setDraft("");
    toast.success(`Added ${v}`, { description: "Resolved with realpath to /Users/you/" + v.replace(/^~\//, "") });
  };
  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Allowed root folders"
        icon={<FolderLock />}
        description="Local git repos must live inside one of these folders. Each path is resolved with realpath first, so symlinks and .. that lead outside a root are refused."
      >
        <div className="flex flex-col gap-4">
          <ul className="flex flex-col divide-y rounded-lg border">
            {roots.map((r) => (
              <li key={r} className="flex min-w-0 items-center gap-3 px-3 py-2">
                <FolderLock className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-mono text-sm">{r}</span>
                <span className="hidden text-xs text-muted-foreground sm:inline">{r === "~/code" ? "7 repos" : "2 repos"}</span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove ${r}`} onClick={() => setRoots((x) => x.filter((y) => y !== r))}>
                      <X />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Remove folder</TooltipContent>
                </Tooltip>
              </li>
            ))}
            {roots.length === 0 && (
              <li className="flex items-center justify-center gap-2 px-3 py-4 text-sm text-muted-foreground">
                <FolderX className="size-4 shrink-0" /> No folders yet. Local git is off until you add one.
              </li>
            )}
          </ul>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input placeholder="~/projects" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} className="font-mono" aria-label="Folder to allow" />
            <Button variant="outline" onClick={add}>
              <FolderPlus /> Add folder
            </Button>
          </div>
        </div>
      </Section>
      <Section title="Recently refused" icon={<Ban />} description="Paths a review or the repo picker asked for that fell outside the allowlist.">
        <ul className="flex flex-col gap-2">
          {refusedPaths.map((p) => (
            <li key={p.path} className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
              <span className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
                <Ban className="size-3.5 shrink-0 text-destructive" />
                <span className="truncate">{p.path}</span>
              </span>
              <span className="text-xs text-muted-foreground">{p.why}</span>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

// ───────────────────────── Data ─────────────────────────

function DataSection() {
  const { edition } = useNav();
  const personal = edition === "personal";
  const dir = about.dataDir[edition];
  const [findingsOnly, setFindingsOnly] = useState(false);
  const scope = personal ? "this workspace" : "Acme Inc.";

  return (
    <div className="flex flex-col gap-4">
      <Section title="Storage" icon={<HardDrive />}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="datadir">Data directory</FieldLabel>
            <InputGroup className="sm:w-96">
              <InputGroupInput id="datadir" readOnly value={dir} className="font-mono" />
              <InputGroupAddon align="inline-end">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <InputGroupButton
                      size="icon-xs"
                      aria-label="Copy path"
                      onClick={() => {
                        void navigator.clipboard?.writeText(dir).catch(() => undefined);
                        toast.info("Path copied");
                      }}
                    >
                      <Copy />
                    </InputGroupButton>
                  </TooltipTrigger>
                  <TooltipContent>Copy path</TooltipContent>
                </Tooltip>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription>
              <Code>control.db</Code> plus one folder per {personal ? "workspace" : "org"} under <Code>tenants/</Code>, each with its own database, skills and sandbox HOME.
            </FieldDescription>
          </Field>
        </FieldGroup>
      </Section>

      <Section title="Retention" icon={<Clock />} description={`Applies to ${scope}.`} footer={<SaveButton what="Retention" />}>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="retention">Delete stored diffs and prompts after</FieldLabel>
            {personal ? (
              <RetentionSelect />
            ) : (
              <Locked layer="org Acme Inc." by="Maya Chen" className="w-full sm:w-56">
                <RetentionSelect disabled />
              </Locked>
            )}
            <FieldDescription>Findings, summaries and costs are kept.</FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="findings-only">Store findings only</FieldLabel>
              <FieldDescription>Never write file contents or prompts to disk. Re-opening a review shows findings without the diff.</FieldDescription>
            </FieldContent>
            <Switch id="findings-only" checked={findingsOnly} onCheckedChange={setFindingsOnly} />
          </Field>
        </FieldGroup>
      </Section>

      <Alert>
        <Upload />
        <AlertTitle>Imported config.json</AlertTitle>
        <AlertDescription>
          <p>
            On 3 Dec 2026, corev moved the old config into the new layout: {personal ? "3 workspaces, 5 keys, 9 local repos and 212 reviews" : "1 org, 4 keys and 1,180 reviews"}.
          </p>
          <p className="mt-1 break-all">
            Backup: <span className="font-mono text-xs">{dir}/config.json.bak-2026-12-03</span>
          </p>
        </AlertDescription>
      </Alert>

      <Section title={personal ? "Export or delete this workspace" : "Export or delete this org"} icon={<Archive />} description="Exports include reviews, findings, agents, groups, skills and policies. Secrets are never exported.">
        <div className="flex flex-wrap gap-2">
          <ExportDialog scope={scope} />
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive">
                <Trash2 /> Delete {personal ? "workspace" : "org"}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete {personal ? workspaces[0].name : "Acme Inc."}?</AlertDialogTitle>
                <AlertDialogDescription>
                  This removes its folder, database, saved keys and every review. It can't be undone. {personal ? "Other workspaces aren't touched." : "Members lose access straight away."}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction variant="destructive" onClick={() => toast.error("Mockup: nothing was deleted")}>
                  <Trash2 /> Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </Section>
    </div>
  );
}

function RetentionSelect({ disabled }: { disabled?: boolean }) {
  const { edition } = useNav();
  return (
    <Select defaultValue={edition === "personal" ? "90" : "30"} disabled={disabled}>
      <SelectTrigger id="retention" className="w-full sm:w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        <SelectItem value="7">7 days</SelectItem>
        <SelectItem value="30">30 days</SelectItem>
        <SelectItem value="90">90 days</SelectItem>
        <SelectItem value="never">Never delete</SelectItem>
      </SelectContent>
    </Select>
  );
}

function ExportDialog({ scope }: { scope: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button variant="outline">
          <Download /> Export
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Export {scope}?</AlertDialogTitle>
          <AlertDialogDescription>A .tar.zst archive with a JSON file per table. API keys, tokens and the vault stay behind; you'll add them again after importing.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(e) => {
              e.preventDefault();
              setBusy(true);
              setTimeout(() => {
                setBusy(false);
                setOpen(false);
                toast.success("Export ready", { description: "corev-export-2026-12-10.tar.zst · 48 MB" });
              }, 900);
            }}
          >
            {busy ? <Spinner /> : <Download />} Export
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ───────────────────────── Workers ─────────────────────────

function Workers() {
  const { edition, go } = useNav();
  const rows = workers[edition];
  const { busy, run } = useBusy();
  const stateClass = {
    running: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    idle: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    stopped: "bg-muted text-muted-foreground",
  } as const;

  return (
    <div className="flex flex-col gap-4">
      <Card className="min-w-0 gap-0 pb-0">
        <CardHeader className="border-b">
          <CardTitle className="flex items-center gap-2">
            <Cpu className="size-4 text-muted-foreground" /> Tenant workers
          </CardTitle>
          <CardDescription>One isolated process per {edition === "personal" ? "workspace" : "org"}, stopped after 15 minutes idle, restarted on crash. Each one holds only its own data key.</CardDescription>
        </CardHeader>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">{edition === "personal" ? "Workspace" : "Organization"}</TableHead>
              <TableHead className="hidden sm:table-cell">PID</TableHead>
              <TableHead>State</TableHead>
              <TableHead className="hidden md:table-cell">Memory</TableHead>
              <TableHead className="hidden md:table-cell">Uptime</TableHead>
              <TableHead className="pr-4 text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((w) => (
              <TableRow key={w.tenant}>
                <TableCell className="max-w-56 pl-4">
                  <div className="flex min-w-0 items-center gap-2">
                    <Monogram text={w.initials} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate font-medium">{w.tenant}</div>
                      <div className="truncate text-xs text-muted-foreground">{w.note}</div>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="hidden font-mono text-xs sm:table-cell">{w.pid ?? "—"}</TableCell>
                <TableCell>
                  <Badge className={cn("capitalize", stateClass[w.state])}>
                    {w.state === "running" ? <CircleCheck /> : w.state === "idle" ? <CirclePause /> : <CircleStop />}
                    {w.state}
                  </Badge>
                </TableCell>
                <TableCell className="hidden tabular-nums md:table-cell">{w.memory}</TableCell>
                <TableCell className="hidden text-muted-foreground md:table-cell">{w.uptime}</TableCell>
                <TableCell className="pr-4 text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy === w.tenant}
                    onClick={() => run(w.tenant, w.state === "stopped" ? `Started worker for ${w.tenant}` : `Restarted worker for ${w.tenant}`, `pid ${48000 + Math.floor(Math.random() * 900)}`)}
                  >
                    {busy === w.tenant ? <Spinner /> : w.state === "stopped" ? <Play /> : <RotateCw />} {w.state === "stopped" ? "Start" : "Restart"}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Section
        title="Capacity"
        icon={<Gauge />}
        description="Applies live. A value set by a flag or environment variable wins and shows as locked here."
        action={
          <Button variant="ghost" size="sm" onClick={() => go("system")}>
            <Server data-icon="inline-start" /> System
          </Button>
        }
        footer={<SaveButton what="Capacity" />}
      >
        <FieldGroup>
          {capacity.map((c) => (
            <Field key={c.label} orientation="responsive">
              <FieldContent>
                <FieldLabel htmlFor={`cap-${c.label}`}>{c.label}</FieldLabel>
                <FieldDescription>{c.hint}</FieldDescription>
              </FieldContent>
              {c.flag ? (
                <Locked layer="the command line" by={c.flag}>
                  <Input id={`cap-${c.label}`} defaultValue={c.value} disabled className="w-24 text-right tabular-nums" />
                </Locked>
              ) : (
                <Input id={`cap-${c.label}`} defaultValue={c.value} inputMode="numeric" className="w-24 text-right tabular-nums" />
              )}
            </Field>
          ))}
        </FieldGroup>
      </Section>
    </div>
  );
}

// ───────────────────────── Appearance ─────────────────────────

function Appearance() {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const [theme, setTheme] = useThemeChoice();
  const accent = useAccent();
  const [density, setDensity] = useState("comfortable");
  const [orgAccent, setOrgAccent] = useState<AccentId>("plum");
  const [orgTheme, setOrgTheme] = useState<ThemeChoice>("system");
  const where = enterprise ? "Saved to your account, on every device you sign in from." : "Saved in this browser.";

  return (
    <div className="flex flex-col gap-4">
      <Section title="Theme" icon={<SunMoon />} description={where}>
        <RadioGroup value={theme} onValueChange={(v) => setTheme(v as ThemeChoice)} className="grid gap-3 sm:grid-cols-3">
          {[
            { v: "light", label: "Light", hint: "Always light", icon: Sun },
            { v: "dark", label: "Dark", hint: "Always dark", icon: Moon },
            { v: "system", label: "System", hint: "Follow the OS", icon: Monitor },
          ].map((o) => (
            <FieldLabel key={o.v} htmlFor={`theme-${o.v}`}>
              <Field orientation="horizontal">
                <o.icon className="size-4 shrink-0 text-muted-foreground" />
                <FieldContent>
                  <FieldTitle>{o.label}</FieldTitle>
                  <FieldDescription>{o.hint}</FieldDescription>
                </FieldContent>
                <RadioGroupItem value={o.v} id={`theme-${o.v}`} />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
      </Section>

      <Section
        title="Accent"
        icon={<Palette />}
        description={
          <>
            Buttons, links, focus rings, progress and charts. {where} The corev logo stays Ember{enterprise ? `; your org's default is ${accents.find((a) => a.id === orgAccent)!.name}` : ""}.
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <AccentPicker value={accent} onChange={(a) => (setAccent(a), toast.success(`Accent: ${accents.find((x) => x.id === a)!.name}`))} />
          <div className="rounded-lg border bg-muted/30 p-3">
            <div className="mb-2 text-xs text-muted-foreground">Preview</div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm">
                <Play /> Start review
              </Button>
              <Button size="sm" variant="outline">
                <RotateCw /> Rerun
              </Button>
              <Badge>
                <Check /> Posted
              </Badge>
              <Switch defaultChecked aria-label="Example switch" />
              <a href="#" onClick={(e) => e.preventDefault()} className="text-sm font-medium text-primary underline-offset-4 hover:underline">
                Open the review
              </a>
              <Progress value={62} className="w-28" aria-label="Example progress" />
            </div>
          </div>
        </div>
      </Section>

      {enterprise && (
        <Section
          title="Organization default"
          icon={<Building2 />}
          description="For members who haven't picked their own theme or accent. Members can still change theirs."
          action={
            <Badge variant="outline" className="gap-1">
              <ShieldCheck /> Owners and admins
            </Badge>
          }
          footer={<SaveButton what="Org appearance default" />}
        >
          <FieldGroup>
            <Field>
              <FieldLabel>Default theme</FieldLabel>
              <ThemePicker value={orgTheme} onChange={setOrgTheme} className="w-full sm:w-auto [&>*]:flex-1" />
            </Field>
            <Field>
              <FieldLabel>Default accent</FieldLabel>
              <AccentPicker value={orgAccent} onChange={setOrgAccent} />
            </Field>
          </FieldGroup>
        </Section>
      )}

      <Section title="Density" icon={<Rows2 />} description="Row height in tables, the queue and findings.">
        <RadioGroup value={density} onValueChange={(v) => setDensity(v)} className="grid gap-3 sm:grid-cols-2">
          {[
            { v: "comfortable", label: "Comfortable", hint: "More room around rows", icon: Rows2 },
            { v: "compact", label: "Compact", hint: "More rows on screen", icon: Rows4 },
          ].map((o) => (
            <FieldLabel key={o.v} htmlFor={`density-${o.v}`}>
              <Field orientation="horizontal">
                <o.icon className="size-4 shrink-0 text-muted-foreground" />
                <FieldContent>
                  <FieldTitle>{o.label}</FieldTitle>
                  <FieldDescription>{o.hint}</FieldDescription>
                </FieldContent>
                <RadioGroupItem value={o.v} id={`density-${o.v}`} />
              </Field>
            </FieldLabel>
          ))}
        </RadioGroup>
      </Section>
    </div>
  );
}

// ───────────────────────── About ─────────────────────────

function About() {
  const { edition } = useNav();
  const { busy, run } = useBusy();
  return (
    <Section title="About corev" icon={<Info />}>
      <div className="flex flex-col gap-4">
        <div className="divide-y">
          <Kv k="Version">
            <span className="font-mono text-xs">{about.version}</span>
          </Kv>
          <Kv k="Edition">{about.edition[edition]}</Kv>
          <Kv k="Licence">{edition === "enterprise" ? "PolyForm Noncommercial · commercial licence from Phuzle Labs" : "FSL-1.1-ALv2 (source-available)"}</Kv>
          <Kv k="Source">
            <a href={`https://${about.repo}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
              <BrandIcon brand="github" tone="mono" className="size-3.5" /> {about.repo} <ExternalLink className="size-3.5" />
            </a>
          </Kv>
          <Kv k="Home page">corev.phuzle.com</Kv>
        </div>
        <Separator />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">{about.copyright}</p>
          <Button variant="outline" disabled={busy === "update"} onClick={() => run("update", "You're on the latest build", `${about.version} · no releases yet`)}>
            {busy === "update" ? <Spinner /> : <RefreshCw />} Check for updates
          </Button>
        </div>
      </div>
    </Section>
  );
}
