import type { InstanceUser, InstanceUserIdentity, InstanceUserWrite } from "@shared/orgs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { Ban, Building2, Check, CircleCheck, Copy, FilterX, KeyRound, LifeBuoy, Lock, LogOut, type LucideIcon, Mail, MoreHorizontal, Plug, Power, PowerOff, RotateCw, Search, SearchX, ShieldMinus, ShieldPlus, ShieldUser, TriangleAlert, UserPlus, UserRound, UsersRound } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { initials, metaQuery, useMeta } from "@/app/meta";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { CardCheck, SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows, useBulk, useClearUrl, useSelection, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { BulkBar, CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Code, Monogram, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { ago, api } from "@/lib/client";
import { IconTip } from "@/components/tips";
import { IconAction } from "./icon-action";
import { copy, MemberAvatar, useWs } from "./lib";

// Instance → Users: everyone with an account on this server, across organizations, for instance
// admins. Make or remove an admin, turn an account off or on. The server decides what is allowed
// (src/enterprise/instance/users.ts); the page says why before anyone tries.

const KEY = ["instance", "users"];
const RESET = "corev-enterprise admin reset";

type Action = "admin" | "unadmin" | "off" | "on";
const WRITE: Record<Action, InstanceUserWrite> = { admin: { instance_admin: true }, unadmin: { instance_admin: false }, off: { disabled: true }, on: { disabled: false } };

const nameOf = (u: InstanceUser) => u.name || u.email;
/** Would the action change anything for this person? */
const applies = (u: InstanceUser, a: Action) => (a === "admin" ? !u.instance_admin && !u.disabled : a === "unadmin" ? u.instance_admin : a === "off" ? !u.disabled : u.disabled);
const save = (id: string, a: Action) => api<InstanceUser>(`/api/instance/users/${encodeURIComponent(id)}`, { method: "PUT", body: WRITE[a] });

export default function UsersPage() {
  const meta = useMeta();
  const me = meta?.me;
  const admin = !!me?.instance_admin;
  const users = useQuery({ queryKey: KEY, queryFn: () => api<InstanceUser[]>("/api/instance/users"), enabled: admin });

  if (meta && !admin) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Lock />
          </EmptyMedia>
          <EmptyTitle>Only instance admins can see users</EmptyTitle>
          <EmptyDescription>Members of your organization are under Members.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <>
      <PageHeader title="Users" description="Everyone with an account on this server." actions={<LostAccess />} />
      {users.data && me ? (
        <UserList users={users.data} me={me.id} />
      ) : users.error ? (
        <Alert variant="destructive">
          <TriangleAlert />
          <AlertTitle>Couldn't load users</AlertTitle>
          <AlertDescription>
            <p>{users.error.message}. Nobody's access has changed.</p>
            <Button size="sm" variant="outline" className="mt-3 text-foreground" onClick={() => void users.refetch()}>
              <RotateCw /> Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <Loading />
      )}
    </>
  );
}

function Loading() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading users">
      <Skeleton className="h-8 w-full sm:w-64" />
      <Card className="gap-0 py-0">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-3 border-b p-4 last:border-b-0">
            <Skeleton className="size-8 rounded-full" />
            <Skeleton className="h-4 w-40" />
            <Skeleton className="ml-auto h-4 w-16" />
          </div>
        ))}
      </Card>
    </div>
  );
}

function LostAccess() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline">
          <LifeBuoy /> Lost all admins?
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={16} className="w-80 max-w-[calc(100vw-2rem)] space-y-3">
        <PopoverHeader>
          <PopoverTitle>If nobody can sign in as an admin</PopoverTitle>
          <PopoverDescription>Run this on the server. It prints a link that works once and sets up a new admin.</PopoverDescription>
        </PopoverHeader>
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1 pr-1 pl-3">
          <Code className="min-w-0 flex-1 bg-transparent px-0 text-xs break-words">{RESET}</Code>
          <IconAction label="Copy command" icon={<Copy />} onClick={() => copy(RESET, "Command")} />
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** One icon per sign-in method, with the logins they have there. */
function SignInIcon({ identity, all }: { identity: InstanceUserIdentity; all: InstanceUserIdentity[] }) {
  const logins = all.flatMap((i) => (i.provider === identity.provider && i.login ? [i.login] : []));
  return (
    <IconTip label={[identity.name, logins.join(", ")].filter(Boolean).join(" · ")} className="text-muted-foreground">
      <BrandIcon brand={(identity.brand || undefined) as BrandId | undefined} tone="mono" fallback={identity.provider === "email" ? Mail : KeyRound} className="size-4" />
    </IconTip>
  );
}

