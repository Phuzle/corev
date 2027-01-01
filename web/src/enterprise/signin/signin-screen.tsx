import type { BlockedOrg, SignInOptions } from "@shared/signin";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Building2, KeyRound, LifeBuoy, LogIn, Mail, Network, Send, ShieldCheck, Sparkles, TriangleAlert, UserRound } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Code } from "@/components/kit";
import { Lockup } from "@/components/logo";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/client";
import { SetupSteps } from "./setup-steps";

// The Enterprise sign-in screen: the instance's providers, an email link or code, the
// "this org requires X" screen, the email-link landing, the first-run setup, and (source
// checkouts only) "Sign in as…" for seeded people.

export type SignInMode =
  | { kind: "pick"; error?: string; returnTo?: string; invite?: string }
  | { kind: "email-link"; token: string }
  | { kind: "setup"; token: string }
  | { kind: "blocked"; org: BlockedOrg; returnTo: string };

const optionsQuery = { queryKey: ["auth", "providers"], queryFn: () => api<SignInOptions>("/api/auth/providers") };

/** Leaves the page for the provider, or back into corev once signed in. */
const go = (url: string) => window.location.assign(url);

function ProviderButton({ id, name, brand, busy, onClick }: { id: string; name: string; brand?: string; busy: string | null; onClick: (id: string) => void }) {
  return (
    <Button variant="outline" size="lg" className="w-full justify-center" disabled={busy !== null} onClick={() => onClick(id)}>
      {busy === id ? <Spinner /> : <BrandIcon brand={(brand || undefined) as BrandId | undefined} fallback={KeyRound} />}
      Continue with {name}
    </Button>
  );
}

function Frame({ children, footer = true }: { children: ReactNode; footer?: boolean }) {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted/40 px-4 py-8">
      <Lockup size={28} />
      <Card className="w-full max-w-sm">
        {children}
        {footer && <CardFooter className="justify-center text-xs text-muted-foreground">No passwords. corev never stores one.</CardFooter>}
      </Card>
    </main>
  );
}

function ErrorLine({ error }: { error: string }) {
  if (!error) return null;
  return (
    <Alert variant="destructive" role="alert">
      <TriangleAlert />
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );
}

export function SignInScreen({ mode }: { mode: SignInMode }) {
  const opts = useQuery(optionsQuery);
  if (opts.error) {
    return (
      <Frame footer={false}>
        <CardContent>
          <ErrorLine error={`Couldn't load the sign-in options: ${opts.error.message}`} />
        </CardContent>
      </Frame>
    );
  }
  if (!opts.data) {
    return (
      <Frame footer={false}>
        <CardContent className="flex flex-col gap-2" aria-busy>
          <Skeleton className="mx-auto h-6 w-40" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </CardContent>
      </Frame>
    );
  }
  if (mode.kind === "email-link") return <EmailLinkLanding token={mode.token} />;
  if (mode.kind === "setup") return <SetupScreen token={mode.token} options={opts.data} />;
  if (mode.kind === "blocked") return <BlockedScreen org={mode.org} options={opts.data} returnTo={mode.returnTo} />;
  return <PickScreen options={opts.data} error={mode.error} returnTo={mode.returnTo} invite={mode.invite} />;
}

/** Starts a provider sign-in; resolves only on error (the page leaves on success). */
async function startProvider(provider: string, extra: { setup?: string; invite?: string; return_to?: string }) {
  const r = await api<{ url: string }>("/api/auth/start", { body: { provider, ...extra } });
  go(r.url);
}

