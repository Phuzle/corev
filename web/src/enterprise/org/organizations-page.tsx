import type { OrgSummary } from "@shared/orgs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Building2, Crown, FilterX, MoreHorizontal, Pencil, Plus, Search, SearchX, Server, Trash2, UserCheck, Users, UsersRound, UserX } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { SortSelect } from "@/components/data/collection";
import { type Column, DataTable, type SortState } from "@/components/data/data-table";
import { type FilterOption, MultiSelectFilter } from "@/components/data/multi-select-filter";
import { countBy, sortRows, useClearUrl, useUrlList } from "@/components/data/use-collection";
import { useViewMode } from "@/components/data/use-view-mode";
import { CardGrid, ViewToggle } from "@/components/data/view-toggle";
import { Monogram, PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { fmtDate, personOption, useWs } from "./lib";

// Organizations (plan §6), for instance admins: every org on this instance with its
// members, teams and Owners. Create one with a first Owner, rename, or delete it (the
// name typed to confirm; its worker stops and its data goes). No bulk delete: each delete
// needs that org's own name typed, so rows have no checkboxes.

const KEY = ["instance", "orgs"];

const monogram = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

export default function OrganizationsPage() {
  const ws = useWs();
  const meta = useMeta();
  const admin = !!meta?.me?.instance_admin;
  const qc = useQueryClient();
  const orgs = useQuery({ queryKey: KEY, queryFn: () => api<OrgSummary[]>("/api/instance/orgs"), enabled: admin });
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<OrgSummary | null>(null);
  const [deleting, setDeleting] = useState<OrgSummary | null>(null);
  const mine = new Set(meta?.workspaces.map((w) => w.id));
  const [q, setQ] = useState("");
  const [ownerF, setOwnerF] = useUrlList("owner");
  const [memberF, setMemberF] = useUrlList("member");
  const clearUrl = useClearUrl();
  const [view, setView] = useViewMode("instance-orgs", "table");
  const [sort, setSort] = useState<SortState | null>({ id: "name", dir: "asc" });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: KEY });
    void qc.invalidateQueries({ queryKey: ["meta"] });
  };

  if (meta && !admin) {
    return (
      <>
        <PageHeader title="Organizations" />
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Server />
            </EmptyMedia>
            <EmptyTitle>For instance admins</EmptyTitle>
            <EmptyDescription>Only the people who run this corev server can see and manage every organization.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </>
    );
  }

  const all = orgs.data ?? [];
  const t = q.trim().toLowerCase();
  const memberOf = (o: OrgSummary) => (mine.has(o.id) ? "yes" : "no");
  const shown = all.filter(
    (o) =>
      (!ownerF.length || o.owners.some((p) => ownerF.includes(p.id)) || (ownerF.includes("none") && o.owners.length === 0)) &&
      (!memberF.length || memberF.includes(memberOf(o))) &&
      (!t || o.name.toLowerCase().includes(t) || o.id.toLowerCase().includes(t)),
  );
  const filtered = !!(t || ownerF.length || memberF.length);
  const resetFilters = () => {
    setQ("");
    clearUrl(["owner", "member"]);
  };
  const ownerCount = countBy(all, (o) => (o.owners.length ? o.owners.map((p) => p.id) : "none"));
  const ownerOpts: FilterOption[] = [
    ...[...new Map(all.flatMap((o) => o.owners).map((p) => [p.id, p])).values()].map((p) => personOption(p, ownerCount.get(p.id))),
    ...(ownerCount.has("none") ? [{ value: "none", label: "No owner", icon: <UserX />, count: ownerCount.get("none") }] : []),
  ];
  const memberCount = countBy(all, memberOf);
  const memberOpts: FilterOption[] = [
    { value: "yes", label: "You're a member", icon: <UserCheck />, count: memberCount.get("yes") ?? 0 },
    { value: "no", label: "Not a member", icon: <UserX />, count: memberCount.get("no") ?? 0 },
  ];

  const name = (o: OrgSummary) => (
    <div className="flex min-w-0 items-center gap-2.5">
      <Monogram text={monogram(o.name)} />
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          {mine.has(o.id) ? (
            <Link to="/w/$ws" params={{ ws: o.id }} className="truncate font-medium hover:underline">
              {o.name}
            </Link>
          ) : (
            <span className="truncate font-medium">{o.name}</span>
          )}
          {o.id === ws && (
            <Badge variant="secondary" className="shrink-0">
              current
            </Badge>
          )}
        </div>
        <div className="truncate font-mono text-xs text-muted-foreground">{o.id}</div>
      </div>
    </div>
  );
  const owners = (o: OrgSummary) => (
    <div className="flex flex-wrap gap-1">
      {o.owners.map((p) => (
        <Badge key={p.id} variant="outline" className="max-w-full">
          <Crown /> <span className="truncate">{p.email}</span>
        </Badge>
      ))}
      {o.owners.length === 0 && <span className="text-xs text-muted-foreground">No owner</span>}
    </div>
  );
  const menu = (o: OrgSummary) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${o.name}`}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuLabel className="truncate text-xs text-muted-foreground">{o.name}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => setRenaming(o)}>
          <Pencil /> Rename
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(o)}>
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const count = (Icon: typeof Users, n: number) => (
    <span className="inline-flex items-center gap-1.5 tabular-nums">
      <Icon className="size-4 text-muted-foreground" /> {n}
    </span>
  );

  const columns: Column<OrgSummary>[] = [
    { id: "name", header: "Organization", sortValue: (o) => o.name, className: "w-full max-w-0", cell: name },
    { id: "members", header: "Members", sortValue: (o) => o.members, cell: (o) => count(Users, o.members) },
    { id: "teams", header: "Teams", hideBelow: "@xl", sortValue: (o) => o.teams, cell: (o) => count(UsersRound, o.teams) },
    { id: "owners", header: "Owners", hideBelow: "@3xl", sortValue: (o) => o.owners[0]?.email ?? null, className: "max-w-56", cell: owners },
    { id: "created", header: "Created", hideBelow: "@2xl", sortValue: (o) => -o.created_at, className: "text-muted-foreground", cell: (o) => fmtDate(o.created_at) },
    { id: "menu", header: <span className="sr-only">Actions</span>, align: "right", cell: menu },
  ];

  return (
    <>
      <PageHeader
        title="Organizations"
        description="Every organization on this corev server. Each has its own members, data, keys and worker."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus /> New organization
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-full sm:w-64">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search name or id" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search organizations" />
        </InputGroup>
        <MultiSelectFilter label="Owner" icon={Crown} options={ownerOpts} value={ownerF} onChange={setOwnerF} />
        <MultiSelectFilter label="Membership" icon={UserCheck} options={memberOpts} value={memberF} onChange={setMemberF} />
        {filtered && (
          <Button size="sm" variant="ghost" className="h-8" onClick={resetFilters}>
            Reset
          </Button>
        )}
        <div className="flex items-center gap-2 sm:ml-auto">
          {orgs.data && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {shown.length} of {all.length}
            </span>
          )}
          {view === "cards" && <SortSelect columns={columns} sort={sort} onSortChange={setSort} />}
          <ViewToggle value={view} onChange={setView} />
        </div>
      </div>

      {orgs.error ? (
        <LoadError what="organizations" error={orgs.error} onRetry={() => void orgs.refetch()} />
      ) : !orgs.data ? (
        <RowsSkeleton rows={3} />
      ) : all.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Building2 />
              </EmptyMedia>
              <EmptyTitle>No organizations</EmptyTitle>
              <EmptyDescription>Create one and pick its first Owner.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      ) : shown.length === 0 ? (
        <Card>
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchX />
              </EmptyMedia>
              <EmptyTitle>No organizations match</EmptyTitle>
              <EmptyDescription>Try another name, owner or membership.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" size="sm" onClick={resetFilters}>
                <FilterX /> Clear filters
              </Button>
            </EmptyContent>
          </Empty>
        </Card>
      ) : view === "table" ? (
        <Card className="gap-0 py-0">
          <DataTable label="Organizations" rows={shown} columns={columns} rowId={(o) => o.id} rowLabel={(o) => o.name} sort={sort} onSortChange={setSort} />
        </Card>
      ) : (
        <CardGrid>
          {sortRows(shown, columns, sort).map((o) => (
            <Card key={o.id} size="sm" className="min-w-0">
              <CardHeader>
                <CardTitle className="min-w-0">{name(o)}</CardTitle>
                <CardAction>{menu(o)}</CardAction>
              </CardHeader>
              <CardContent className="flex flex-col gap-3 text-sm">
                {owners(o)}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  {count(Users, o.members)}
                  {count(UsersRound, o.teams)}
                  <span className="ml-auto">Created {fmtDate(o.created_at)}</span>
                </div>
              </CardContent>
            </Card>
          ))}
        </CardGrid>
      )}

      <CreateDialog open={creating} onOpenChange={setCreating} myEmail={meta?.me?.email ?? ""} onDone={refresh} />
      {renaming && <RenameDialog org={renaming} onClose={() => setRenaming(null)} onDone={refresh} />}
      {deleting && <DeleteDialog org={deleting} onClose={() => setDeleting(null)} onDone={refresh} />}
    </>
  );
}

function CreateDialog({ open, onOpenChange, myEmail, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; myEmail: string; onDone: () => void }) {
  const [name, setName] = useState("");
  const [owner, setOwner] = useState("");
  const create = useMutation({
    mutationFn: () => api<OrgSummary>("/api/instance/orgs", { method: "POST", body: { name, ...(owner.trim() ? { owner_email: owner.trim() } : {}) } }),
    onSuccess: (o) => {
      toast.success(`Created ${o.name}`, { description: `${o.owners[0]?.email ?? "You"} is its Owner.` });
      onDone();
      onOpenChange(false);
      setName("");
      setOwner("");
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New organization</DialogTitle>
          <DialogDescription>It gets its own members, data, encryption key and worker.</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="org-new-name">Name</FieldLabel>
            <Input id="org-new-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Inc." maxLength={40} />
          </Field>
          <Field>
            <FieldLabel htmlFor="org-new-owner">First Owner's email</FieldLabel>
            <Input id="org-new-owner" type="email" value={owner} onChange={(e) => setOwner(e.target.value)} placeholder={myEmail || "owner@acme.dev"} />
            <FieldDescription>Leave empty to own it yourself. Someone who hasn't signed in yet becomes Owner when they first sign in with this address.</FieldDescription>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button onClick={() => create.mutate()} disabled={create.isPending || !name.trim()}>
            {create.isPending ? <Spinner /> : <Plus />} Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RenameDialog({ org, onClose, onDone }: { org: OrgSummary; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(org.name);
  const save = useMutation({
    mutationFn: () => api<OrgSummary>(`/api/instance/orgs/${encodeURIComponent(org.id)}`, { method: "PATCH", body: { name } }),
    onSuccess: (o) => {
      toast.success(`Renamed to ${o.name}`);
      onDone();
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Rename {org.name}</DialogTitle>
          <DialogDescription>Its id ({org.id}) and links stay the same.</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="org-rename">Name</FieldLabel>
          <Input id="org-rename" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </Field>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button onClick={() => save.mutate()} disabled={save.isPending || !name.trim() || name === org.name}>
            {save.isPending ? <Spinner /> : <Pencil />} Rename
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ org, onClose, onDone }: { org: OrgSummary; onClose: () => void; onDone: () => void }) {
  const [typed, setTyped] = useState("");
  const del = useMutation({
    mutationFn: () => api(`/api/instance/orgs/${encodeURIComponent(org.id)}`, { method: "DELETE", body: { confirm: typed } }),
    onSuccess: () => {
      toast.success(`Deleted ${org.name}`);
      onDone();
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {org.name}?</DialogTitle>
          <DialogDescription>
            Its worker stops, and its reviews, memory, connectors, secrets, teams, invites and tokens are deleted for good. Its {org.members} {org.members === 1 ? "member loses" : "members lose"} access. This can't be undone.
          </DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="org-delete">
            Type <span className="font-mono">{org.name}</span> to confirm
          </FieldLabel>
          <Input id="org-delete" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </Field>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button variant="destructive" onClick={() => del.mutate()} disabled={del.isPending || typed !== org.name}>
            {del.isPending ? <Spinner /> : <Trash2 />} Delete organization
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
