import type { OrgSummary } from "@shared/orgs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Building2, Crown, MoreHorizontal, Pencil, Plus, Server, Trash2, Users, UsersRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useMeta } from "@/app/meta";
import { Monogram, PageHeader } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { api } from "@/lib/client";
import { LoadError, RowsSkeleton } from "@/pages/governance/lib";
import { fmtDate, useWs } from "./lib";

// Organizations (plan §6), for instance admins: every org on this instance with its
// members, teams and Owners. Create one with a first Owner, rename, or delete it (the
// name typed to confirm; its worker stops and its data goes).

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

      {orgs.error ? (
        <LoadError what="organizations" error={orgs.error} onRetry={() => void orgs.refetch()} />
      ) : !orgs.data ? (
        <RowsSkeleton rows={3} />
      ) : (
        <Card className="min-w-0 py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Organization</TableHead>
                <TableHead>Members</TableHead>
                <TableHead className="hidden sm:table-cell">Teams</TableHead>
                <TableHead className="hidden md:table-cell">Owners</TableHead>
                <TableHead className="hidden lg:table-cell">Created</TableHead>
                <TableHead className="w-10 pr-4">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orgs.data.map((o) => (
                <TableRow key={o.id}>
                  <TableCell className="max-w-48 pl-4 sm:max-w-72">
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
                  </TableCell>
                  <TableCell className="tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                      <Users className="size-4 text-muted-foreground" /> {o.members}
                    </span>
                  </TableCell>
                  <TableCell className="hidden tabular-nums sm:table-cell">
                    <span className="inline-flex items-center gap-1.5">
                      <UsersRound className="size-4 text-muted-foreground" /> {o.teams}
                    </span>
                  </TableCell>
                  <TableCell className="hidden max-w-56 md:table-cell">
                    <div className="flex flex-wrap gap-1">
                      {o.owners.map((p) => (
                        <Badge key={p.id} variant="outline" className="max-w-full">
                          <Crown /> <span className="truncate">{p.email}</span>
                        </Badge>
                      ))}
                      {o.owners.length === 0 && <span className="text-xs text-muted-foreground">No owner</span>}
                    </div>
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground lg:table-cell">{fmtDate(o.created_at)}</TableCell>
                  <TableCell className="pr-4 text-right">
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
                  </TableCell>
                </TableRow>
              ))}
              {orgs.data.length === 0 && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={6}>
                    <Empty className="py-10">
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <Building2 />
                        </EmptyMedia>
                        <EmptyTitle>No organizations</EmptyTitle>
                        <EmptyDescription>Create one and pick its first Owner.</EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Card>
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
