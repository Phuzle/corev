import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Briefcase, Check, ExternalLink, Info, KeyRound, Lock, LockOpen, MonitorSmartphone, Moon, Palette, Play, RotateCw, Save, Settings2, Shield, Sun, SunMoon, Monitor, Terminal, Trash2, TriangleAlert } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { type Meta, metaQuery, useMeta } from "@/app/meta";
import { BrandIcon } from "@/components/brand-icon";
import { Code, Kv, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { accents, AccentPicker, setAccent, type ThemeChoice, useAccent, useThemeChoice } from "@/lib/appearance";
import { api, wsPath } from "@/lib/client";
import { cn } from "cn";
import { useSaveSettings, useSettings, useWs } from "../connectors/hooks";
import { CardsSkeleton, LoadError, Section } from "../connectors/parts";

type SectionId = "general" | "security" | "appearance" | "about";

function useWide() {
  const q = "(min-width: 1024px)";
  const [wide, setWide] = useState(() => typeof matchMedia !== "undefined" && matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

/** Errors toast with the server's message. */
const onError = (e: Error) => toast.error(e.message);

// ───────────────────────── General ─────────────────────────

function General({ ws, meta }: { ws: string; meta: Meta }) {
  const settings = useSettings(ws);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const save = useSaveSettings(ws, false);
  const [name, setName] = useState<string | null>(null);
  const [confirm, setConfirm] = useState("");
  const personal = meta.edition === "personal";

  const del = useMutation({
    mutationFn: () => api(wsPath(ws), { method: "DELETE" }),
    onSuccess: async () => {
      toast.success(`Deleted ${settings.data?.name ?? ws}`);
      await qc.invalidateQueries({ queryKey: ["meta"] });
      qc.removeQueries({ queryKey: ["w", ws] });
      void navigate({ to: "/" });
    },
    onError,
  });

  if (settings.isPending) return <CardsSkeleton count={2} />;
  if (settings.isError) return <LoadError what="this workspace's settings" error={settings.error} retry={() => void settings.refetch()} />;
  const w = settings.data;
  const draft = name ?? w.name;
  const canDelete = !personal || meta.workspaces.length > 1;

  const rename = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || draft.trim() === w.name) return;
    save.mutate(
      { name: draft.trim() },
      {
        onSuccess: (out) => {
          setName(null);
          void qc.invalidateQueries({ queryKey: ["meta"] });
          toast.success(`Renamed to ${out.name}`);
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={rename}>
        <Section
          title="Workspace"
          icon={<Briefcase />}
          description="Each workspace keeps its own keys, sign-ins, repos and review history, so one org's code and credentials never mix with another's."
          footer={
            <Button type="submit" disabled={save.isPending || !draft.trim() || draft.trim() === w.name}>
              {save.isPending ? <Spinner data-icon="inline-start" /> : <Save data-icon="inline-start" />} Save
            </Button>
          }
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="ws-name">Workspace name</FieldLabel>
              <Input id="ws-name" maxLength={40} value={draft} onChange={(e) => setName(e.target.value)} />
              <FieldDescription>
                ID <Code>{w.id}</Code>, used in URLs. It doesn't change.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </Section>
      </form>

      {personal && (
        <Section
          title="This computer's logins"
          icon={<Terminal />}
          description={
            <>
              Off: the workspace is sandboxed. Its git, gh and glab run with their own home folder and see only the tokens you saved here; API key variables don't reach it. On: it uses this computer's <Code>gh</Code>, <Code>glab</Code> and <Code>ant</Code> logins and its <Code>ANTHROPIC_API_KEY</Code> / <Code>OPENAI_API_KEY</Code>.
            </>
          }
        >
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="host-creds">Use this computer's logins in {w.name}</FieldLabel>
              <FieldDescription>{w.host_credentials ? "Uses your own logins on this computer." : "Sandboxed home folder · own tokens only."} The workspace's worker restarts to pick it up.</FieldDescription>
            </FieldContent>
            <Switch
              id="host-creds"
              checked={w.host_credentials}
              disabled={save.isPending}
              onCheckedChange={(on) =>
                save.mutate(
                  { host_credentials: on },
                  {
                    onSuccess: () => {
                      void qc.invalidateQueries({ queryKey: ["meta"] });
                      toast.success(on ? `${w.name} now uses this computer's logins` : `${w.name} is sandboxed again`);
                    },
                  },
                )
              }
            />
          </Field>
        </Section>
      )}

      <Section title="Delete this workspace" icon={<Trash2 />} description="Removes its saved keys, sign-ins, settings and review history from this machine. There is no undo." className="border-destructive/40">
        {canDelete ? (
          <AlertDialog onOpenChange={(o) => !o && setConfirm("")}>
            <AlertDialogTrigger asChild>
              <Button variant="destructive">
                <Trash2 data-icon="inline-start" /> Delete {w.name}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete {w.name}?</AlertDialogTitle>
                <AlertDialogDescription>Its keys, sign-ins, connectors, memory and every review are deleted from this machine. Comments already posted to pull requests stay there.</AlertDialogDescription>
              </AlertDialogHeader>
              <Field>
                <FieldLabel htmlFor="del-confirm">
                  Type <Code>{w.name}</Code> to confirm
                </FieldLabel>
                <Input id="del-confirm" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </Field>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction variant="destructive" disabled={confirm !== w.name || del.isPending} onClick={() => del.mutate()}>
                  <Trash2 data-icon="inline-start" /> Delete workspace
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ) : (
          <p className="text-sm text-muted-foreground">This is your only workspace. Create another one first: corev keeps at least one.</p>
        )}
      </Section>
    </div>
  );
}

// ───────────────────────── Security ─────────────────────────

function PassphraseDialog({ mode, trigger, onDone }: { mode: "set" | "change"; trigger: ReactNode; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const reset = () => (setCurrent(""), setNext(""), setAgain(""));
  const save = useMutation({
    mutationFn: () => api("/api/vault/passphrase", { body: { next, current: mode === "change" ? current : undefined } }),
    onSuccess: () => {
      setOpen(false);
      reset();
      toast.success(mode === "change" ? "Passphrase changed" : "Passphrase set", { description: mode === "change" ? "Other browsers were signed out." : "corev now starts locked. Keep the passphrase safe: it can't be recovered." });
      onDone();
    },
    onError,
  });
  const short = next.length > 0 && next.length < 10;
  const mismatch = again.length > 0 && again !== next;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>{mode === "change" ? "Change passphrase" : "Set a passphrase"}</DialogTitle>
            <DialogDescription>{mode === "change" ? "Saved keys are re-encrypted with the new passphrase. Other browsers have to unlock again." : "Saved keys and tokens are encrypted with it instead of the key file. corev then starts locked, and each browser unlocks it."}</DialogDescription>
          </DialogHeader>
          {/* Lets password managers attach the passphrase to corev. */}
          <input type="text" name="username" autoComplete="username" value="corev" readOnly hidden />
          <FieldGroup>
            {mode === "change" && (
              <Field>
                <FieldLabel htmlFor="pp-current">Current passphrase</FieldLabel>
                <Input id="pp-current" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
              </Field>
            )}
            <Field data-invalid={short || undefined}>
              <FieldLabel htmlFor="pp-new">{mode === "change" ? "New passphrase" : "Passphrase"}</FieldLabel>
              <Input id="pp-new" type="password" autoComplete="new-password" required minLength={10} aria-invalid={short} value={next} onChange={(e) => setNext(e.target.value)} />
              {short ? <FieldError>At least 10 characters.</FieldError> : <FieldDescription>At least 10 characters. There is no reset: if you forget it, the saved keys can't be recovered.</FieldDescription>}
            </Field>
            <Field data-invalid={mismatch || undefined}>
              <FieldLabel htmlFor="pp-again">Repeat it</FieldLabel>
              <Input id="pp-again" type="password" autoComplete="new-password" required aria-invalid={mismatch} value={again} onChange={(e) => setAgain(e.target.value)} />
              {mismatch && <FieldError>The two don't match.</FieldError>}
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={save.isPending || next.length < 10 || next !== again || (mode === "change" && !current)}>
              {save.isPending ? <Spinner data-icon="inline-start" /> : <Check data-icon="inline-start" />} {mode === "change" ? "Change" : "Set passphrase"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemovePassphrase({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const remove = useMutation({
    mutationFn: () => api("/api/vault/passphrase", { method: "DELETE", body: { current } }),
    onSuccess: () => {
      setOpen(false);
      setCurrent("");
      toast.success("Passphrase removed", { description: "Saved keys are encrypted with the key file again." });
      onDone();
    },
    onError,
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setCurrent("");
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <LockOpen data-icon="inline-start" /> Remove passphrase
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault();
            remove.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>Remove the passphrase?</DialogTitle>
            <DialogDescription>corev goes back to a key file next to its data and stops asking to unlock. Anyone who can read that folder can then read your saved keys.</DialogDescription>
          </DialogHeader>
          <input type="text" name="username" autoComplete="username" value="corev" readOnly hidden />
          <Field>
            <FieldLabel htmlFor="pp-remove">Current passphrase</FieldLabel>
            <Input id="pp-remove" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="destructive" disabled={!current || remove.isPending}>
              {remove.isPending ? <Spinner data-icon="inline-start" /> : <LockOpen data-icon="inline-start" />} Remove
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Security({ meta }: { meta: Meta }) {
  const qc = useQueryClient();
  const refresh = () => void qc.invalidateQueries({ queryKey: metaQuery.queryKey });
  const lock = useMutation({ mutationFn: () => api("/api/vault/lock", { body: {} }), onSuccess: () => void qc.invalidateQueries(), onError });
  const has = meta.vault.passphrase;

  if (meta.vault.mode === "env") {
    return (
      <Section title="Encryption" icon={<KeyRound />} description="Saved keys and tokens are encrypted with the master key from COREV_MASTER_KEY.">
        <p className="text-sm text-muted-foreground">Change it where the server is configured. A passphrase can't replace it.</p>
      </Section>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Section
        title="Passphrase"
        icon={<KeyRound />}
        description={has ? "corev starts locked, and each browser unlocks it with your passphrase. It locks again when nobody is signed in and nothing is running." : "Saved keys and tokens are encrypted with a key file next to corev's data. Set a passphrase to encrypt them with it instead. You need one before you open corev to other computers (--host)."}
        action={
          has ? (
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
        <div className="flex flex-col gap-4">
          {!has && meta.config_dir && (
            <p className="text-sm text-muted-foreground">
              Key file in <Code className="break-all">{meta.config_dir}</Code>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {has ? (
              <>
                <PassphraseDialog
                  mode="change"
                  onDone={refresh}
                  trigger={
                    <Button variant="outline">
                      <KeyRound data-icon="inline-start" /> Change passphrase
                    </Button>
                  }
                />
                <RemovePassphrase onDone={refresh} />
              </>
            ) : (
              <PassphraseDialog
                mode="set"
                onDone={refresh}
                trigger={
                  <Button>
                    <KeyRound data-icon="inline-start" /> Set a passphrase
                  </Button>
                }
              />
            )}
          </div>
        </div>
      </Section>

      <Section title="Sessions" icon={<MonitorSmartphone />}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">{has ? "Locking signs every browser out and stops running workers. Unlock with your passphrase." : "Set a passphrase to lock corev."}</p>
          <Button variant="outline" disabled={!has || lock.isPending} onClick={() => lock.mutate()}>
            {lock.isPending ? <Spinner data-icon="inline-start" /> : <Lock data-icon="inline-start" />} Lock now
          </Button>
        </div>
      </Section>
    </div>
  );
}

// ───────────────────────── Appearance ─────────────────────────

function Appearance() {
  const [theme, setTheme] = useThemeChoice();
  const accent = useAccent();
  const where = "Saved in this browser.";
  return (
    <div className="flex flex-col gap-4">
      <Section title="Theme" icon={<SunMoon />} description={where}>
        <RadioGroup value={theme} onValueChange={(v) => setTheme(v as ThemeChoice)} className="grid gap-3 sm:grid-cols-3" aria-label="Theme">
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

      <Section title="Accent" icon={<Palette />} description={<>Buttons, links, focus rings, progress and charts. {where} The corev logo stays Ember.</>}>
        <div className="flex flex-col gap-4">
          <AccentPicker
            value={accent}
            onChange={(a) => {
              setAccent(a);
              toast.success(`Accent: ${accents.find((x) => x.id === a)!.name}`);
            }}
          />
          <div className="rounded-lg border bg-muted/30 p-3" aria-hidden>
            <div className="mb-2 text-xs text-muted-foreground">Preview</div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" tabIndex={-1}>
                <Play /> Start review
              </Button>
              <Button size="sm" variant="outline" tabIndex={-1}>
                <RotateCw /> Rerun
              </Button>
              <Badge>
                <Check /> Posted
              </Badge>
              <Switch defaultChecked tabIndex={-1} />
              <span className="text-sm font-medium text-primary underline-offset-4">Open the review</span>
              <Progress value={62} className="w-28" />
            </div>
          </div>
        </div>
      </Section>
    </div>
  );
}

// ───────────────────────── About ─────────────────────────

function About({ meta }: { meta: Meta }) {
  return (
    <Section title="About corev" icon={<Info />}>
      <div className="flex flex-col gap-4">
        <div className="divide-y">
          <Kv k="Version">
            <span className="font-mono text-xs">{meta.version}</span>
          </Kv>
          <Kv k="Edition">{meta.edition === "personal" ? "Personal" : "Enterprise"}</Kv>
          <Kv k="Licence">{meta.edition === "enterprise" ? "PolyForm Noncommercial · commercial licence from Phuzle Labs" : "FSL-1.1-ALv2 (source-available)"}</Kv>
          <Kv k="Source">
            <a href="https://github.com/phuzle/corev" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
              <BrandIcon brand="github" tone="mono" className="size-3.5" /> github.com/phuzle/corev <ExternalLink className="size-3.5" />
            </a>
          </Kv>
          {meta.config_dir && (
            <Kv k="Data folder">
              <span className="font-mono text-xs" title={meta.config_dir}>
                {meta.config_dir}
              </span>
            </Kv>
          )}
        </div>
        <Separator />
        <p className="text-sm text-muted-foreground">{meta.copyright}</p>
      </div>
    </Section>
  );
}

// ───────────────────────── page ─────────────────────────

export default function SettingsPage() {
  const ws = useWs();
  const meta = useMeta();
  const wide = useWide();
  const [tab, setTab] = useState<SectionId>(() => {
    const h = location.hash.slice(1);
    return (["general", "security", "appearance", "about"] as const).includes(h as SectionId) ? (h as SectionId) : "general";
  });

  const sections: { id: SectionId; label: string; icon: typeof Info }[] = [
    { id: "general", label: "General", icon: Settings2 },
    { id: "security", label: "Security", icon: Shield },
    { id: "appearance", label: "Appearance", icon: Palette },
    { id: "about", label: "About", icon: Info },
  ];

  if (!meta) return <CardsSkeleton />;

  return (
    <>
      <PageHeader title="Settings" description="This workspace and this install of corev: security, appearance and version. Models, git hosts, policies and limits have their own pages." />
      {meta.vault.mode !== "env" && !meta.vault.passphrase && tab !== "security" && (
        <Alert className="mb-4">
          <TriangleAlert />
          <AlertTitle>No passphrase yet</AlertTitle>
          <AlertDescription>
            <p>Saved keys are protected by a key file only.</p>
            <Button variant="link" size="xs" className="h-auto px-0" onClick={() => setTab("security")}>
              <KeyRound data-icon="inline-start" /> Set one in Security
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as SectionId);
          history.replaceState(history.state, "", `#${v}`);
        }}
        orientation={wide ? "vertical" : "horizontal"}
        className="gap-4 lg:gap-8"
      >
        <TabsList variant={wide ? "line" : "default"} className={cn(wide ? "sticky top-20 w-48 shrink-0 items-stretch self-start" : "no-scrollbar w-full justify-start overflow-x-auto overflow-y-hidden")}>
          {sections.map((s) => (
            <TabsTrigger key={s.id} value={s.id} className={cn(wide ? "px-2.5 py-1.5" : "flex-none")}>
              <s.icon /> {s.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="min-w-0 flex-1">
          <TabsContent value="general">
            <General key={ws} ws={ws} meta={meta} />
          </TabsContent>
          <TabsContent value="security">
            <Security meta={meta} />
          </TabsContent>
          <TabsContent value="appearance">
            <Appearance />
          </TabsContent>
          <TabsContent value="about">
            <About meta={meta} />
          </TabsContent>
        </div>
      </Tabs>
    </>
  );
}
