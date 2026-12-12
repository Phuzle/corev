import { cn } from "cn";
import { Check, ListChecks, Lock, Minus, ShieldCheck } from "lucide-react";
import { Fragment } from "react";
import { Code, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { GroupIcon, PERM_GROUPS, PERM_META, PermIcon, roleDescription, RoleIcon, roleLabel, useRoles, useWs } from "./lib";

// Roles (plan §6): what each org role can do, read from src/auth/rbac.ts ROLE_PERMS.
// Read-only: the roles nest (Viewer ⊂ Reviewer ⊂ Maintainer ⊂ Admin ⊂ Owner), and teams
// narrow repos, groups and connectors on top.

export default function RolesPage() {
  const ws = useWs();
  const roles = useRoles(ws);

  return (
    <>
      <PageHeader title="Roles" description="What each org role can do. Every member has exactly one role; teams then narrow which repos, agent groups and connectors they can use it on." />

      {roles.error ? (
        <LoadError what="roles" error={roles.error} onRetry={() => void roles.refetch()} />
      ) : roles.isPending ? (
        <RowsSkeleton rows={5} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {roles.data.roles.map((r) => (
              <Card key={r} size="sm" className="min-w-0">
                <CardHeader>
                  <CardTitle className="flex items-center gap-1.5">
                    <RoleIcon role={r} className="size-4 text-muted-foreground" />
                    {roleLabel[r]}
                    {r === "owner" && <Lock className="size-3.5 text-muted-foreground" />}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {roles.data.counts[r]} {roles.data.counts[r] === 1 ? "member" : "members"} · {roles.data.matrix[r].length} of {roles.data.perms.length} permissions
                  </CardDescription>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">{roleDescription[r]}</CardContent>
              </Card>
            ))}
          </div>

          <Alert>
            <ShieldCheck />
            <AlertTitle>One check for everything</AlertTitle>
            <AlertDescription>
              <p>
                A single policy function, <Code>can(user, perm, repo?)</Code>, guards every route, trigger, Slack command and API token. Teams narrow repo scope on top of roles: a Maintainer in a team scoped to{" "}
                <span className="font-mono text-xs">github:acme/web-*</span> still can't run a review on <span className="font-mono text-xs">acme/payments</span>.
              </p>
            </AlertDescription>
          </Alert>

          <Card className="min-w-0 gap-0 pb-0">
            <CardHeader className="border-b">
              <CardTitle className="flex items-center gap-2">
                <ListChecks className="size-4 text-muted-foreground" /> Permissions
              </CardTitle>
              <CardDescription>Fixed by corev. Each role has everything the role below it has. Scroll sideways on small screens.</CardDescription>
            </CardHeader>
            <Table className="min-w-[640px]">
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="sticky left-0 z-10 w-64 bg-card pl-4">Permission</TableHead>
                  {roles.data.roles.map((r) => (
                    <TableHead key={r} className="w-24 text-center">
                      <span className="inline-flex items-center gap-1">
                        <RoleIcon role={r} className="size-3.5 text-muted-foreground" />
                        {roleLabel[r]}
                      </span>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {PERM_GROUPS.map((g) => {
                  const perms = roles.data.perms.filter((p) => (PERM_META[p]?.group ?? "Organization") === g);
                  if (!perms.length) return null;
                  return (
                    <Fragment key={g}>
                      <TableRow className="bg-muted/50 hover:bg-muted/50">
                        <TableCell className="sticky left-0 z-10 bg-muted pl-4 text-xs font-medium text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5">
                            <GroupIcon group={g} className="size-3.5" />
                            {g}
                          </span>
                        </TableCell>
                        <TableCell colSpan={roles.data.roles.length} className="bg-muted" />
                      </TableRow>
                      {perms.map((p) => (
                        <TableRow key={p} className="group">
                          <TableCell className="sticky left-0 z-10 max-w-64 bg-card pl-4 group-hover:bg-muted">
                            <div className="flex min-w-0 items-start gap-2">
                              <span className="mt-0.5 text-muted-foreground">
                                <PermIcon id={p} className="size-4 shrink-0" />
                              </span>
                              <div className="min-w-0">
                                <div className="truncate">{PERM_META[p]?.label ?? p}</div>
                                <div className="font-mono text-xs text-muted-foreground">{p}</div>
                              </div>
                            </div>
                          </TableCell>
                          {roles.data.roles.map((r) => {
                            const on = roles.data.matrix[r].includes(p);
                            return (
                              <TableCell key={r} className="text-center">
                                <span className={cn("inline-flex justify-center", on ? "text-foreground" : "text-muted-foreground/40")} aria-label={`${roleLabel[r]}: ${on ? "yes" : "no"}`}>
                                  {on ? <Check className="size-4" /> : <Minus className="size-4" />}
                                </span>
                              </TableCell>
                            );
                          })}
                        </TableRow>
                      ))}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
        </div>
      )}
    </>
  );
}
