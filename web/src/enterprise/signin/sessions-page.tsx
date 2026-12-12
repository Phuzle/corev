import type { SessionView } from "@shared/signin";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, KeyRound, LogOut, Monitor, RefreshCw, Smartphone, TriangleAlert, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ago, api } from "@/lib/client";
import { METHOD_NAMES } from "./api";

// My sessions: every browser signed in as me, with where and how it signed in. Ending one
// signs that browser out at its next request.

const KEY = ["auth", "sessions"];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const when = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const mobile = (d: string) => /iphone|ipad|android|mobile/i.test(d);

export default function Page() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api<SessionView[]>("/api/auth/sessions") });
  const [confirm, setConfirm] = useState(false);
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/auth/sessions/${id}`, { method: "DELETE" }),
    onSuccess: (_r, id) => {
      qc.setQueryData<SessionView[]>(KEY, (l) => l?.filter((s) => s.id !== id));
      toast.success("Session ended");
    },
    onError: (e) => toast.error("Couldn't end the session", { description: e.message }),
  });
  const others = useMutation({
    mutationFn: () => api<{ revoked: number }>("/api/auth/sessions/revoke-others", { body: {} }),
    onSuccess: (r) => {
      qc.setQueryData<SessionView[]>(KEY, (l) => l?.filter((s) => s.current));
      toast.success(r.revoked ? `Signed out ${plural(r.revoked, "other session")}` : "No other sessions");
      setConfirm(false);
    },
    onError: (e) => toast.error("Couldn't sign out the other sessions", { description: e.message }),
  });
  const rest = q.data?.filter((s) => !s.current).length ?? 0;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="My sessions"
        description="Browsers signed in as you. End any you don't recognise, then check the sign-in methods on your accounts."
        actions={
          <>
            <Button variant="ghost" size="icon-sm" aria-label="Refresh" onClick={() => q.refetch()} disabled={q.isFetching}>
              <RefreshCw className={q.isFetching ? "animate-spin" : undefined} />
            </Button>
            <Button variant="outline" size="sm" disabled={rest === 0} onClick={() => setConfirm(true)}>
              <LogOut /> Sign out other sessions
            </Button>
          </>
        }
      />

      {q.error && (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>Couldn't load your sessions</AlertTitle>
          <AlertDescription>{q.error.message}</AlertDescription>
        </Alert>
      )}
      {q.isLoading && (
        <Card className="gap-0 divide-y overflow-hidden p-0" aria-busy>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="size-9 rounded-lg" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-64" />
              </div>
            </div>
          ))}
        </Card>
      )}
      {q.data && (
        <Card className="gap-0 divide-y overflow-hidden p-0">
          {q.data.map((s) => {
            const Icon = mobile(s.device) ? Smartphone : Monitor;
            return (
              <div key={s.id} className="flex items-center gap-3 px-4 py-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                  <Icon className="size-4 text-muted-foreground" aria-hidden />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium">{s.device}</span>
                    {s.current && <Badge variant="secondary">This browser</Badge>}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <KeyRound className="size-3" aria-hidden /> {METHOD_NAMES[s.method] ?? s.method ?? "unknown"}
                    </span>
                    {s.ip && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Globe className="size-3" aria-hidden /> {s.ip}
                      </span>
                    )}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span tabIndex={0}>{s.current ? "active now" : `last used ${ago(s.last_seen)}`}</span>
                      </TooltipTrigger>
                      <TooltipContent>
                        Signed in {when(s.created_at)} · ends {when(s.expires_at)} at the latest
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </div>
                {!s.current && (
                  <Button variant="ghost" size="sm" disabled={revoke.isPending && revoke.variables === s.id} onClick={() => revoke.mutate(s.id)} aria-label={`End the session on ${s.device}`}>
                    {revoke.isPending && revoke.variables === s.id ? <Spinner /> : <X />}
                    <span className="hidden sm:inline">End</span>
                  </Button>
                )}
              </div>
            );
          })}
        </Card>
      )}

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Sign out {plural(rest, "other session")}?</AlertDialogTitle>
            <AlertDialogDescription>Every browser but this one is signed out at its next request. This one stays signed in.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={others.isPending}
              onClick={(e) => {
                e.preventDefault();
                others.mutate();
              }}
            >
              {others.isPending ? <Spinner /> : <LogOut />} Sign out others
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
