import type { UpdateInfo, UpdateInstall } from "@shared/connections";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleArrowUp, ScrollText, ShieldAlert, Terminal, X } from "lucide-react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/client";
import { cn } from "cn";
import { CopyButton } from "@/pages/connectors/git-hosts-parts";
import { useMeta } from "./meta";

// A newer corev is out (src/update.ts). It only tells: whoever runs corev updates it when they like.

export const updateKey = ["instance", "update"];
export const useUpdate = (enabled = true) => useQuery({ queryKey: updateKey, queryFn: ({ signal }) => api<UpdateInfo>("/api/instance/update", { signal }), enabled, staleTime: 60_000, refetchInterval: 60 * 60_000, retry: false });

/** What to run to get `install`'s version, ready to copy. */
export function UpdateCommand({ install }: { install: UpdateInstall }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex min-w-0 items-center gap-2 rounded-md border bg-muted/50 py-0.5 pr-0.5 pl-2.5">
        {install.kind === "docker" || install.kind === "kubernetes" || install.kind === "homebrew" ? <BrandIcon brand={install.kind} className="size-3.5 shrink-0" /> : <Terminal className="size-3.5 shrink-0 text-muted-foreground" />}
        <code className="min-w-0 flex-1 py-1 font-mono text-xs break-words text-foreground">{install.command}</code>
        <CopyButton text={install.command} label={install.kind === "kubernetes" ? "Copy the image name" : "Copy the command"} />
      </div>
      <p className="text-xs text-muted-foreground">{install.hint}</p>
    </div>
  );
}

export function UpdateNotice() {
  const meta = useMeta();
  const qc = useQueryClient();
  const u = useUpdate(!!meta && (meta.edition === "personal" || !!meta.me?.instance_admin)).data?.available;
  const dismiss = useMutation({
    mutationFn: (version: string) => api<UpdateInfo>("/api/instance/update/dismiss", { method: "POST", body: { version } }),
    onSuccess: (r) => qc.setQueryData(updateKey, r),
    onError: (e) => toast.error("Couldn't dismiss the notice", { description: e.message }),
  });
  if (!u || u.dismissed) return null;
  return (
    <div className="mx-auto w-full max-w-7xl px-4 pt-4 md:px-6">
      {/* A notice, not an alarm: screen readers get to it when they're done. */}
      <Alert role="status" className={cn("*:[svg]:translate-y-1.5", u.security && "border-amber-500/50 bg-amber-500/5 *:[svg]:text-amber-600 dark:*:[svg]:text-amber-400")}>
        {u.security ? <ShieldAlert /> : <CircleArrowUp />}
        <AlertTitle className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 flex-1 basis-40">
            corev {u.version} is {u.security ? "a security update: install it soon" : "available"}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {u.url && (
              <Button asChild size="sm" variant="outline">
                <a href={u.url} target="_blank" rel="noreferrer" className="no-underline!">
                  <ScrollText data-icon="inline-start" /> Release notes
                </a>
              </Button>
            )}
            <Button size="icon-sm" variant="ghost" aria-label={`Dismiss until a version after ${u.version}`} disabled={dismiss.isPending} onClick={() => dismiss.mutate(u.version)}>
              <X />
            </Button>
          </span>
        </AlertTitle>
        <AlertDescription className="min-w-0">
          <UpdateCommand install={u.install} />
        </AlertDescription>
      </Alert>
    </div>
  );
}
