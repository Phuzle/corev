import { ChevronDown, CircleHelp, Eye, EyeOff, Lock, RotateCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { currentLogo, LogoMark } from "../brand/logos";
import { about, workspaces } from "../data";
import { useNav } from "../lib/nav";

type State = "locked" | "wrong" | "restart";

export default function Screen() {
  const { go } = useNav();
  const [state, setState] = useState<State>("locked");
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const wrong = state === "wrong";

  const unlock = () => {
    setBusy(true);
    setTimeout(() => {
      setBusy(false);
      toast.success("Unlocked", { description: `${workspaces.length} workspaces ready · locks again after 8 h idle` });
      go("queue");
    }, 800);
  };

  return (
    <div className="relative flex min-h-svh flex-col bg-muted/40 px-4 pt-4 pb-24">
      <div className="flex flex-col items-center gap-1.5 md:absolute md:top-4 md:right-4 md:items-end">
        <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Mockup state</span>
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          spacing={0}
          value={state}
          onValueChange={(v) => {
            if (!v) return;
            setState(v as State);
            setValue(v === "wrong" ? "correct horse battery" : "");
          }}
          className="flex-wrap justify-center bg-background"
          aria-label="Mockup state"
        >
          <ToggleGroupItem value="locked">Locked</ToggleGroupItem>
          <ToggleGroupItem value="wrong">Wrong passphrase</ToggleGroupItem>
          <ToggleGroupItem value="restart">After restart</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <main className="flex flex-1 flex-col items-center justify-center gap-6 py-8">
        <Card className="w-full max-w-sm">
          <CardHeader className="justify-items-center text-center">
            <span className="relative mb-2 flex size-14 items-center justify-center rounded-2xl border bg-background">
              <LogoMark id={currentLogo} size={28} />
              <span className="absolute -right-1.5 -bottom-1.5 flex size-6 items-center justify-center rounded-full border bg-background">
                <Lock className="size-3.5" />
              </span>
            </span>
            <CardTitle className="text-lg">{state === "restart" ? "corev restarted" : "corev is locked"}</CardTitle>
            <CardDescription>
              {state === "restart" ? "Reviews and secrets unlock when you enter the passphrase. Scheduled triggers wait until then." : "Your vault stays encrypted until you enter the passphrase."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                unlock();
              }}
            >
              <FieldGroup className="gap-4">
                <Field data-invalid={wrong || undefined}>
                  <FieldLabel htmlFor="passphrase">Passphrase</FieldLabel>
                  <InputGroup>
                    <InputGroupInput
                      id="passphrase"
                      type={show ? "text" : "password"}
                      autoComplete="current-password"
                      autoFocus
                      value={value}
                      onChange={(e) => setValue(e.target.value)}
                      aria-invalid={wrong || undefined}
                      aria-describedby={wrong ? "passphrase-error" : undefined}
                    />
                    <InputGroupAddon align="inline-end">
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <InputGroupButton size="icon-xs" aria-label={show ? "Hide passphrase" : "Show passphrase"} onClick={() => setShow((s) => !s)}>
                            {show ? <EyeOff /> : <Eye />}
                          </InputGroupButton>
                        </TooltipTrigger>
                        <TooltipContent>{show ? "Hide passphrase" : "Show passphrase"}</TooltipContent>
                      </Tooltip>
                    </InputGroupAddon>
                  </InputGroup>
                  {wrong && (
                    <>
                      <FieldError id="passphrase-error">That passphrase didn't unlock the vault. 2 tries left, then a 5-minute wait.</FieldError>
                      <FieldDescription>Attempts are rate-limited and logged.</FieldDescription>
                    </>
                  )}
                </Field>
                <Button type="submit" size="lg" className="w-full" disabled={busy || !value}>
                  {busy ? <Spinner /> : state === "restart" ? <RotateCw /> : <Lock />} Unlock
                </Button>
              </FieldGroup>
            </form>
          </CardContent>
          <CardFooter className="flex-col gap-3">
            <p className="text-center text-xs text-muted-foreground">
              {state === "restart" ? "Restarted 2 min ago" : "Locked after 8 h idle"} · <span className="font-mono">127.0.0.1:4985</span> · {workspaces.length} workspaces
            </p>
            <Collapsible open={forgotOpen} onOpenChange={setForgotOpen} className="w-full">
              <CollapsibleTrigger asChild>
                <Button variant="link" size="sm" className="mx-auto flex h-auto text-muted-foreground">
                  <CircleHelp data-icon="inline-start" /> Forgot it? <ChevronDown className={forgotOpen ? "rotate-180 transition-transform" : "transition-transform"} />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-2">
                <div className="flex flex-col gap-2 rounded-lg border bg-background p-3 text-xs text-muted-foreground">
                  <p>
                    <span className="font-medium text-foreground">It can't be recovered.</span> The vault key is derived from your passphrase and is never stored.
                  </p>
                  <p>
                    A reset deletes saved secrets in every workspace (API keys, git tokens, Slack and SMTP credentials) and keeps reviews, findings, agents and settings. You then add the secrets again.
                  </p>
                  <p>Reset from a terminal on this machine, so nobody can do it from a browser.</p>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </CardFooter>
        </Card>

        <p className="text-xs text-muted-foreground">{about.copyright}</p>
      </main>
    </div>
  );
}
