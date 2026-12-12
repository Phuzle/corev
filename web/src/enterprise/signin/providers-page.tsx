import { OIDC_PRESETS, type ProviderView, type SignInSettingsView } from "@shared/signin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { Check, CheckCircle2, CircleOff, Clock, Globe, KeyRound, Mail, Plus, RefreshCw, Settings2, Terminal, Trash2, TriangleAlert, UserPlus, Users } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { ADMIN, call } from "./api";
import { type Draft, newOidcId, ProviderDialogBody, ProviderTile, providerTitle } from "./provider-dialog";

// Settings → Instance → Sign-in providers (instance admins): which providers people can sign
// in with, the instance's public URL, session lifetime and idle timeout, and who may sign up.

const KEY = ["instance", "signin"];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function AddProviderMenu({ existing, onPick, label = "Add provider" }: { existing: string[]; onPick: (d: Draft) => void; label?: string }) {
  const fixed = [
    { id: "github", name: "GitHub", brand: "github" },
    { id: "gitlab", name: "GitLab", brand: "gitlab" },
    { id: "slack", name: "Slack", brand: "slack" },
  ] as const;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          <Plus /> {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs text-muted-foreground">OAuth</DropdownMenuLabel>
        {fixed.map((p) => (
          <DropdownMenuItem key={p.id} disabled={existing.includes(p.id)} onSelect={() => onPick({ id: p.id, kind: p.id })}>
            <BrandIcon brand={p.brand as BrandId} /> {p.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs text-muted-foreground">OpenID Connect with PKCE</DropdownMenuLabel>
        {OIDC_PRESETS.map((p) => (
          <DropdownMenuItem key={p.id} onSelect={() => onPick({ id: newOidcId(p.id, existing), kind: "oidc", preset: p.id })}>
            <BrandIcon brand={(p.brand || undefined) as BrandId | undefined} fallback={KeyRound} /> {p.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={existing.includes("email")} onSelect={() => onPick({ id: "email", kind: "email" })}>
          <Mail /> Email link or code
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default function Page() {
  const ws = useParams({ from: "/w/$ws" }).ws;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => call<SignInSettingsView>(ADMIN, "/signin") });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<ProviderView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const set = (v: SignInSettingsView) => {
    qc.setQueryData(KEY, v);
    void qc.invalidateQueries({ queryKey: ["auth", "providers"] });
  };

  const toggle = async (p: ProviderView, on: boolean) => {
    setBusy(p.id);
    try {
      set(await call<SignInSettingsView>(ADMIN, `/signin/providers/${p.id}`, { method: "PUT", body: { kind: p.kind, enabled: on } }));
      if (on) toast.success(`${providerTitle(p)} sign-in turned on`);
      else toast.info(`${providerTitle(p)} sign-in turned off`, { description: p.users ? `${plural(p.users, "person")} used it. They'll need another method next time.` : undefined });
    } catch (e) {
      toast.error(`Couldn't turn ${providerTitle(p)} ${on ? "on" : "off"}`, { description: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const remove = async (p: ProviderView) => {
    setBusy(p.id);
    try {
      set(await call<SignInSettingsView>(ADMIN, `/signin/providers/${p.id}`, { method: "DELETE" }));
      toast.success(`${providerTitle(p)} removed`, { description: "Its client secret is erased." });
      setRemoving(null);
    } catch (e) {
      toast.error(`Couldn't remove ${providerTitle(p)}`, { description: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  const open = (d: Draft) => setDraft(d);

  const v = q.data;
  return (
    <>
      <PageHeader
        title="Sign-in providers"
        description={`How people sign in to ${v ? new URL(v.public_url || v.origin).host : "corev"}. Each organization can require one of them.`}
        actions={v && <AddProviderMenu existing={v.providers.map((p) => p.id)} onPick={open} />}
      />

      {q.error ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>Couldn't load the sign-in settings</AlertTitle>
          <AlertDescription>
            {q.error.message}{" "}
            <Button variant="link" size="xs" className="h-auto px-0" onClick={() => q.refetch()}>
              <RefreshCw data-icon="inline-start" /> Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : !v ? (
        <div className="grid gap-4 md:grid-cols-2" aria-busy>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Alert>
              <KeyRound />
              <AlertTitle>No passwords</AlertTitle>
              <AlertDescription>corev never stores a password. People sign in through a provider below or with a one-time email link or code, and only with a verified email.</AlertDescription>
            </Alert>
            <Alert>
              <Terminal />
              <AlertTitle>First run</AlertTitle>
              <AlertDescription>While no instance admin exists, corev prints a one-time setup link at start-up. Whoever signs in through it becomes instance admin.</AlertDescription>
            </Alert>
          </div>

          {v.providers.length === 0 ? (
            <Card className="items-center py-10 text-center">
              <CardHeader className="w-full justify-items-center">
                <KeyRound className="size-6 text-muted-foreground" aria-hidden />
                <CardTitle>No sign-in providers</CardTitle>
                <CardDescription>Add GitHub, GitLab, Slack, your identity provider or email codes.</CardDescription>
              </CardHeader>
              <CardContent>
                <AddProviderMenu existing={[]} onPick={open} />
              </CardContent>
            </Card>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {v.providers.map((p) => (
                <Card key={p.id} className="min-w-0">
                  <CardHeader>
                    <div className="flex min-w-0 items-center gap-3">
                      <ProviderTile p={p} />
                      <div className="min-w-0">
                        <CardTitle className="truncate">{providerTitle(p)}</CardTitle>
                        <CardDescription className="truncate">{describe(p)}</CardDescription>
                      </div>
                    </div>
                    <CardAction>
                      <Switch checked={p.enabled} disabled={busy === p.id} onCheckedChange={(on) => toggle(p, on)} aria-label={`Turn ${providerTitle(p)} on or off`} />
                    </CardAction>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={p.enabled ? "secondary" : "outline"} className={p.enabled ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "text-muted-foreground"}>
                        {p.enabled ? <CheckCircle2 /> : <CircleOff />}
                        {p.enabled ? "On" : "Off"}
                      </Badge>
                      {p.kind !== "email" && !p.has_secret && (
                        <Badge variant="outline" className="text-amber-700 dark:text-amber-400">
                          <TriangleAlert /> No client secret
                        </Badge>
                      )}
                      {p.kind === "email" && !v.email_ready && (
                        <Badge variant="outline" className="text-amber-700 dark:text-amber-400">
                          <TriangleAlert /> Email not set up
                        </Badge>
                      )}
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Users className="size-3.5" aria-hidden />
                        {p.users} {p.users === 1 ? "person signs" : "people sign"} in with it
                      </span>
                    </div>
                  </CardContent>
                  <CardFooter className="mt-auto justify-end gap-2">
                    <Button variant="ghost" size="sm" aria-label={`Remove ${providerTitle(p)}`} onClick={() => setRemoving(p)}>
                      <Trash2 />
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => open({ id: p.id, kind: p.kind, preset: p.kind === "oidc" ? p.preset : undefined })}>
                      <Settings2 /> Configure
                    </Button>
                  </CardFooter>
                </Card>
              ))}
            </div>
          )}

          {!v.email_ready && (
            <Alert>
              <Mail />
              <AlertTitle>The instance has no email yet</AlertTitle>
              <AlertDescription>
                <p>
                  Email sign-in, invites and new-device notices need it.{" "}
                  <Link to={"/w/$ws/instance/email" as string} params={{ ws }} className="underline underline-offset-4">
                    Set up email
                  </Link>
                </p>
              </AlertDescription>
            </Alert>
          )}

          <SessionCard view={v} onSaved={set} />
        </div>
      )}

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-lg">
          {draft && v && (
            <ProviderDialogBody
              target={ADMIN}
              view={v}
              draft={draft}
              onDone={(nv) => {
                set(nv);
                setDraft(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing ? providerTitle(removing) : ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              {removing?.users ? `${plural(removing.users, "person")} signed in with it; they'll need another method. ` : ""}Its settings and client secret are erased. Organizations that require it can't be opened until they pick another.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy !== null}
              onClick={(e) => {
                e.preventDefault();
                if (removing) void remove(removing);
              }}
            >
              {busy ? <Spinner /> : <Trash2 />} Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function describe(p: ProviderView): string {
  const x = p as ProviderView & Record<string, any>;
  if (p.kind === "github") return x.base_url ? `GitHub Enterprise · ${new URL(x.base_url).host}` : x.allowed_orgs?.length ? `github.com · ${x.allowed_orgs.join(", ")}` : "github.com";
  if (p.kind === "gitlab") return new URL(x.base_url).host;
  if (p.kind === "slack") return x.team_id ? `Sign in with Slack · ${x.team_id}` : "Sign in with Slack";
  if (p.kind === "oidc") {
    try {
      return `OIDC + PKCE · ${new URL(x.issuer).host}`;
    } catch {
      return "OIDC + PKCE";
    }
  }
  return x.mode === "code" ? `6-digit code · ${x.expires_min} min` : x.mode === "link" ? `Link · ${x.expires_min} min` : `Link or 6-digit code · ${x.expires_min} min`;
}

function SessionCard({ view, onSaved }: { view: SignInSettingsView; onSaved: (v: SignInSettingsView) => void }) {
  const [f, setF] = useState({ public_url: view.public_url, session_days: String(view.session_days), idle_hours: String(view.idle_hours), signup: view.signup });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const dirty = f.public_url !== view.public_url || Number(f.session_days) !== view.session_days || Number(f.idle_hours) !== view.idle_hours || f.signup !== view.signup;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      onSaved(await call<SignInSettingsView>(ADMIN, "/signin", { method: "PUT", body: { public_url: f.public_url.trim(), session_days: Number(f.session_days), idle_hours: Number(f.idle_hours), signup: f.signup } }));
      toast.success("Sign-in settings saved");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card className="min-w-0">
      <form onSubmit={save} className="contents">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Clock className="size-4 text-muted-foreground" aria-hidden /> Sessions and sign-up
          </CardTitle>
          <CardDescription>Apply to every organization on this instance.</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="ss-url">
                <Globe className="size-4 text-muted-foreground" aria-hidden /> Public URL
              </FieldLabel>
              <Input id="ss-url" spellCheck={false} placeholder={view.origin} className="font-mono text-xs" value={f.public_url} onChange={(e) => setF({ ...f, public_url: e.target.value })} />
              <FieldDescription>Where people open corev, e.g. https://corev.acme.dev. Callback URLs and links in emails use it. Empty uses the address this page is on.</FieldDescription>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="ss-days">Session lifetime (days)</FieldLabel>
                <Input id="ss-days" type="number" min={1} max={90} required className="tabular-nums sm:w-32" value={f.session_days} onChange={(e) => setF({ ...f, session_days: e.target.value })} />
                <FieldDescription>People sign in again after this, however active.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="ss-idle">Idle timeout (hours)</FieldLabel>
                <Input id="ss-idle" type="number" min={1} max={720} required className="tabular-nums sm:w-32" value={f.idle_hours} onChange={(e) => setF({ ...f, idle_hours: e.target.value })} />
                <FieldDescription>A session nobody used for this long ends.</FieldDescription>
              </Field>
            </div>
            <Field>
              <FieldLabel>
                <UserPlus className="size-4 text-muted-foreground" aria-hidden /> New people
              </FieldLabel>
              <RadioGroup value={f.signup} onValueChange={(s) => setF({ ...f, signup: s as typeof f.signup })} className="grid gap-2 sm:grid-cols-2">
                {[
                  { v: "restricted", t: "Invited or allowed domains", d: "An invite, an org's auto-join domain, or the setup link." },
                  { v: "open", t: "Anyone who signs in", d: "They get an account with no organizations until someone adds them." },
                ].map((o) => (
                  <FieldLabel key={o.v} htmlFor={`su-${o.v}`}>
                    <Field orientation="horizontal">
                      <FieldContent>
                        <FieldTitle>{o.t}</FieldTitle>
                        <FieldDescription>{o.d}</FieldDescription>
                      </FieldContent>
                      <RadioGroupItem value={o.v} id={`su-${o.v}`} />
                    </Field>
                  </FieldLabel>
                ))}
              </RadioGroup>
            </Field>
            {error && <FieldError>{error}</FieldError>}
          </FieldGroup>
        </CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" disabled={saving || !dirty}>
            {saving ? <Spinner /> : <Check />} Save
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

