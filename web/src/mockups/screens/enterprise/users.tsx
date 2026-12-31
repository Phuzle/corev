// Everyone with an account on this server, across organizations. Instance admins only.
import { cn } from "cn";
import { Ban, Building2, Check, CircleCheck, Copy, FilterX, KeyRound, LifeBuoy, type LucideIcon, Lock, LogOut, Mail, MoreHorizontal, Power, PowerOff, Search, SearchX, ShieldMinus, ShieldPlus, ShieldUser, UserPlus, UserRound, UsersRound } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, countOf, sortRows } from "@/components/data/use-collection";
import { joinParam, listParam, useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { currentUser, members, orgs } from "../../data";
import { Code, Monogram, PageHeader, PersonAvatar } from "../../kit";
import { useNav } from "../../lib/nav";
import { IconAction, IconTip, LoadFailed, NoAccess, StateBar, useMockParam } from "../../lib/states";

type Identity = "github" | "gitlab" | "slack" | "oidc" | "email";
interface Account {
  id: string;
  name: string;
  email: string;
  initials: string;
  identities: Identity[];
  orgs: string[];
  lastSignIn: string;
  /** Hours since the last sign-in, for sorting. */
  hours: number;
  admin: boolean;
  off: boolean;
  tokens: number;
}

const identityMeta: Record<Identity, { brand?: BrandId; name: string }> = {
  github: { brand: "github", name: "GitHub" },
  gitlab: { brand: "gitlab", name: "GitLab" },
  slack: { brand: "slack", name: "Slack" },
  oidc: { brand: "okta", name: "Okta (OIDC)" },
  email: { name: "Email link" },
};

const more: Pick<Account, "id" | "name" | "email" | "initials" | "identities" | "lastSignIn">[] = [
  { id: "g1", name: "Tom Becker", email: "tom@globex.example", initials: "TB", identities: ["gitlab"], lastSignIn: "4 h ago" },
  { id: "g2", name: "Aisha Bello", email: "aisha@globex.example", initials: "AB", identities: ["gitlab", "email"], lastSignIn: "6 days ago" },
  { id: "g3", name: "Marta Silva", email: "marta@example.com", initials: "MS", identities: ["email"], lastSignIn: "never" },
];
const hoursOf = (s: string) => {
  if (s === "now") return 0;
  if (s === "never") return 1e6;
  if (s === "yesterday") return 24;
  const n = parseInt(s, 10);
  return s.includes("min") ? n / 60 : s.includes("week") ? n * 168 : s.includes("day") ? n * 24 : n;
};
const accounts: Account[] = [...members.map((m) => ({ id: m.id, name: m.name, email: m.email, initials: m.initials, identities: m.identities, lastSignIn: m.lastActive })), ...more].map((u) => ({
  ...u,
  orgs: u.id === "g3" ? [] : u.id.startsWith("g") ? ["globex"] : u.id === "u1" || u.id === "u2" ? ["acme", "globex"] : ["acme"],
  hours: hoursOf(u.lastSignIn),
  admin: u.id === "u1" || u.id === "u2",
  off: u.id === "u9",
  tokens: ({ u2: 3, u3: 1, u6: 2 } as Record<string, number>)[u.id] ?? 0,
}));

const states = [
  { value: "normal", label: "Normal" },
  { value: "one-admin", label: "Only one admin" },
  { value: "loading", label: "Loading" },
  { value: "empty", label: "Empty" },
  { value: "error", label: "Error" },
  { value: "noaccess", label: "No permission" },
] as const;

type Action = "admin" | "unadmin" | "off" | "on";

const RESET = "corev-enterprise admin reset";

export default function UsersScreen() {
  const state = useMockParam(states);
  return (
    <>
      <StateBar options={states} className="mb-6" />
      {state === "noaccess" ? (
        <NoAccess title="Only instance admins can see users" askable={false}>
          Members of your organization are under Members.
        </NoAccess>
      ) : (
        <>
          <PageHeader title="Users" description="Everyone with an account on this server." actions={<LostAccess />} />
          {state === "loading" ? (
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
          ) : state === "error" ? (
            <LoadFailed title="Couldn't load users">The server didn't answer. Nobody's access has changed.</LoadFailed>
          ) : (
            <UserList key={state} initial={state === "empty" ? accounts.slice(0, 1) : state === "one-admin" ? accounts.map((a) => ({ ...a, admin: a.id === currentUser.id })) : accounts} alone={state === "empty"} />
          )}
        </>
      )}
    </>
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
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] space-y-3">
        <PopoverHeader>
          <PopoverTitle>If nobody can sign in as an admin</PopoverTitle>
          <PopoverDescription>Run this on the server. It prints a link that works once and sets up a new admin.</PopoverDescription>
        </PopoverHeader>
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1 pr-1 pl-3">
          <Code className="min-w-0 flex-1 bg-transparent px-0 text-xs break-words">{RESET}</Code>
          <IconAction
            label="Copy command"
            icon={<Copy />}
            onClick={() => {
              void navigator.clipboard?.writeText(RESET);
              toast.success("Command copied");
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}

function UserList({ initial, alone }: { initial: Account[]; alone: boolean }) {
  const { go, screen, params } = useNav();
  const [users, setUsers] = useState(initial);
  const [q, setQ] = useState("");
  const [view, setView] = useViewMode("instance-users", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });
  const [asking, setAsking] = useState<{ user: Account; action: Action } | null>(null);
  const set = (k: string, v: string[]) => go(screen, { ...params, [k]: joinParam(v) });
  const adminF = listParam(params, "admin");
  const accountF = listParam(params, "account");
  const orgF = listParam(params, "org");

  const lastAdmin = users.filter((u) => u.admin && !u.off).length === 1;
  /** Why the server would refuse this. */
  const refused = (u: Account, action: Action): string | null => {
    const me = u.id === currentUser.id;
    if (action === "off" && me) return "You can't turn off your own account";
    if ((action === "off" || action === "unadmin") && u.admin && !u.off && lastAdmin) return me ? "You're the only admin. Make somebody else one first" : "The last admin has to stay";
    return null;
  };

  const text = q.trim().toLowerCase();
  const shown = users.filter(
    (u) =>
      (!adminF.length || adminF.includes(u.admin ? "yes" : "no")) &&
      (!accountF.length || accountF.includes(u.off ? "off" : "on")) &&
      (!orgF.length || (u.orgs.length ? u.orgs.some((o) => orgF.includes(o)) : orgF.includes("none"))) &&
      (!text || u.name.toLowerCase().includes(text) || u.email.toLowerCase().includes(text)),
  );
  const filtered = !!(text || adminF.length || accountF.length || orgF.length);
  const reset = () => {
    setQ("");
    go(screen, { ...params, admin: "", account: "", org: "" });
  };

  const apply = () => {
    if (!asking) return;
    const { user, action } = asking;
    const change: Partial<Account> = action === "admin" ? { admin: true } : action === "unadmin" ? { admin: false } : action === "off" ? { off: true, tokens: 0 } : { off: false };
    setUsers((all) => all.map((u) => (u.id === user.id ? { ...u, ...change } : u)));
    const done = { admin: `${user.name} is now an instance admin`, unadmin: `${user.name} is no longer an instance admin`, off: `Turned off ${user.name}'s account`, on: `Turned on ${user.name}'s account` }[action];
    toast.success(done, { description: "Added to the instance log." });
    setAsking(null);
  };

  const adminN = countBy(users, (u) => (u.admin ? "yes" : "no"));
  const adminOpts: FilterOption[] = [
    { value: "yes", label: "Instance admin", icon: <ShieldUser />, count: adminN.get("yes") ?? 0 },
    { value: "no", label: "Not an admin", icon: <UserRound />, count: adminN.get("no") ?? 0 },
  ];
  const offN = countBy(users, (u) => (u.off ? "off" : "on"));
  const accountOpts: FilterOption[] = [
    { value: "on", label: "On", icon: <CircleCheck />, count: offN.get("on") ?? 0 },
    { value: "off", label: "Off", icon: <Ban />, count: offN.get("off") ?? 0 },
  ];
  const orgN = countBy(users, (u) => (u.orgs.length ? u.orgs : "none"));
  const orgOpts: FilterOption[] = [...orgs.map((o) => ({ value: o.id, label: o.name, avatar: { initials: o.initials }, count: orgN.get(o.id) ?? 0 })), { value: "none", label: "No organization", icon: <Building2 />, count: orgN.get("none") ?? 0 }];

  const who = (u: Account) => (
    <div className="flex min-w-0 items-center gap-3">
      <PersonAvatar initials={u.initials} className={cn("size-8", u.off && "opacity-50")} />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn("truncate font-medium", u.off && "text-muted-foreground")}>{u.name}</span>
          {u.id === currentUser.id && <span className="shrink-0 text-xs text-muted-foreground">you</span>}
          {u.admin && (
            <IconTip label="Instance admin" className="-my-1">
              <ShieldUser className="size-4 text-primary" />
            </IconTip>
          )}
          {u.off && (
            <Badge variant="destructive" className="shrink-0">
              <Ban /> Off
            </Badge>
          )}
        </div>
        <div className="truncate text-xs text-muted-foreground">{u.email}</div>
      </div>
    </div>
  );
  const signins = (u: Account) => (
    <span className="inline-flex">
      {u.identities.map((i) => (
        <IconTip key={i} label={identityMeta[i].name} className="text-muted-foreground">
          <BrandIcon brand={identityMeta[i].brand} tone="mono" fallback={Mail} className="size-4" />
        </IconTip>
      ))}
    </span>
  );
  const orgMarks = (u: Account) =>
    u.orgs.length ? (
      <span className="inline-flex gap-1">
        {u.orgs.map((id) => {
          const o = orgs.find((x) => x.id === id)!;
          return (
            <IconTip key={id} label={o.name}>
              <Monogram text={o.initials} />
            </IconTip>
          );
        })}
      </span>
    ) : (
      <span className="text-xs text-muted-foreground">None</span>
    );
  const menu = (u: Account) => {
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
        <DropdownMenuItem variant={destructive ? "destructive" : "default"} onSelect={() => setAsking({ user: u, action })}>
          <Icon /> {label}
        </DropdownMenuItem>
      );
    };
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${u.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {u.admin ? item("unadmin", "Remove admin", ShieldMinus) : !u.off && item("admin", "Make instance admin", ShieldPlus)}
          {(u.admin || !u.off) && <DropdownMenuSeparator />}
          {u.off ? item("on", "Turn on account", Power) : item("off", "Turn off account", PowerOff, true)}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const columns: Column<Account>[] = [
    { id: "name", header: "User", sortValue: (u) => u.name, className: "w-full max-w-0", cell: who },
    { id: "signin", header: "Signs in with", hideBelow: "@2xl", sortValue: (u) => u.identities.length, cell: signins },
    { id: "orgs", header: "Organizations", hideBelow: "@xl", sortValue: (u) => u.orgs.length, cell: orgMarks },
    { id: "last", header: "Last sign-in", hideBelow: "@3xl", sortValue: (u) => u.hours, className: "text-muted-foreground", cell: (u) => u.lastSignIn },
    { id: "menu", header: <span className="sr-only">Actions</span>, align: "right", cell: menu },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput type="search" placeholder="Name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users" />
        </InputGroup>
        <MultiSelectFilter label="Admin" icon={ShieldUser} options={adminOpts} value={adminF} onChange={(v) => set("admin", v)} />
        <MultiSelectFilter label="Account" icon={Power} options={accountOpts} value={accountF} onChange={(v) => set("account", v)} />
        <MultiSelectFilter label="Organization" icon={Building2} options={orgOpts} value={orgF} onChange={(v) => set("org", v)} />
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
          <DataTable label="Users" rows={shown} columns={columns} rowId={(u) => u.id} rowLabel={(u) => u.name} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((u) => (
            <Card key={u.id} size="sm">
              <CardHeader>
                {who(u)}
                <CardAction>{menu(u)}</CardAction>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2">
                {signins(u)}
                {orgMarks(u)}
              </CardContent>
              <CardFooter className="text-xs text-muted-foreground">Signed in {u.lastSignIn}</CardFooter>
            </Card>
          ))}
        </CardGrid>
      )}

      {alone && (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersRound />
            </EmptyMedia>
            <EmptyTitle>It's just you so far</EmptyTitle>
            <EmptyDescription>People show here after they join an organization.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" onClick={() => go("invites")}>
              <UserPlus /> Invite people
            </Button>
          </EmptyContent>
        </Empty>
      )}

      <ConfirmAction asking={asking} onCancel={() => setAsking(null)} onConfirm={apply} />
    </div>
  );
}

