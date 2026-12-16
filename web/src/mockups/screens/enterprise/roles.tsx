import { cn } from "cn";
import { BookOpen, Bot, Brain, Building2, Check, CheckCheck, CircleDot, Crown, Eye, FileClock, GitPullRequest, Layers, ListChecks, Lock, type LucideIcon, Pencil, Play, Plug, RotateCcw, Search, Send, Settings2, ShieldCheck, UserCog, Users, Wrench } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { members, permissions, type Role, roleDescriptions, roleMatrix, roles } from "../../data";
import { Code, PageHeader } from "../../kit";
import { useNav } from "../../lib/nav";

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
  const { go, screen, params } = useNav();
  const set = (k: string, v: string) => go(screen, { ...params, [k]: v });
  const [view, setView] = useViewMode("org-roles", "cards");
  const [sort, setSort] = useState<SortState | null>(null);
  const [q, setQ] = useState("");
  const groupF = listParam(params, "group");
  const roleF = listParam(params, "role");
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

  const seats = (r: Role) => members.filter((m) => m.role === r).length;
  const roleColumns: Column<Role>[] = [
    {
      id: "role",
      header: "Role",
      sortValue: (r) => roles.indexOf(r),
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5 font-medium">
          <RoleIcon role={r} className="size-4 text-muted-foreground" />
          {r}
          {r === "Owner" && <Lock className="size-3.5 text-muted-foreground" />}
        </span>
      ),
    },
    { id: "members", header: "Members", align: "right", sortValue: seats, className: "tabular-nums", cell: seats },
    { id: "perms", header: "Permissions", align: "right", hideBelow: "@xl", sortValue: (r) => matrix[r].length, className: "tabular-nums text-muted-foreground", cell: (r) => `${matrix[r].length} of ${permissions.length}` },
    { id: "what", header: "What it can do", hideBelow: "@2xl", className: "w-full max-w-0 truncate text-muted-foreground", cell: (r) => roleDescriptions[r] },
  ];

  const s = q.trim().toLowerCase();
  const shownPerms = groups
    .flatMap((g) => permissions.filter((p) => p.group === g))
    .filter((p) => (!groupF.length || groupF.includes(p.group)) && (!roleF.length || roleF.some((r) => matrix[r as Role]?.includes(p.id))) && (!s || p.id.includes(s) || p.label.toLowerCase().includes(s)));
  const filtered = !!(s || groupF.length || roleF.length);
  const groupCount = countBy(permissions, (p) => p.group);
  const groupOpts: FilterOption[] = groups.map((g) => ({ value: g, label: g, icon: <GroupIcon group={g} />, count: groupCount.get(g) }));
  const roleOpts: FilterOption[] = roles.map((r) => ({ value: r, label: r, icon: <RoleIcon role={r} />, count: matrix[r].length }));
  const permColumns: Column<(typeof permissions)[number]>[] = [
    {
      id: "perm",
      header: "Permission",
      sortValue: (p) => p.label,
      className: "min-w-56 whitespace-normal",
      cell: (p) => (
        <div className="flex min-w-0 items-start gap-2">
          <span className="mt-0.5">
            <PermIcon id={p.id} />
          </span>
          <div className="min-w-0">
            <div>{p.label}</div>
            <div className="font-mono text-xs text-muted-foreground">{p.id}</div>
          </div>
        </div>
      ),
    },
    ...roles.map(
      (r): Column<(typeof permissions)[number]> => ({
        id: r,
        header: (
          <span className="inline-flex items-center gap-1">
            <RoleIcon role={r} className="size-3.5 text-muted-foreground" />
            {r}
          </span>
        ),
        className: "w-24 text-center",
        cell: (p) => {
          const checked = matrix[r].includes(p.id);
          const changed = checked !== saved[r].includes(p.id);
          return (
            <span className={cn("inline-flex justify-center rounded-sm p-1", changed && "bg-amber-500/10")}>
              <Checkbox checked={r === "Owner" ? true : checked} disabled={r === "Owner"} onCheckedChange={(v) => toggle(r, p.id, v === true)} aria-label={`${r}: ${p.label}`} />
            </span>
          );
        },
      }),
    ),
  ];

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
        <section className="flex flex-col gap-3" aria-label="Roles">
          <div className="flex items-center justify-end gap-2">
            <span className="text-xs text-muted-foreground tabular-nums">{roles.length} roles</span>
            {view === "cards" && <SortSelect columns={roleColumns} sort={sort} onSortChange={setSort} />}
            <ViewToggle value={view} onChange={setView} />
          </div>
          {view === "table" ? (
            <Card className="gap-0 py-0">
              <DataTable label="Roles" rows={roles} columns={roleColumns} rowId={(r) => r} sort={sort} onSortChange={setSort} />
            </Card>
          ) : (
            <CardGrid className="lg:grid-cols-3 2xl:grid-cols-5">
              {sortRows(roles, roleColumns, sort).map((r) => (
                <Card key={r} size="sm" className="min-w-0">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-1.5">
                      <RoleIcon role={r} className="size-4 text-muted-foreground" />
                      {r}
                      {r === "Owner" && <Lock className="size-3.5 text-muted-foreground" />}
                    </CardTitle>
                    <CardDescription className="text-xs">
                      {countOf(seats(r), "member")} · {matrix[r].length} of {permissions.length} permissions
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="text-sm text-muted-foreground">{roleDescriptions[r]}</CardContent>
                </Card>
              ))}
            </CardGrid>
          )}
        </section>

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
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <InputGroup className="h-8 w-full sm:w-64">
                <InputGroupAddon>
                  <Search />
                </InputGroupAddon>
                <InputGroupInput placeholder="Search permissions" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search permissions" />
              </InputGroup>
              <MultiSelectFilter label="Area" icon={Layers} options={groupOpts} value={groupF} onChange={(v) => set("group", joinParam(v))} />
              <MultiSelectFilter label="Granted to" icon={UserCog} options={roleOpts} value={roleF} onChange={(v) => set("role", joinParam(v))} />
              {filtered && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8"
                  onClick={() => {
                    setQ("");
                    go(screen, Object.fromEntries(Object.entries(params).filter(([k]) => k !== "group" && k !== "role")));
                  }}
                >
                  Reset
                </Button>
              )}
              <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">
                {shownPerms.length} of {permissions.length}
              </span>
            </div>
          </CardHeader>
          <DataTable label="Permissions by role" rows={shownPerms} columns={permColumns} rowId={(p) => p.id} rowLabel={(p) => p.label} groupBy={(p) => p.group} empty="No permissions match." />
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
