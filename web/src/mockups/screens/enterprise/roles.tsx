import { cn } from "cn";
import { BookOpen, Bot, Brain, Building2, Check, CheckCheck, CircleDot, Crown, Eye, FileClock, GitPullRequest, ListChecks, Lock, type LucideIcon, Pencil, Play, Plug, RotateCcw, Send, Settings2, ShieldCheck, UserCog, Users, Wrench } from "lucide-react";
import { Fragment, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { members, permissions, type Role, roleDescriptions, roleMatrix, roles } from "../../data";
import { Code, PageHeader } from "../../kit";

const groups = [...new Set(permissions.map((p) => p.group))];

const roleIcon: Record<Role, LucideIcon> = { Owner: Crown, Admin: UserCog, Maintainer: Wrench, Reviewer: GitPullRequest, Viewer: Eye };

function RoleIcon({ role, className }: { role: Role; className?: string }) {
  const Icon = roleIcon[role];
  return <Icon className={className} />;
}

const groupIcon: Record<string, LucideIcon> = { Organization: Building2, Configuration: Settings2, Memory: Brain, Reviews: GitPullRequest };

function GroupIcon({ group }: { group: string }) {
  const Icon = groupIcon[group] ?? ShieldCheck;
  return <Icon className="size-3.5" />;
}

/** What a permission is about. slack.manage names Slack, so it gets the Slack mark. */
const permIcon: Record<string, LucideIcon> = {
  "org.manage": Building2,
  "members.manage": Users,
  "audit.view": FileClock,
  "connectors.manage": Plug,
  "agents.manage": Bot,
  "skills.manage": BookOpen,
  "memory.view": Brain,
  "memory.manage": Pencil,
  "memory.approve": CheckCheck,
  "review.view": Eye,
  "review.run": Play,
  "review.post": Send,
  "review.autopost": Send,
};

function PermIcon({ id }: { id: string }) {
  if (id === "slack.manage") return <BrandIcon brand="slack" tone="mono" className="text-muted-foreground" />;
  const Icon = permIcon[id] ?? ShieldCheck;
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}
const clone = (m: Record<Role, string[]>) => Object.fromEntries(roles.map((r) => [r, [...m[r]]])) as Record<Role, string[]>;

export default function Screen() {
  const [saved, setSaved] = useState(() => clone(roleMatrix));
  const [matrix, setMatrix] = useState(() => clone(roleMatrix));
  const [saving, setSaving] = useState(false);
  const dirty = roles.some((r) => matrix[r].length !== saved[r].length || matrix[r].some((p) => !saved[r].includes(p)));

  const toggle = (role: Role, perm: string, on: boolean) =>
    setMatrix((m) => ({ ...m, [role]: on ? [...m[role], perm] : m[role].filter((p) => p !== perm) }));

  const save = () => {
    setSaving(true);
    setTimeout(() => {
      setSaving(false);
      setSaved(clone(matrix));
      toast.success("Roles saved", { description: "Applies to the next request from every member. Recorded in the audit log." });
    }, 800);
  };

  return (
    <>
      <PageHeader
        title="Roles"
        description="What each org role can do. Every member has exactly one role; teams then narrow which repos they can use it on."
        actions={
          dirty ? (
            <>
              <Button variant="outline" onClick={() => setMatrix(clone(saved))}>
                <RotateCcw /> Discard
              </Button>
              <Button onClick={save} disabled={saving}>
                {saving ? <Spinner /> : <Check />} Save changes
              </Button>
            </>
          ) : undefined
        }
      />

      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {roles.map((r) => (
            <Card key={r} size="sm" className="min-w-0">
              <CardHeader>
                <CardTitle className="flex items-center gap-1.5">
                  <RoleIcon role={r} className="size-4 text-muted-foreground" />
                  {r}
                  {r === "Owner" && <Lock className="size-3.5 text-muted-foreground" />}
                </CardTitle>
                <CardDescription className="text-xs">
                  {members.filter((m) => m.role === r).length} members · {matrix[r].length} of {permissions.length} permissions
                </CardDescription>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">{roleDescriptions[r]}</CardContent>
            </Card>
          ))}
        </div>

        <Alert>
          <ShieldCheck />
          <AlertTitle>One check for everything</AlertTitle>
          <AlertDescription>
            <p>
              A single policy function, <Code>can(user, perm, tenant, repo?)</Code>, guards every route, trigger, Slack command and API token. Teams narrow repo scope on top of roles: a Maintainer on Web still can't run a review on{" "}
              <span className="font-mono text-xs">acme/payments</span>.
            </p>
          </AlertDescription>
        </Alert>

        <Card className="min-w-0 gap-0 pb-0">
          <CardHeader className="border-b">
            <CardTitle className="flex items-center gap-2">
              <ListChecks className="size-4 text-muted-foreground" /> Permissions
            </CardTitle>
            <CardDescription>The Owner column is fixed. Scroll sideways on small screens.</CardDescription>
          </CardHeader>
          <Table className="min-w-[640px]">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="sticky left-0 z-10 w-64 bg-card pl-4">Permission</TableHead>
                {roles.map((r) => (
                  <TableHead key={r} className="w-24 text-center">
                    <span className="inline-flex items-center gap-1">
                      <RoleIcon role={r} className="size-3.5 text-muted-foreground" />
                      {r}
                    </span>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((g) => (
                <Fragment key={g}>
                  <TableRow className="bg-muted/50 hover:bg-muted/50">
                    <TableCell className="sticky left-0 z-10 bg-muted pl-4 text-xs font-medium text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <GroupIcon group={g} />
                        {g}
                      </span>
                    </TableCell>
                    <TableCell colSpan={roles.length} className="bg-muted" />
                  </TableRow>
                  {permissions
                    .filter((p) => p.group === g)
                    .map((p) => (
                      <TableRow key={p.id} className="group">
                        <TableCell className="sticky left-0 z-10 max-w-64 bg-card pl-4 group-hover:bg-muted">
                          <div className="flex min-w-0 items-start gap-2">
                            <span className="mt-0.5">
                              <PermIcon id={p.id} />
                            </span>
                            <div className="min-w-0">
                              <div className="truncate">{p.label}</div>
                              <div className="font-mono text-xs text-muted-foreground">{p.id}</div>
                            </div>
                          </div>
                        </TableCell>
                        {roles.map((r) => {
                          const checked = matrix[r].includes(p.id);
                          const changed = checked !== saved[r].includes(p.id);
                          return (
                            <TableCell key={r} className={cn("text-center", changed && "bg-amber-500/10")}>
                              <span className="inline-flex justify-center">
                                <Checkbox
                                  checked={r === "Owner" ? true : checked}
                                  disabled={r === "Owner"}
                                  onCheckedChange={(v) => toggle(r, p.id, v === true)}
                                  aria-label={`${r}: ${p.label}`}
                                />
                              </span>
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </Card>

        {dirty && (
          <p className="text-sm text-muted-foreground">
            <Badge className="mr-1.5 bg-amber-500/15 text-amber-700 dark:text-amber-400">
              <CircleDot /> Unsaved
            </Badge>
            Highlighted cells change when you save.
          </p>
        )}
      </div>
    </>
  );
}
