import { ArrowLeft, Mail, Send, ShieldCheck, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldSeparator } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { currentLogo, Lockup } from "../brand/logos";
import { about, currentUser } from "../data";
import { Code } from "../kit";
import { useNav } from "../lib/nav";

type State = "pick" | "sent" | "sso" | "setup";

const providers: { id: BrandId; name: string }[] = [
  { id: "github", name: "GitHub" },
  { id: "gitlab", name: "GitLab" },
  { id: "slack", name: "Slack" },
  { id: "okta", name: "Okta" },
];

function ProviderButton({ p, busy, onClick }: { p: (typeof providers)[number]; busy: string | null; onClick: (name: string) => void }) {
  return (
    <Button variant="outline" size="lg" className="w-full justify-center" disabled={busy !== null} onClick={() => onClick(p.name)}>
      {busy === p.name ? <Spinner /> : <BrandIcon brand={p.id} />}
      Continue with {p.name}
    </Button>
  );
}

export default function Screen() {
  const { go } = useNav();
  const [state, setState] = useState<State>("pick");
  const [email, setEmail] = useState("maya@acme.dev");
  const [busy, setBusy] = useState<string | null>(null);
  const [code, setCode] = useState("");

  const signIn = (via: string) => {
    setBusy(via);
    setTimeout(() => {
      setBusy(null);
      toast.success(`Signed in with ${via}`, { description: `${currentUser.name} · Acme Inc.` });
      go("queue");
    }, 800);
  };

  const sendLink = () => {
    setBusy("email");
    setTimeout(() => {
      setBusy(null);
      setCode("");
      setState("sent");
    }, 800);
  };

  return (
    <div className="relative flex min-h-svh flex-col bg-muted/40 px-4 pt-4 pb-24">
      <div className="flex flex-col items-center gap-1.5 md:absolute md:top-4 md:right-4 md:items-end">
        <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Mockup state</span>
        <ToggleGroup type="single" size="sm" variant="outline" spacing={0} value={state} onValueChange={(v) => v && setState(v as State)} className="flex-wrap justify-center bg-background" aria-label="Mockup state">
          <ToggleGroupItem value="pick">Pick a method</ToggleGroupItem>
          <ToggleGroupItem value="sent">Link sent</ToggleGroupItem>
          <ToggleGroupItem value="sso">SSO required</ToggleGroupItem>
          <ToggleGroupItem value="setup">First-run setup</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <main className="flex flex-1 flex-col items-center justify-center gap-6 py-8">
        <Lockup id={currentLogo} size={28} />

        <Card className="w-full max-w-sm">
          {state === "pick" && (
            <>
              <CardHeader className="text-center">
                <CardTitle className="text-lg">Sign in to Acme Inc.</CardTitle>
                <CardDescription className="font-mono text-xs">corev.acme.dev</CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup className="gap-4">
                  <div className="flex flex-col gap-2">
                    {providers.map((p) => (
                      <ProviderButton key={p.id} p={p} busy={busy} onClick={signIn} />
                    ))}
                  </div>
                  <FieldSeparator className="*:data-[slot=field-separator-content]:bg-card">or</FieldSeparator>
                  <Field>
                    <FieldLabel htmlFor="email">Work email</FieldLabel>
                    <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === "Enter" && sendLink()} />
                  </Field>
                  <Button size="lg" className="w-full" disabled={busy !== null || !email.includes("@")} onClick={sendLink}>
                    {busy === "email" ? <Spinner /> : <Mail />} Email me a sign-in link
                  </Button>
                </FieldGroup>
              </CardContent>
            </>
          )}

          {state === "sent" && (
            <>
              <CardHeader className="justify-items-center text-center">
                <span className="mb-1 flex size-10 items-center justify-center rounded-full bg-muted">
                  <Mail className="size-5" />
                </span>
                <CardTitle className="text-lg">Check your email</CardTitle>
                <CardDescription>
                  We sent a sign-in link to <span className="font-medium text-foreground">{email || "maya@acme.dev"}</span>. It works once and expires in 15 minutes.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup className="gap-4">
                  <Field className="items-center">
                    <FieldLabel htmlFor="otp" className="self-center">
                      Or enter the 6-digit code
                    </FieldLabel>
                    <InputOTP
                      id="otp"
                      maxLength={6}
                      value={code}
                      onChange={setCode}
                      onComplete={() => signIn("an email code")}
                      containerClassName="justify-center"
                      inputMode="numeric"
                      pattern="^[0-9]+$"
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
                    <FieldDescription className="text-center">Use the code if the email opened on another device.</FieldDescription>
                  </Field>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Button
                      variant="outline"
                      className="flex-1"
                      disabled={busy === "resend"}
                      onClick={() => {
                        setBusy("resend");
                        setTimeout(() => {
                          setBusy(null);
                          toast.success("Sent a new link and code", { description: "The old ones no longer work." });
                        }, 700);
                      }}
                    >
                      {busy === "resend" ? <Spinner /> : <Send />} Resend
                    </Button>
                    <Button variant="ghost" className="flex-1" onClick={() => setState("pick")}>
                      <ArrowLeft /> Use another method
                    </Button>
                  </div>
                </FieldGroup>
              </CardContent>
            </>
          )}

          {state === "sso" && (
            <>
              <CardHeader className="justify-items-center text-center">
                <span className="mb-1 flex size-10 items-center justify-center rounded-full bg-muted">
                  <BrandIcon brand="okta" className="size-5" />
                </span>
                <CardTitle className="text-lg">Acme Inc. signs in with Okta</CardTitle>
                <CardDescription>An admin requires Okta for this organization, so other methods are turned off here.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <ProviderButton p={providers[3]} busy={busy} onClick={signIn} />
                <p className="text-center text-xs text-muted-foreground">
                  You signed in with GitHub last time. After this, Okta links to the same account.
                </p>
              </CardContent>
            </>
          )}

          {state === "setup" && (
            <>
              <CardHeader className="justify-items-center text-center">
                <Badge variant="outline" className="mb-1 gap-1">
                  <Sparkles /> First run
                </Badge>
                <CardTitle className="text-lg">Set up corev</CardTitle>
                <CardDescription>Whoever signs in through this one-time link becomes the instance admin. It stops working once used.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                <div className="rounded-lg border bg-muted/50 p-3 text-xs">
                  <div className="mb-1 text-muted-foreground">Printed in the server log at start-up</div>
                  <Code className="block truncate bg-transparent p-0">https://corev.acme.dev/setup/2c9f41d0e71a</Code>
                </div>
                <div className="flex flex-col gap-2">
                  <ProviderButton p={providers[0]} busy={busy} onClick={signIn} />
                  <Button variant="outline" size="lg" className="w-full" disabled={busy !== null} onClick={sendLink}>
                    {busy === "email" ? <Spinner /> : <Mail />} Continue with email
                  </Button>
                </div>
                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <ShieldCheck className="mt-px size-3.5 shrink-0" />
                  Next you'll name the instance, add sign-in providers and create the first organization.
                </p>
              </CardContent>
            </>
          )}

          <CardFooter className="justify-center text-xs text-muted-foreground">No passwords. corev never stores one.</CardFooter>
        </Card>

        <p className="text-xs text-muted-foreground">{about.copyright}</p>
      </main>
    </div>
  );
}