const line = (icon: ReactNode, text: string) => ({ icon, text });

function ConfirmAction({ asking, onCancel, onConfirm }: { asking: { user: Account; action: Action } | null; onCancel: () => void; onConfirm: () => void }) {
  // Keeps the last question on screen while the dialog closes.
  const [shown, setShown] = useState(asking);
  if (asking && asking !== shown) setShown(asking);
  if (!shown) return null;
  const { user, action } = shown;
  const text = {
    admin: {
      title: `Make ${user.name} an instance admin?`,
      about: "They can change this server for everyone.",
      confirm: "Make admin",
      lines: [line(<UsersRound />, "Manage every user and organization"), line(<Lock />, "Change sign-in, storage and system settings")],
    },
    unadmin: {
      title: `Remove ${user.name} as an instance admin?`,
      about: "Their roles in each organization don't change.",
      confirm: "Remove admin",
      lines: [],
    },
    off: {
      title: `Turn off ${user.name}'s account?`,
      about: "You can turn it back on later.",
      confirm: "Turn off",
      lines: [
        line(<LogOut />, "They're signed out everywhere now"),
        line(<KeyRound />, user.tokens ? `${countOf(user.tokens, "API token")} revoked for good, in every organization` : "They have no API tokens to revoke"),
        line(<Check />, "They keep their organizations, teams and roles"),
      ],
    },
    on: {
      title: `Turn on ${user.name}'s account?`,
      about: "They can sign in again with the same access.",
      confirm: "Turn on",
      lines: [line(<KeyRound />, "Revoked API tokens stay revoked")],
    },
  }[action];
  return (
    <AlertDialog open={!!asking} onOpenChange={(o) => !o && onCancel()}>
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
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant={action === "off" ? "destructive" : "default"} onClick={onConfirm}>
            {text.confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
