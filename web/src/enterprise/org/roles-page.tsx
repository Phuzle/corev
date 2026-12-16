import type { OrgRole, RolesInfo } from "@shared/orgs";
import { cn } from "cn";
import { Check, Layers, ListChecks, Lock, Minus, Search, ShieldCheck, UserCog } from "lucide-react";
import { useState } from "react";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows, useClearUrl, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Code, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { GroupIcon, PERM_GROUPS, PERM_META, PermIcon, roleDescription, RoleIcon, roleLabel, useRoles, useWs } from "./lib";

// Roles (plan §6): what each org role can do, read from src/auth/rbac.ts ROLE_PERMS.
// Read-only: the roles nest (Viewer ⊂ Reviewer ⊂ Maintainer ⊂ Admin ⊂ Owner), and teams
// narrow repos, groups and connectors on top. Nothing here can be changed, so no checkboxes.

const groupOf = (p: string) => PERM_META[p]?.group ?? "Organization";

export default function RolesPage() {
  const ws = useWs();
  const roles = useRoles(ws);
  const [view, setView] = useViewMode("org-roles", "cards");
  const [sort, setSort] = useState<SortState | null>(null);

  return (
    <>
      <PageHeader title="Roles" description="What each org role can do. Every member has exactly one role; teams then narrow which repos, agent groups and connectors they can use it on." />

      {roles.error ? (
        <LoadError what="roles" error={roles.error} onRetry={() => void roles.refetch()} />
      ) : roles.isPending ? (
        <RowsSkeleton rows={5} />
      ) : (
        <div className="flex flex-col gap-4">
          <RoleList info={roles.data} view={view} setView={setView} sort={sort} setSort={setSort} />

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

          <Matrix info={roles.data} />
        </div>
      )}
    </>
  );
}

function RoleList({ info, view, setView, sort, setSort }: { info: RolesInfo; view: "cards" | "table"; setView: (v: "cards" | "table") => void; sort: SortState | null; setSort: (s: SortState | null) => void }) {
  const columns: Column<OrgRole>[] = [
    {
      id: "role",
      header: "Role",
      sortValue: (r) => info.roles.indexOf(r),
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5 font-medium">
          <RoleIcon role={r} className="size-4 text-muted-foreground" />
          {roleLabel[r]}
          {r === "owner" && <Lock className="size-3.5 text-muted-foreground" aria-label="Only Owners give it" />}
        </span>
      ),
    },
    { id: "members", header: "Members", align: "right", sortValue: (r) => info.counts[r], className: "tabular-nums", cell: (r) => info.counts[r] },
    { id: "perms", header: "Permissions", align: "right", hideBelow: "@xl", sortValue: (r) => info.matrix[r].length, className: "tabular-nums text-muted-foreground", cell: (r) => `${info.matrix[r].length} of ${info.perms.length}` },
    { id: "what", header: "What it can do", hideBelow: "@2xl", className: "w-full max-w-0 truncate text-muted-foreground", cell: (r) => roleDescription[r] },
  ];
  return (
    <section className="flex flex-col gap-3" aria-label="Roles">
      <div className="flex items-center justify-end gap-2">
        <span className="text-xs text-muted-foreground tabular-nums">{info.roles.length} roles</span>
        {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
        <ViewToggle value={view} onChange={setView} />
      </div>
      {view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Roles" rows={info.roles} columns={columns} rowId={(r) => r} rowLabel={(r) => roleLabel[r]} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid className="lg:grid-cols-3 2xl:grid-cols-5">
          {sortRows(info.roles, columns, sort).map((r) => (
            <Card key={r} size="sm" className="min-w-0">
              <CardHeader>
                <CardTitle className="flex items-center gap-1.5">
                  <RoleIcon role={r} className="size-4 text-muted-foreground" />
                  {roleLabel[r]}
                  {r === "owner" && <Lock className="size-3.5 text-muted-foreground" />}
                </CardTitle>
                <CardDescription className="text-xs">
                  {info.counts[r]} {info.counts[r] === 1 ? "member" : "members"} · {info.matrix[r].length} of {info.perms.length} permissions
                </CardDescription>
              </CardHeader>
              <CardContent className="text-sm text-muted-foreground">{roleDescription[r]}</CardContent>
            </Card>
          ))}
        </CardGrid>
      )}
    </section>
  );
}

