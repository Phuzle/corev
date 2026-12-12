import type { InstanceEmailView, SignInSettingsView } from "@shared/signin";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CircleOff, Plus, Settings2 } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { call, setupTarget } from "./api";
import { InstanceEmailForm } from "./email-form";
import { AddProviderMenu } from "./providers-page";
import { type Draft, ProviderDialogBody, ProviderMark, providerTitle } from "./provider-dialog";

// First-run step 1: add a sign-in method with the setup link's token, before anyone can sign in.

export function SetupSteps({ token }: { token: string }) {
  const target = setupTarget(token);
  const qc = useQueryClient();
  const view = useQuery({ queryKey: ["auth", "setup", token, "signin"], queryFn: () => call<SignInSettingsView>(target, "/signin") });
  const email = useQuery({ queryKey: ["auth", "setup", token, "email"], queryFn: () => call<InstanceEmailView>(target, "/email") });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [mailOpen, setMailOpen] = useState(false);

  const refresh = (v?: SignInSettingsView) => {
    if (v) qc.setQueryData(["auth", "setup", token, "signin"], v);
    void qc.invalidateQueries({ queryKey: ["auth", "providers"] });
  };
  const add = (d: Draft) => {
    // Email sign-in needs the instance's SMTP first.
    if (d.kind === "email" && !view.data?.email_ready) setMailOpen(true);
    else setDraft(d);
  };

  if (view.error) return <p className="text-sm text-destructive">Couldn't load the sign-in setup: {view.error.message}</p>;
  if (!view.data) return <Skeleton className="h-24 w-full" />;
  const providers = view.data.providers;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">1. Add a way to sign in</h2>
        <AddProviderMenu existing={providers.map((p) => p.id)} onPick={add} label="Add" />
      </div>
      {providers.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">GitHub, GitLab, Slack, your identity provider (OIDC), or email codes.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {providers.map((p) => (
            <li key={p.id} className="flex min-w-0 items-center gap-3 px-3 py-2">
              <ProviderMark p={p} className="size-5" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{providerTitle(p)}</span>
              <Badge variant="outline" className={p.enabled ? "" : "text-muted-foreground"}>
                {p.enabled ? <Check /> : <CircleOff />} {p.enabled ? "On" : "Off"}
              </Badge>
              <Button variant="ghost" size="icon-sm" aria-label={`Configure ${providerTitle(p)}`} onClick={() => (p.kind === "email" ? add({ id: "email", kind: "email" }) : setDraft({ id: p.id, kind: p.kind, preset: (p as { preset?: Draft["preset"] }).preset }))}>
                <Settings2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!providers.some((p) => p.kind === "email") && (
        <Button variant="link" size="sm" className="self-start px-0" onClick={() => add({ id: "email", kind: "email" })}>
          <Plus /> No identity provider? Sign in with an email code
        </Button>
      )}

      <Dialog open={!!draft} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-lg">
          {draft && (
            <ProviderDialogBody
              target={target}
              view={view.data}
              draft={draft}
              onDone={(v) => {
                refresh(v);
                setDraft(null);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={mailOpen} onOpenChange={setMailOpen}>
        <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>The instance's email</DialogTitle>
            <DialogDescription>Sign-in codes, invites and new-device notices are sent with it. Save, then turn on email sign-in.</DialogDescription>
          </DialogHeader>
          {email.data ? (
            <InstanceEmailForm
              compact
              target={target}
              settings={email.data}
              onSaved={(s) => {
                qc.setQueryData(["auth", "setup", token, "email"], s);
                void view.refetch().then((r) => {
                  if (s.configured && r.data?.email_ready) {
                    setMailOpen(false);
                    setDraft({ id: "email", kind: "email" });
                  }
                });
              }}
            />
          ) : (
            <Skeleton className="h-64 w-full" />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