function UserList({ users, me }: { users: InstanceUser[]; me: string }) {
  const ws = useWs();
  const qc = useQueryClient();
  const bulk = useBulk(ws);
  const [q, setQ] = useState("");
  const [adminF, setAdminF] = useUrlList("admin");
  const [accountF, setAccountF] = useUrlList("account");
  const [orgF, setOrgF] = useUrlList("org");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("instance-users", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [asking, setAsking] = useState<Asking | null>(null);

  const text = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      users.filter(
        (u) =>
          (!adminF.length || adminF.includes(u.instance_admin ? "yes" : "no")) &&
          (!accountF.length || accountF.includes(u.disabled ? "off" : "on")) &&
          (!orgF.length || (u.orgs.length ? u.orgs.some((o) => orgF.includes(o.id)) : orgF.includes("none"))) &&
          (!text || u.name.toLowerCase().includes(text) || u.email.toLowerCase().includes(text)),
      ),
    [users, adminF, accountF, orgF, text],
  );
  const { selected, setSelected, toggle, clear } = useSelection(shown.map((u) => u.id));
  const picked = shown.filter((u) => selected.has(u.id));
  const filtered = !!(text || adminF.length || accountF.length || orgF.length);
  const reset = () => {
    setQ("");
    clearUrl(["admin", "account", "org"]);
  };

  const lastAdmin = users.filter((u) => u.instance_admin && !u.disabled).length === 1;
  /** Why the server would refuse this. */
  const refused = (u: InstanceUser, action: Action): string | null => {
    const self = u.id === me;
    if (action === "off" && self) return "You can't turn off your own account";
    if ((action === "off" || action === "unadmin") && u.instance_admin && !u.disabled && lastAdmin) return self ? "You're the only admin. Make somebody else one first" : "The last admin has to stay";
    return null;
  };

  const refresh = async (touched: string[]) => {
    // Your own rights may have changed: read them first, so a page you lost doesn't ask again and fail.
    if (touched.includes(me)) {
      await qc.invalidateQueries({ queryKey: metaQuery.queryKey });
      if (!qc.getQueryData(metaQuery.queryKey)?.me?.instance_admin) return;
    }
    void qc.invalidateQueries({ queryKey: KEY });
  };
  const change = useMutation({
    mutationFn: (v: { user: InstanceUser; action: Action }) => save(v.user.id, v.action),
    onSuccess: (_, { user, action }) => {
      const n = nameOf(user);
      toast.success({ admin: `${n} is now an instance admin`, unadmin: `${n} is no longer an instance admin`, off: `Turned off ${n}'s account`, on: `Turned on ${n}'s account` }[action], { description: "Added to the instance log." });
    },
    onError: (e, { user }) => void toast.error(`${nameOf(user)} wasn't changed`, { description: e.message }),
    onSettled: (_, __, { user }) => {
      setAsking(null);
      return refresh([user.id]);
    },
  });
  // Bulk: the same call as the row menu, one per person, without yourself and the ones the server would refuse.
  const able = (action: Action) => picked.filter((u) => applies(u, action) && u.id !== me && !refused(u, action));
  const runBulk = async (action: Action, on: InstanceUser[]) => {
    const done = (n: number) =>
      ({ admin: n === 1 ? "1 person is now an instance admin" : `${n} people are now instance admins`, unadmin: n === 1 ? "1 person is no longer an instance admin" : `${n} people are no longer instance admins`, off: `Turned off ${countOf(n, "account")}`, on: `Turned on ${countOf(n, "account")}` })[action];
    await bulk.run(on, (u) => save(u.id, action), { done, name: nameOf });
    setAsking(null);
    clear();
    await refresh(on.map((u) => u.id));
  };

  const adminN = countBy(users, (u) => (u.instance_admin ? "yes" : "no"));
  const adminOpts: FilterOption[] = [
    { value: "yes", label: "Instance admin", icon: <ShieldUser />, count: adminN.get("yes") ?? 0 },
    { value: "no", label: "Not an admin", icon: <UserRound />, count: adminN.get("no") ?? 0 },
  ];
  const offN = countBy(users, (u) => (u.disabled ? "off" : "on"));
  const accountOpts: FilterOption[] = [
    { value: "on", label: "On", icon: <CircleCheck />, count: offN.get("on") ?? 0 },
    { value: "off", label: "Off", icon: <Ban />, count: offN.get("off") ?? 0 },
  ];
  const orgN = countBy(users, (u) => (u.orgs.length ? u.orgs.map((o) => o.id) : "none"));
  const orgOpts: FilterOption[] = [
    ...[...new Map(users.flatMap((u) => u.orgs).map((o) => [o.id, o])).values()].map((o) => ({ value: o.id, label: o.name, avatar: { initials: initials(o.name) }, count: orgN.get(o.id) ?? 0 })),
    { value: "none", label: "No organization", icon: <Building2 />, count: orgN.get("none") ?? 0 },
  ];

  const who = (u: InstanceUser) => (
    <div className="flex min-w-0 items-center gap-3">
      <MemberAvatar name={u.name} email={u.email} src={u.avatar} className={cn("size-8", u.disabled && "opacity-50")} />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn("truncate font-medium", u.disabled && "text-muted-foreground")}>{nameOf(u)}</span>
          {u.id === me && <span className="shrink-0 text-xs text-muted-foreground">you</span>}
          {u.instance_admin && (
            <IconTip label="Instance admin" className="-my-1">
              <ShieldUser className="size-4 text-primary" />
            </IconTip>
          )}
          {u.disabled && (
            <Badge variant="destructive" className="shrink-0">
              <Ban /> Off
            </Badge>
          )}
        </div>
        <div className="truncate text-xs text-muted-foreground">{u.email}</div>
      </div>
    </div>
  );
  const signins = (u: InstanceUser) =>
    u.identities.length ? (
      <span className="inline-flex">
        {[...new Map(u.identities.map((i) => [i.provider, i])).values()].map((i) => (
          <SignInIcon key={i.provider} identity={i} all={u.identities} />
        ))}
      </span>
    ) : (
      <span className="text-xs text-muted-foreground">Not signed in yet</span>
    );
  const orgMarks = (u: InstanceUser) =>
    u.orgs.length ? (
      <span className="inline-flex flex-wrap gap-1">
        {u.orgs.slice(0, 3).map((o) => (
          <IconTip key={o.id} label={o.name}>
            <Monogram text={initials(o.name)} />
          </IconTip>
        ))}
        {u.orgs.length > 3 && (
          <IconTip label={u.orgs.slice(3).map((o) => o.name).join(", ")}>
            <span className="text-xs text-muted-foreground tabular-nums">+{u.orgs.length - 3}</span>
          </IconTip>
        )}
      </span>
    ) : (
      <span className="text-xs text-muted-foreground">None</span>
    );
  const menu = (u: InstanceUser) => {
    const item = (action: Action, label: string, Icon: LucideIcon, destructive?: boolean) => {
      const why = refused(u, action);
      if (why)
        return (
          <DropdownMenuItem aria-disabled onSelect={(e) => e.preventDefault()} className="cursor-not-allowed items-start text-muted-foreground">
            <Lock className="mt-0.5" />
            <span>
              {label}
              <span className="block text-xs">{why}</span>
            </span>
          </DropdownMenuItem>
        );
      return (
        <DropdownMenuItem variant={destructive ? "destructive" : "default"} onSelect={() => setAsking({ kind: "one", user: u, action })}>
          <Icon /> {label}
        </DropdownMenuItem>
      );
    };
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${nameOf(u)}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {u.instance_admin ? item("unadmin", "Remove admin", ShieldMinus) : !u.disabled && item("admin", "Make instance admin", ShieldPlus)}
          {(u.instance_admin || !u.disabled) && <DropdownMenuSeparator />}
          {u.disabled ? item("on", "Turn on account", Power) : item("off", "Turn off account", PowerOff, true)}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const columns: Column<InstanceUser>[] = [
    { id: "name", header: "User", sortValue: nameOf, className: "w-full max-w-0", cell: who },
    { id: "signin", header: "Signs in with", hideBelow: "@2xl", sortValue: (u) => u.identities.length, cell: signins },
    { id: "orgs", header: "Organizations", hideBelow: "@xl", sortValue: (u) => u.orgs.length, cell: orgMarks },
    { id: "last", header: "Last sign-in", hideBelow: "@3xl", sortValue: (u) => (u.signed_in_at ? -u.signed_in_at : null), className: "text-muted-foreground", cell: (u) => (u.signed_in_at ? ago(u.signed_in_at) : "never") },
    { id: "menu", header: <span className="sr-only">Actions</span>, align: "right", cell: menu },
  ];

  const bulkButton = (action: Action, label: string, Icon: LucideIcon, destructive?: boolean) => {
    const on = able(action);
    if (!on.length) return null;
    return (
      <Button size="sm" variant="outline" className={cn("h-7 rounded-full", destructive && "text-destructive")} disabled={bulk.pending} onClick={() => setAsking({ kind: "many", users: on, skipped: picked.length - on.length, action })}>
        <Icon /> {label}
        {on.length < picked.length ? ` (${on.length})` : ""}
      </Button>
    );
  };
  const anyBulk = (["admin", "unadmin", "off", "on"] as Action[]).some((a) => able(a).length);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput type="search" placeholder="Name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" />
        </InputGroup>
        <MultiSelectFilter label="Admin" icon={ShieldUser} options={adminOpts} value={adminF} onChange={setAdminF} />
        <MultiSelectFilter label="Account" icon={Power} options={accountOpts} value={accountF} onChange={setAccountF} />
        <MultiSelectFilter label="Organization" icon={Building2} options={orgOpts} value={orgF} onChange={setOrgF} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={reset}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground tabular-nums" role="status">
            {shown.length} of {users.length}
          </span>
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {shown.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchX />
            </EmptyMedia>
            <EmptyTitle>No users match</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" size="sm" onClick={reset}>
              <FilterX /> Clear filters
            </Button>
          </EmptyContent>
        </Empty>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Users" rows={shown} columns={columns} rowId={(u) => u.id} rowLabel={nameOf} selected={selected} onSelectedChange={setSelected} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((u) => (
            <Card key={u.id} size="sm" className={cn("min-w-0", selected.has(u.id) && "border-primary ring-1 ring-primary/30")}>
              <CardHeader>
                <div className="flex min-w-0 items-center gap-2.5">
                  <CardCheck checked={selected.has(u.id)} onChange={(on) => toggle(u.id, on)} label={nameOf(u)} />
                  {who(u)}
                </div>
                <CardAction>{menu(u)}</CardAction>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2">
                {signins(u)}
                {orgMarks(u)}
              </CardContent>
              <CardFooter className="text-xs text-muted-foreground">{u.signed_in_at ? `Signed in ${ago(u.signed_in_at)}` : "Never signed in"}</CardFooter>
            </Card>
          ))}
        </CardGrid>
      )}

      {users.length === 1 && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersRound />
            </EmptyMedia>
            <EmptyTitle>It's just you so far</EmptyTitle>
            <EmptyDescription>People show here after they join an organization.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" asChild>
              <Link to="/w/$ws/invites" params={{ ws }}>
                <UserPlus /> Invite people
              </Link>
            </Button>
          </EmptyContent>
        </Empty>
      )}

      <BulkBar count={picked.length} onClear={clear}>
        {bulkButton("admin", "Make admin", ShieldPlus)}
        {bulkButton("unadmin", "Remove admin", ShieldMinus)}
        {bulkButton("on", "Turn on", Power)}
        {bulkButton("off", "Turn off", PowerOff, true)}
        {!anyBulk && <span className="text-xs text-muted-foreground">Your own account isn't changed in bulk</span>}
      </BulkBar>
      <ConfirmAction
        asking={asking}
        pending={change.isPending || bulk.pending}
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          if (asking?.kind === "one") change.mutate(asking);
          else if (asking) void runBulk(asking.action, asking.users);
        }}
      />
    </div>
  );
}

