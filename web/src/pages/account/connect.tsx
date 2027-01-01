// Connecting a person's own GitHub account: what corev uses when they review, reply or resolve.
import type { ConnectResponse, GitAccountsResponse } from "@shared/accounts";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, qk, useWsQuery, wsPath } from "@/lib/client";

const KEY = ["me", "git-accounts"];
export const useGitAccounts = (ws: string, opts: { refetchInterval?: number | false; enabled?: boolean } = {}) => useWsQuery<GitAccountsResponse>(ws, "/me/git-accounts", { key: KEY, refetchOnWindowFocus: "always", ...opts });

/** After connecting or disconnecting: this page's data, and what each open pull request offers. */
export function useAccountChanged(ws: string) {
  const qc = useQueryClient();
  return () => Promise.all([KEY, ["prs", "panel"]].map((k) => qc.invalidateQueries({ queryKey: qk(ws, ...k) })));
}

type Step = { at: "idle" } | { at: "opening" } | { at: "waiting"; url: string } | { at: "failed"; why: string };

/**
 * Shown the first time a person acts. GitHub asks for their consent in a tab of its own; this one
 * keeps looking until the account is there.
 */
export function ConnectDialog({ ws, onClose, onConnected }: { ws: string; onClose: () => void; onConnected: (login: string) => void }) {
  const [step, setStep] = useState<Step>({ at: "idle" });
  const waiting = step.at === "waiting";
  const q = useGitAccounts(ws, { refetchInterval: waiting ? 2_000 : false });
  const changed = useAccountChanged(ws);
  const account = q.data?.accounts.find((a) => a.host === "github");
  const done = useRef(false);
  useEffect(() => {
    if (!waiting || done.current || account?.state !== "connected") return;
    done.current = true;
    void changed().then(() => onConnected(account.login ?? ""));
  }, [waiting, account, changed, onConnected]);

  const start = async () => {
    // Opened in the click itself, or the browser blocks it. The page there must not reach back here.
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    setStep({ at: "opening" });
    try {
      const { url } = await api<ConnectResponse>(wsPath(ws, "/me/git-accounts/github/connect"), { body: {} });
      if (tab) tab.location.replace(url);
      else toast.info("Your browser blocked the new tab", { description: "Use the link in the dialog." });
      setStep({ at: "waiting", url });
    } catch (e) {
      tab?.close();
      setStep({ at: "failed", why: (e as Error).message });
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Connect your GitHub account</DialogTitle>
          <DialogDescription>So your reviews and replies come from you, not from corev.</DialogDescription>
        </DialogHeader>
        <ul className="space-y-3 text-sm">
          {["corev uses it only when you click. Its agents never do.", "It works only in repositories where corev is installed and you have access.", "Nobody else can use it, admins included. Disconnect any time."].map((t) => (
            <li key={t} className="flex items-start gap-2.5">
              <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> {t}
            </li>
          ))}
        </ul>
        <div aria-live="polite">
          {waiting && (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin" />
              <span>
                Waiting for you on GitHub.{" "}
                <a href={step.url} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">
                  Open it again
                </a>
              </span>
            </p>
          )}
          {step.at === "failed" && (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertTitle>Couldn't start</AlertTitle>
              <AlertDescription className="break-words">{step.why}</AlertDescription>
            </Alert>
          )}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">{waiting ? "Cancel" : "Not now"}</Button>
          </DialogClose>
          {!waiting && (
            <Button disabled={step.at === "opening"} onClick={() => void start()}>
              {step.at === "opening" ? <LoaderCircle className="animate-spin" /> : <BrandIcon brand="github" tone="mono" />} Continue on GitHub <ExternalLink data-icon="inline-end" />
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