function PickScreen({ options, error: initialError, returnTo, invite, setup }: { options: SignInOptions; error?: string; returnTo?: string; invite?: string; setup?: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState(initialError ?? "");
  const [sent, setSent] = useState<{ email: string; mode: "link" | "code" | "both"; expires_min: number } | null>(null);
  const extra = { ...(setup ? { setup } : {}), ...(invite ? { invite } : {}), ...(returnTo ? { return_to: returnTo } : {}) };

  const pick = async (id: string) => {
    setBusy(id);
    setError("");
    try {
      await startProvider(id, extra);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  if (sent) return <CodeScreen sent={sent} extra={extra} onBack={() => setSent(null)} />;

  const none = !options.buttons.length && !options.email;
  return (
    <Frame>
      <CardHeader className="text-center">
        <CardTitle className="text-lg">Sign in to corev</CardTitle>
        <CardDescription className="font-mono text-xs">{options.instance === "corev" ? window.location.host : options.instance}</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="gap-4">
          <ErrorLine error={error} />
          {invite && (
            <Alert>
              <Mail />
              <AlertDescription>Sign in to accept your invite.</AlertDescription>
            </Alert>
          )}
          {none && (
            <Alert>
              <KeyRound />
              <AlertTitle>No sign-in methods yet</AlertTitle>
              <AlertDescription>
                {options.setup_needed ? "Open the one-time setup link to set up sign-in. The server's log says which file has it." : "Ask the instance admin to turn on a sign-in provider."}
              </AlertDescription>
            </Alert>
          )}
          {options.buttons.length > 0 && (
            <div className="flex flex-col gap-2">
              {options.buttons.map((b) => (
                <ProviderButton key={b.id} id={b.id} name={b.name} brand={b.brand} busy={busy} onClick={pick} />
              ))}
            </div>
          )}
          {options.buttons.length > 0 && options.email && <FieldSeparator className="*:data-[slot=field-separator-content]:bg-card">or</FieldSeparator>}
          {options.email && <EmailForm busy={busy} setBusy={setBusy} setError={setError} extra={extra} onSent={setSent} />}
          {options.dev_users && options.dev_users.length > 0 && <DevUsers users={options.dev_users} returnTo={returnTo} />}
        </FieldGroup>
      </CardContent>
    </Frame>
  );
}

function EmailForm({
  busy,
  setBusy,
  setError,
  extra,
  onSent,
}: {
  busy: string | null;
  setBusy: (b: string | null) => void;
  setError: (e: string) => void;
  extra: Record<string, string>;
  onSent: (s: { email: string; mode: "link" | "code" | "both"; expires_min: number }) => void;
}) {
  const [email, setEmail] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy("email");
    setError("");
    try {
      const r = await api<{ mode: "link" | "code" | "both"; expires_min: number }>("/api/auth/email/start", { body: { email, ...extra } });
      onSent({ email, mode: r.mode, expires_min: r.expires_min });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor="signin-email">Work email</FieldLabel>
        <Input id="signin-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Button type="submit" size="lg" className="w-full" disabled={busy !== null || !email.includes("@")}>
        {busy === "email" ? <Spinner /> : <Mail />} Email me a sign-in {extra.setup ? "code" : "link"}
      </Button>
    </form>
  );
}

function CodeScreen({ sent, extra, onBack }: { sent: { email: string; mode: "link" | "code" | "both"; expires_min: number }; extra: Record<string, string>; onBack: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<"code" | "resend" | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const what = sent.mode === "link" ? "a sign-in link" : sent.mode === "code" ? "a 6-digit code" : "a sign-in link and code";

  const verify = async (value: string) => {
    setBusy("code");
    setError("");
    try {
      const r = await api<{ return_to: string }>("/api/auth/email/code", { body: { email: sent.email, code: value } });
      go(r.return_to);
    } catch (e) {
      setError((e as Error).message);
      setCode("");
      setBusy(null);
    }
  };
  const resend = async () => {
    setBusy("resend");
    setError("");
    try {
      await api("/api/auth/email/start", { body: { email: sent.email, ...extra } });
      setNote("Sent a new one. The old one no longer works.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Frame>
      <CardHeader className="justify-items-center text-center">
        <span className="mb-1 flex size-10 items-center justify-center rounded-full bg-muted">
          <Mail className="size-5" />
        </span>
        <CardTitle className="text-lg">Check your email</CardTitle>
        <CardDescription>
          If <span className="font-medium break-all text-foreground">{sent.email}</span> can sign in here, we sent it {what}. It works once and expires in {sent.expires_min} minutes.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="gap-4">
          {sent.mode !== "link" && (
            <Field className="items-center">
              <FieldLabel htmlFor="otp" className="self-center">
                {sent.mode === "code" ? "Enter the 6-digit code" : "Or enter the 6-digit code"}
              </FieldLabel>
              <InputOTP
                id="otp"
                maxLength={6}
                value={code}
                onChange={setCode}
                onComplete={verify}
                disabled={busy === "code"}
                containerClassName="justify-center"
                inputMode="numeric"
                pattern="^[0-9]+$"
                autoFocus
              >
                <InputOTPGroup>
                  <InputOTPSlot index={0} />
                  <InputOTPSlot index={1} />
                  <InputOTPSlot index={2} />
                </InputOTPGroup>
                <InputOTPSeparator />
                <InputOTPGroup>
                  <InputOTPSlot index={3} />
                  <InputOTPSlot index={4} />
                  <InputOTPSlot index={5} />
                </InputOTPGroup>
              </InputOTP>
              <FieldDescription className="text-center">{busy === "code" ? "Checking…" : sent.mode === "both" ? "Use the code if the email opened on another device." : ""}</FieldDescription>
            </Field>
          )}
          <ErrorLine error={error} />
          {note && !error && (
            <p className="text-center text-sm text-muted-foreground" role="status">
              {note}
            </p>
          )}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="outline" className="flex-1" disabled={busy !== null} onClick={resend}>
              {busy === "resend" ? <Spinner /> : <Send />} Resend
            </Button>
            <Button variant="ghost" className="flex-1" onClick={onBack}>
              <ArrowLeft /> Use another method
            </Button>
          </div>
        </FieldGroup>
      </CardContent>
    </Frame>
  );
}

/** The page an email link opens. Signing in takes a click, so mail scanners that open links can't use them up. */
function EmailLinkLanding({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const finish = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ return_to: string }>("/api/auth/email/link", { body: { token } });
      go(r.return_to);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Frame>
      <CardHeader className="justify-items-center text-center">
        <span className="mb-1 flex size-10 items-center justify-center rounded-full bg-muted">
          <LogIn className="size-5" />
        </span>
        <CardTitle className="text-lg">Finish signing in</CardTitle>
        <CardDescription>You opened a sign-in link. Continue to sign in on this device.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ErrorLine error={error} />
        <Button size="lg" className="w-full" disabled={busy} onClick={finish} autoFocus>
          {busy ? <Spinner /> : <ArrowRight />} Continue
        </Button>
        {error && (
          <Button variant="ghost" asChild>
            <a href="/">
              <ArrowLeft /> Back to sign-in
            </a>
          </Button>
        )}
      </CardContent>
    </Frame>
  );
}

function BlockedScreen({ org, options, returnTo }: { org: BlockedOrg; options: SignInOptions; returnTo: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const button = org.provider ? options.buttons.find((b) => b.id === org.provider!.id) : undefined;
  const pick = async (id: string) => {
    setBusy(id);
    setError("");
    try {
      await startProvider(id, { return_to: returnTo });
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };
  const brand = button?.brand as BrandId | undefined;
  return (
    <Frame>
      {org.reason === "ip" ? (
        <CardHeader className="justify-items-center text-center">
          <span className="mb-1 flex size-10 items-center justify-center rounded-full bg-muted">
            <Network className="size-5" />
          </span>
          <CardTitle className="text-lg">{org.name} isn't open from this network</CardTitle>
          <CardDescription>An admin limits this organization to certain IP addresses. Connect from an allowed network (for example the office or VPN) and reload.</CardDescription>
        </CardHeader>
      ) : (
        <CardHeader className="justify-items-center text-center">
          <span className="mb-1 flex size-10 items-center justify-center rounded-full bg-muted">
            <BrandIcon brand={brand} fallback={ShieldCheck} className="size-5" />
          </span>
          <CardTitle className="text-lg">
            {org.name} signs in with {org.provider?.name ?? "another provider"}
          </CardTitle>
          <CardDescription>An admin requires {org.provider?.name ?? "it"} for this organization, so other sign-in methods don't open it.</CardDescription>
        </CardHeader>
      )}
      <CardContent className="flex flex-col gap-3">
        <ErrorLine error={error} />
        {org.reason === "provider" &&
          (button ? (
            <ProviderButton id={button.id} name={button.name} brand={button.brand} busy={busy} onClick={pick} />
          ) : org.provider?.kind === "email" && options.email ? (
            <p className="text-center text-sm text-muted-foreground">Sign out, then sign in with an email link.</p>
          ) : (
            <p className="text-center text-sm text-muted-foreground">That provider isn't turned on. Ask the instance admin.</p>
          ))}
        <p className="text-center text-xs text-muted-foreground">After this, both sign-ins lead to the same account.</p>
        <Button variant="ghost" asChild>
          <a href="/">
            <Building2 /> Go to my other organizations
          </a>
        </Button>
      </CardContent>
    </Frame>
  );
}

function DevUsers({ users, returnTo }: { users: NonNullable<SignInOptions["dev_users"]>; returnTo?: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const as = async (id: string) => {
    setBusy(id);
    setError("");
    try {
      await api("/api/auth/dev/signin", { body: { user_id: id } });
      go(returnTo ?? "/");
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };
  return (
    <Collapsible className="rounded-lg border border-dashed">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground">
          <Sparkles /> Dev only: sign in as a seeded person
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="flex flex-col divide-y border-t">
          {users.map((u) => (
            <li key={u.id}>
              <button
                type="button"
                className="flex w-full min-w-0 items-center gap-2.5 px-3 py-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-50"
                disabled={busy !== null}
                onClick={() => as(u.id)}
              >
                {busy === u.id ? <Spinner className="shrink-0" /> : <UserRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-sm font-medium">{u.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{u.summary}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {error && <p className="border-t px-3 py-2 text-xs text-destructive">{error}</p>}
      </CollapsibleContent>
    </Collapsible>
  );
}

function SetupScreen({ token, options }: { token: string; options: SignInOptions }) {
  const check = useQuery({ queryKey: ["auth", "setup", token], queryFn: () => api<{ needed: boolean; valid: boolean }>(`/api/auth/setup?token=${encodeURIComponent(token)}`) });
  const ready = options.buttons.length > 0 || !!options.email;
  // From `corev-enterprise admin reset`: the instance has admins, but nobody who can sign in as one.
  const reset = !!check.data && check.data.valid && !check.data.needed;
  if (check.data && !check.data.valid) {
    return (
      <Frame>
        <CardHeader className="text-center">
          <CardTitle className="text-lg">This setup link doesn't work</CardTitle>
          <CardDescription>
            {check.data.needed ? "It expired or a newer one replaced it: restart corev and use the link it prints." : "It was used, replaced or has expired. Sign in instead, or make a new one on the server with corev-enterprise admin reset."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button className="w-full" asChild>
            <a href="/">
              <LogIn /> Go to sign-in
            </a>
          </Button>
        </CardContent>
      </Frame>
    );
  }
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted/40 px-4 py-8">
      <Lockup size={28} />
      <Card className="w-full max-w-lg">
        <CardHeader className="justify-items-center text-center">
          <Badge variant="outline" className="mb-1 gap-1">
            {reset ? <LifeBuoy /> : <Sparkles />} {reset ? "Admin reset" : "First run"}
          </Badge>
          <CardTitle className="text-lg">{reset ? "Get back into corev" : "Set up corev"}</CardTitle>
          <CardDescription>
            {reset
              ? "Sign in, or first fix the way you sign in. Whoever signs in through this one-time link becomes an instance admin; then it stops working. Existing admins stay."
              : "Add a way to sign in, then sign in with it. Whoever signs in through this one-time link becomes the instance admin; then it stops working."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {check.isLoading ? <Skeleton className="h-24 w-full" /> : <SetupSteps token={token} />}
          {ready && (
            <div className="flex flex-col gap-3 border-t pt-5">
              <h2 className="text-sm font-medium">2. Sign in</h2>
              <PickInline options={options} setup={token} />
            </div>
          )}
          {!reset && (
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden />
              Next you'll add more providers if you like and create the first organization.
            </p>
          )}
          <div className="rounded-lg border bg-muted/50 p-3 text-xs">
            <div className="mb-1 text-muted-foreground">Callback URLs start with</div>
            <Code className="block truncate bg-transparent p-0">{window.location.origin}/api/auth/</Code>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}

/** The provider buttons and email form, inside the setup card. */
function PickInline({ options, setup }: { options: SignInOptions; setup: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [sent, setSent] = useState<{ email: string; mode: "link" | "code" | "both"; expires_min: number } | null>(null);
  if (sent) return <CodeScreenInline sent={sent} onBack={() => setSent(null)} />;
  const pick = async (id: string) => {
    setBusy(id);
    setError("");
    try {
      await startProvider(id, { setup });
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };
  return (
    <FieldGroup className="gap-3">
      <ErrorLine error={error} />
      {options.buttons.map((b) => (
        <ProviderButton key={b.id} id={b.id} name={b.name} brand={b.brand} busy={busy} onClick={pick} />
      ))}
      {options.email && <EmailForm busy={busy} setBusy={setBusy} setError={setError} extra={{ setup }} onSent={setSent} />}
    </FieldGroup>
  );
}

function CodeScreenInline({ sent, onBack }: { sent: { email: string; mode: "link" | "code" | "both"; expires_min: number }; onBack: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const verify = async (value: string) => {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ return_to: string }>("/api/auth/email/code", { body: { email: sent.email, code: value } });
      go(r.return_to);
    } catch (e) {
      setError((e as Error).message);
      setCode("");
      setBusy(false);
    }
  };
  return (
    <FieldGroup className="gap-3">
      <p className="text-sm text-muted-foreground">
        We sent {sent.mode === "link" ? "a link" : "a code"} to <span className="font-medium break-all text-foreground">{sent.email}</span>.{" "}
        {sent.mode === "link" ? "Open it in this browser." : "Enter the code here."}
      </p>
      {sent.mode !== "link" && (
        <InputOTP maxLength={6} value={code} onChange={setCode} onComplete={verify} disabled={busy} containerClassName="justify-center" inputMode="numeric" pattern="^[0-9]+$" aria-label="6-digit code" autoFocus>
          <InputOTPGroup>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <InputOTPSlot key={i} index={i} />
            ))}
          </InputOTPGroup>
        </InputOTP>
      )}
      <ErrorLine error={error} />
      <Button variant="ghost" size="sm" onClick={onBack}>
        <ArrowLeft /> Use another method
      </Button>
    </FieldGroup>
  );
}