type Asking = { kind: "one"; user: InstanceUser; action: Action } | { kind: "many"; users: InstanceUser[]; skipped: number; action: Action };

const line = (icon: ReactNode, text: string) => ({ icon, text });

/** The question's words, for one person or several. */
function question(a: Asking): { title: string; about: string; confirm: string; lines: { icon: ReactNode; text: string }[] } {
  const users = a.kind === "one" ? [a.user] : a.users;
  const one = a.kind === "one" ? nameOf(a.user) : null;
  const total = (k: "tokens" | "apps") => users.reduce((n, u) => n + u[k], 0);
  switch (a.action) {
    case "admin":
      return {
        title: one ? `Make ${one} an instance admin?` : `Make ${countOf(users.length, "person", "people")} instance admins?`,
        about: "They can change this server for everyone.",
        confirm: "Make admin",
        lines: [line(<UsersRound />, "Manage every user and organization"), line(<Lock />, "Change sign-in, storage and system settings")],
      };
    case "unadmin":
      return { title: one ? `Remove ${one} as an instance admin?` : `Remove ${countOf(users.length, "person", "people")} as instance admins?`, about: "Their roles in each organization don't change.", confirm: "Remove admin", lines: [] };
    case "off":
      return {
        title: one ? `Turn off ${one}'s account?` : `Turn off ${countOf(users.length, "account")}?`,
        about: one ? "You can turn it back on later." : "You can turn them back on later.",
        confirm: "Turn off",
        lines: [
          line(<LogOut />, "They're signed out everywhere now"),
          line(<KeyRound />, total("tokens") ? `${countOf(total("tokens"), "API token")} revoked for good, in every organization` : "They have no API tokens to revoke"),
          ...(total("apps") ? [line(<Plug />, `${countOf(total("apps"), "connected MCP app")} disconnected`)] : []),
          line(<Check />, "They keep their organizations, teams and roles"),
        ],
      };
    case "on":
      return {
        title: one ? `Turn on ${one}'s account?` : `Turn on ${countOf(users.length, "account")}?`,
        about: "They can sign in again with the same access.",
        confirm: "Turn on",
        lines: [
          line(<KeyRound />, "Revoked API tokens stay revoked"),
          ...(users.some((u) => u.instance_admin) ? [line(<ShieldUser />, one ? "They're an instance admin again" : "Those who were instance admins are again")] : []),
        ],
      };
  }
}

