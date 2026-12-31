// Step 4: exactly what will be sent, then one confirmed click. The server names what it showed with
// a digest and refuses to send anything else.
import type { PublishDetails, PublishedPr, PublishFile, PublishFixture, PublishPlan, PublishState } from "@shared/skill-publish";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { ChevronRight, CircleAlert, FileClock, FileCode, FileText, GitBranch, GitFork, GitPullRequestCreateArrow, Info, Minus, Pencil, Plus, RotateCw } from "lucide-react";
import { useState } from "react";
import { BrandIcon } from "@/components/brand-icon";
import { Kv } from "@/components/kit";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogMedia, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { api, qk, useWsMutation, wsPath } from "@/lib/client";
import { plural, skillPath } from "../lib";

export function PrStep({ ws, name, s, details, fixtures, enterprise, onOpened }: { ws: string; name: string; s: PublishState; details: PublishDetails; fixtures: PublishFixture[]; enterprise: boolean; onOpened: (pr: PublishedPr) => void }) {
  // Both are about one plan, named by its digest: a new plan has to be looked at and agreed to again.
  const [agreed, setAgreed] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const body = { details, fixtures };
  const at = `${skillPath(name)}/publish`;
  const plan = useQuery({ queryKey: qk(ws, "skill-publish", name, "plan", body), queryFn: () => api<PublishPlan>(wsPath(ws, `${at}/plan`), { body }), refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false, gcTime: 0 });
  const open = useWsMutation(ws, (digest: string) => api<PublishedPr>(wsPath(ws, `${at}/open`), { body: { ...body, digest, confirmed: true } }), {
    silentError: true,
    onSuccess: onOpened,
    // What it would send may have changed: show the new plan under the error.
    onError: () => {
      setConfirm(null);
      void plan.refetch();
    },
  });

  if (plan.isPending)
    return (
      <div className="space-y-4" role="status">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> Reading {s.repo.name} to work out what to send
        </p>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  if (plan.error)
    return (
      <Alert variant="destructive">
        <CircleAlert />
        <AlertTitle>Couldn't prepare the pull request</AlertTitle>
        <AlertDescription>{plan.error.message}</AlertDescription>
        <AlertAction>
          <Button size="xs" variant="outline" onClick={() => void plan.refetch()} disabled={plan.isFetching}>
            {plan.isFetching ? <Spinner /> : <RotateCw />} Try again
          </Button>
        </AlertAction>
      </Alert>
    );

  const p = plan.data;
  const clean = fixtures.filter((f) => f.clean).length;
  const verb = p.updates ? "Update pull request" : "Open pull request";
  const from = p.fork ?? `${p.login}/${p.repo.split("/")[1]}`;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-6">
        {open.error && (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>{p.updates ? "The pull request wasn't updated" : "The pull request wasn't opened"}</AlertTitle>
            <AlertDescription>{open.error.message}</AlertDescription>
          </Alert>
        )}
        {p.problems.length > 0 && (
          <Alert variant="destructive">
            <CircleAlert />
            <AlertTitle>Fix this first</AlertTitle>
            <AlertDescription>
              <ul className="list-disc space-y-1 pl-4">
                {p.problems.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <BrandIcon brand="github" className="size-5" /> {p.updates ? `Update your pull request to ${p.repo}` : `Open a pull request to ${p.repo}`}
            </CardTitle>
            <CardDescription>{p.fork ? "From your fork, as you." : `corev forks ${p.repo} to your account first.`} Nothing has been sent yet.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="rounded-lg border px-3 py-1">
              <Kv k="From">
                <span className="inline-flex max-w-full items-center gap-1.5 font-mono text-xs">
                  <GitFork className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">{from}</span>
                  {!p.fork && <Badge variant="outline">New</Badge>}
                </span>
              </Kv>
              <Kv k="Branch">
                <span className="inline-flex max-w-full items-center gap-1.5 font-mono text-xs">
                  <GitBranch className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate" title={p.branch}>
                    {p.branch}
                  </span>
                </span>
              </Kv>
              <Kv k="Into">
                <span className="font-mono text-xs">
                  {p.repo} · {p.base}
                </span>
              </Kv>
              <Kv k="Title">
                <span className="font-mono text-xs">{p.title}</span>
              </Kv>
            </div>

            <section className="space-y-2">
              <h3 className="text-sm font-medium">
                Files <span className="font-normal text-muted-foreground">· {p.files.length}. Open one to read what will be public.</span>
              </h3>
              {p.files.length > 0 && (
                <ul className="divide-y overflow-hidden rounded-lg border">
                  {p.files.map((f) => (
                    <FileRow key={f.path} f={f} />
                  ))}
                </ul>
              )}
              {!p.pushes && p.files.length > 0 && <p className="text-xs text-muted-foreground">The branch has exactly these already. {p.keeps_body ? "Only the title is sent." : "Only the title and description are sent."}</p>}
            </section>

            <section className="space-y-2">
              <h3 className="text-sm font-medium">Description</h3>
              <pre className="max-h-96 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap" tabIndex={0} role="region" aria-label="Pull request description">
                {p.body}
              </pre>
            </section>

            <FieldLabel htmlFor="pub-agree">
              <Field orientation="horizontal">
                <Checkbox id="pub-agree" checked={agreed === p.digest} onCheckedChange={(v) => setAgreed(v === true ? p.digest : null)} />
                <FieldContent>
                  <span className="text-sm font-medium">I may publish this under {details.licence}</span>
                  <FieldDescription>I wrote it or have the right to share it, and the fixtures are made up, not taken from private code.</FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
          </CardContent>
          <CardFooter className="justify-end">
            <Button className="w-full sm:w-auto" onClick={() => setConfirm(p.digest)} disabled={agreed !== p.digest || p.problems.length > 0 || plan.isFetching}>
              {plan.isFetching ? <Spinner /> : <GitPullRequestCreateArrow />} {verb}
            </Button>
          </CardFooter>
        </Card>
      </div>

      <aside className="space-y-4">
        <Card size="sm">
          <CardHeader>
            <CardTitle>Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <Kv k="Publisher">{details.publisher}</Kv>
            <Kv k="Version">
              <span className="font-mono">
                {s.last[details.publisher] ? `${s.last[details.publisher]} → ` : ""}
                {details.version}
              </span>
            </Kv>
            <Kv k="Licence">{details.licence}</Kv>
            <Kv k="Category">{details.category}</Kv>
            <Kv k="Fixtures">
              {fixtures.length - clean} seeded · {clean} clean
            </Kv>
            <Kv k="Visible to">Everyone</Kv>
          </CardContent>
        </Card>
        {p.notes.map((n) => (
          <p key={n} className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Info className="mt-px size-3.5 shrink-0" /> {n}
          </p>
        ))}
        {enterprise && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <FileClock className="mt-px size-3.5 shrink-0" /> Your organization allows publishing to public registries. This is recorded in the audit log.
          </p>
        )}
      </aside>

      <AlertDialog open={confirm === p.digest} onOpenChange={(o) => !o && !open.isPending && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <GitPullRequestCreateArrow />
            </AlertDialogMedia>
            <AlertDialogTitle>
              {p.updates ? "Update the pull request" : "Open a pull request"} as @{p.login}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              corev{" "}
              {p.pushes && (
                <>
                  {p.fork ? "pushes" : `makes the fork ${from}, pushes`} {plural(p.files.length, "file")} to <span className="font-mono break-all">{p.branch}</span> and{" "}
                </>
              )}
              {p.updates ? "updates the open pull request" : `opens the pull request in ${p.repo}`}. Everyone can read it, and GitHub keeps it even if you close it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={open.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={open.isPending}
              onClick={(e) => {
                e.preventDefault();
                open.mutate(p.digest);
              }}
            >
              {open.isPending ? <Spinner /> : <GitPullRequestCreateArrow />} {open.isPending ? "Sending…" : verb}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const change = {
  added: { label: "Added", icon: Plus, className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  modified: { label: "Modified", icon: Pencil, className: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  removed: { label: "Removed", icon: Minus, className: "bg-destructive/10 text-destructive dark:bg-destructive/20" },
};

function FileRow({ f }: { f: PublishFile }) {
  const [open, setOpen] = useState(false);
  const c = change[f.change];
  const Icon = f.path.endsWith(".json") ? FileCode : FileText;
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <li>
        <CollapsibleTrigger disabled={!f.text} className="flex w-full flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2 text-left outline-none enabled:hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset">
          <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90", !f.text && "invisible")} />
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 basis-48">
            <span className="block truncate font-mono text-xs" title={f.path}>
              {f.path}
            </span>
            {f.note && <span className="block truncate text-xs text-muted-foreground">{f.note}</span>}
          </span>
          <Badge className={c.className}>
            <c.icon /> {c.label}
          </Badge>
        </CollapsibleTrigger>
        <CollapsibleContent className="border-t bg-muted/30">
          <pre dir="ltr" tabIndex={0} role="region" aria-label={`Text of ${f.path}`} className="max-h-96 overflow-auto px-3 py-2 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset">
            {f.text}
          </pre>
        </CollapsibleContent>
      </li>
    </Collapsible>
  );
}
