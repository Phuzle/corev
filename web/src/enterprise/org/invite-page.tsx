import type { InvitePreview } from "@shared/orgs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { CalendarClock, CircleAlert, LogIn, Mail, UserRound, UsersRound } from "lucide-react";
import { Lockup } from "@/components/logo";
import { metaQuery } from "@/app/meta";
import { SignInScreen } from "@/enterprise/signin/signin-screen";
import { Kv } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/client";
import { relDays, RoleText } from "./lib";

// /invite/<token>: what the invite is for, then sign in (with the invite, so sign-up is
// allowed) and join. corev keeps only the invite's hash; the token is in the link only.

export default function InvitePage() {
  const { token } = useParams({ from: "/invite/$token" });
  const navigate = useNavigate();
  const qc = useQueryClient();
  const meta = useQuery(metaQuery);
  const preview = useQuery({ queryKey: ["invite", token], queryFn: () => api<InvitePreview>(`/api/auth/invite/${encodeURIComponent(token)}`), retry: false });
  const join = useMutation({
    mutationFn: () => api<{ org: string; already: boolean }>(`/api/invite/${encodeURIComponent(token)}/accept`, { method: "POST", body: {} }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["meta"] });
      void navigate({ to: "/w/$ws", params: { ws: r.org } });
    },
  });

  const signedIn = !!meta.data?.me;
  if (meta.data && !signedIn && preview.data && !preview.data.problem) {
    // Signing in brings them back here; the invite lets a new person sign up.
    return <SignInScreen mode={{ kind: "pick", returnTo: `/invite/${token}`, invite: token }} />;
  }

  const p = preview.data;
  const problem = preview.error?.message ?? p?.problem ?? null;

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted/40 px-4 py-8">
      <Lockup size={28} />
      <Card className="w-full max-w-sm">
        {!p && !preview.error ? (
          <CardContent className="flex flex-col gap-2" aria-busy>
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        ) : (
          <>
            <CardHeader>
              <CardTitle>{p ? `Join ${p.org.name}` : "This invite doesn't work"}</CardTitle>
              <CardDescription>{p ? `${p.invited_by ?? "Someone"} invited you to review code with corev.` : "Ask whoever sent it for a new one."}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              {p && (
                <div className="flex flex-col gap-2 text-sm">
                  <Kv k="Role">
                    <RoleText role={p.role} />
                  </Kv>
                  {p.teams.length > 0 && (
                    <Kv k="Teams">
                      <span className="inline-flex items-center gap-1.5">
                        <UsersRound className="size-4 text-muted-foreground" /> {p.teams.join(", ")}
                      </span>
                    </Kv>
                  )}
                  {p.email && (
                    <Kv k="For">
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <Mail className="size-4 shrink-0 text-muted-foreground" /> <span className="truncate">{p.email}</span>
                      </span>
                    </Kv>
                  )}
                  <Kv k="Expires">
                    <span className="inline-flex items-center gap-1.5">
                      <CalendarClock className="size-4 text-muted-foreground" /> {p.expires_at ? relDays(p.expires_at) : "never"}
                    </span>
                  </Kv>
                </div>
              )}
              {problem && (
                <Alert variant="destructive">
                  <CircleAlert />
                  <AlertTitle>Can't join</AlertTitle>
                  <AlertDescription>{problem}</AlertDescription>
                </Alert>
              )}
              {join.error && (
                <Alert variant="destructive">
                  <CircleAlert />
                  <AlertDescription>{join.error.message}</AlertDescription>
                </Alert>
              )}
              {signedIn && p && !problem && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <UserRound className="size-3.5" /> Signed in as {meta.data?.me?.email ?? meta.data?.me?.name}
                </p>
              )}
            </CardContent>
            <CardFooter className="flex-col gap-2">
              {p && !problem ? (
                <Button className="w-full" size="lg" onClick={() => join.mutate()} disabled={join.isPending || !signedIn}>
                  {join.isPending ? <Spinner /> : <LogIn />} Join {p.org.name}
                </Button>
              ) : (
                <Button className="w-full" variant="outline" onClick={() => void navigate({ to: "/" })}>
                  Go to corev
                </Button>
              )}
            </CardFooter>
          </>
        )}
      </Card>
    </main>
  );
}