function ConfirmAction({ asking, pending, onCancel, onConfirm }: { asking: Asking | null; pending: boolean; onCancel: () => void; onConfirm: () => void }) {
  // Keeps the last question on screen while the dialog closes.
  const [shown, setShown] = useState(asking);
  if (asking && asking !== shown) setShown(asking);
  if (!shown) return null;
  const text = question(shown);
  return (
    <AlertDialog open={!!asking} onOpenChange={(o) => !o && !pending && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{text.title}</AlertDialogTitle>
          <AlertDialogDescription>{text.about}</AlertDialogDescription>
        </AlertDialogHeader>
        {text.lines.length > 0 && (
          <ul className="space-y-3 text-sm">
            {text.lines.map((l) => (
              <li key={l.text} className="flex items-start gap-3 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground">
                {l.icon} {l.text}
              </li>
            ))}
          </ul>
        )}
        {shown.kind === "many" && shown.skipped > 0 && <p className="text-sm text-muted-foreground">{shown.skipped} of the people you selected {shown.skipped === 1 ? "is" : "are"} skipped: this doesn't apply to them, or isn't allowed.</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant={shown.action === "off" ? "destructive" : "default"}
            disabled={pending}
            onClick={(e) => {
              // Stays open until the server answers.
              e.preventDefault();
              onConfirm();
            }}
          >
            {pending && <Spinner />} {text.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