function Matrix({ info }: { info: RolesInfo }) {
  const [q, setQ] = useState("");
  const [groupF, setGroupF] = useUrlList("group");
  const [roleF, setRoleF] = useUrlList("role");
  const clearUrl = useClearUrl();
  const s = q.trim().toLowerCase();
  // Rows in the Roles page's group order, so the group rows come out in that order too.
  const perms = PERM_GROUPS.flatMap((g) => info.perms.filter((p) => groupOf(p) === g));
  const shown = perms.filter(
    (p) =>
      (!groupF.length || groupF.includes(groupOf(p))) &&
      (!roleF.length || roleF.some((r) => info.matrix[r as OrgRole]?.includes(p))) &&
      (!s || p.toLowerCase().includes(s) || (PERM_META[p]?.label ?? "").toLowerCase().includes(s)),
  );
  const filtered = !!(s || groupF.length || roleF.length);

  const groupCount = countBy(info.perms, groupOf);
  const groupOpts: FilterOption[] = PERM_GROUPS.filter((g) => groupCount.has(g)).map((g) => ({ value: g, label: g, icon: <GroupIcon group={g} />, count: groupCount.get(g) }));
  const roleOpts: FilterOption[] = info.roles.map((r) => ({ value: r, label: roleLabel[r], icon: <RoleIcon role={r} />, count: info.matrix[r].length }));

  const columns: Column<string>[] = [
    {
      id: "perm",
      header: "Permission",
      sortValue: (p) => PERM_META[p]?.label ?? p,
      className: "min-w-56 whitespace-normal",
      cell: (p) => (
        <div className="flex min-w-0 items-start gap-2">
          <span className="mt-0.5 text-muted-foreground">
            <PermIcon id={p} className="size-4 shrink-0" />
          </span>
          <div className="min-w-0">
            <div>{PERM_META[p]?.label ?? p}</div>
            <div className="font-mono text-xs text-muted-foreground">{p}</div>
          </div>
        </div>
      ),
    },
    ...info.roles.map(
      (r): Column<string> => ({
        id: r,
        header: (
          <span className="inline-flex items-center gap-1">
            <RoleIcon role={r} className="size-3.5 text-muted-foreground" />
            {roleLabel[r]}
          </span>
        ),
        className: "w-24 text-center",
        cell: (p) => {
          const on = info.matrix[r].includes(p);
          return (
            <span className={cn("inline-flex justify-center", on ? "text-foreground" : "text-muted-foreground/40")} aria-label={`${roleLabel[r]}: ${on ? "yes" : "no"}`}>
              {on ? <Check className="size-4" /> : <Minus className="size-4" />}
            </span>
          );
        },
      }),
    ),
  ];

  return (
    <Card className="min-w-0 gap-0 pb-0">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2">
          <ListChecks className="size-4 text-muted-foreground" /> Permissions
        </CardTitle>
        <CardDescription>Fixed by corev. Each role has everything the role below it has. Scroll sideways on small screens.</CardDescription>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <InputGroup className="h-8 w-full sm:w-64">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search permissions" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search permissions" />
          </InputGroup>
          <MultiSelectFilter label="Area" icon={Layers} options={groupOpts} value={groupF} onChange={setGroupF} />
          <MultiSelectFilter label="Granted to" icon={UserCog} options={roleOpts} value={roleF} onChange={setRoleF} />
          {filtered && (
            <Button
              size="sm"
              variant="ghost"
              className="h-8"
              onClick={() => {
                setQ("");
                clearUrl(["group", "role"]);
              }}
            >
              Reset
            </Button>
          )}
          <span className="text-xs text-muted-foreground tabular-nums sm:ml-auto">
            {shown.length} of {info.perms.length}
          </span>
        </div>
      </CardHeader>
      <DataTable label="Permissions by role" rows={shown} columns={columns} rowId={(p) => p} rowLabel={(p) => PERM_META[p]?.label ?? p} groupBy={groupOf} empty="No permissions match." />
    </Card>
  );
}
