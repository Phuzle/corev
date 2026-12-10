// memory-proposals: entries corev suggests, waiting for someone to Approve, Edit (then approve) or Dismiss.
// Enterprise: ?role=editor can edit but not approve; ?role=viewer can only look.
import { Brain, Check, Eye, GitPullRequest, Inbox, Lock, MessageSquare, Pencil, ScanSearch, ShieldCheck, UsersRound, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Edition } from "../data";
import { Code, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { memEntries, type MemProposal, memProposals, memTabs, type ProposalFrom } from "./data";
import { EntryForm, Facets } from "./entry";
import { Inline, MemoryMarkdown, ScopeIcon, TabIcon } from "./parts";
import { type MemPerms, namesWith, orList, roleParams, useMemoryPerms } from "./perms";
import { type EntryDraft, estimateTokens, fmtTokens, fromMeta, scopeById, scopesFor, tabById } from "./lib";

type FilterId = "all" | ProposalFrom;

/** Tokens already stored in a scope (from the fake data). */
const scopeUsed = (scope: string) => memEntries.filter((e) => e.scope === scope).reduce((n, e) => n + e.tokens, 0);

/** Why a proposal can't go into a scope right now, if it can't. */
function fullReason(scopeId: string, tokens: number) {
  const s = scopeById(scopeId);
  if (!s) return undefined;
  const used = scopeUsed(scopeId);
  if (used + tokens <= s.limit) return undefined;
  return `${s.name} memory is full (${fmtTokens(used)} of ${fmtTokens(s.limit)} tokens). Make room there, or use Edit to send it to another scope or tab.`;
}

export function ProposalsInbox() {
  const { edition, href } = useNav();
  const perms = useMemoryPerms();
  const [items, setItems] = useState<MemProposal[]>(() => memProposals.filter((p) => scopeById(p.scope)?.editions.includes(edition)));
  const [filter, setFilter] = useState<FilterId>("all");
  const [editing, setEditing] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);

  const counts = (Object.keys(fromMeta) as ProposalFrom[]).map((k) => ({ id: k, n: items.filter((p) => p.from === k).length }));
  const visible = items.filter((p) => filter === "all" || p.from === filter);
  const backHref = perms.role && perms.role !== "admin" ? href("memory-viewonly", roleParams(perms)) : href("memory");
  const auditNote = edition === "enterprise" ? " Logged in the audit log." : "";

  const remove = (id: string) => {
    setItems((list) => list.filter((p) => p.id !== id));
    if (editing === id) setEditing(null);
  };

  const approve = (p: MemProposal, d?: EntryDraft) => {
    const scope = scopeById(d?.scope ?? p.scope);
    const tab = tabById(d?.tab ?? p.tab);
    remove(p.id);
    toast.success(`${d ? "Edited and added" : "Added"} to ${scope?.name} › ${tab?.name}`, { description: `Reviews use it from the next run.${auditNote}` });
  };

  const saveOnly = (p: MemProposal, d: EntryDraft) => {
    setItems((list) =>
      list.map((x) =>
        x.id === p.id
          ? { ...x, scope: d.scope, tab: d.tab, title: d.title.trim(), body: d.body, paths: d.paths, languages: d.languages, tags: d.tags, tokens: estimateTokens(d.body) }
          : x,
      ),
    );
    setEditing(null);
    toast.success("Saved your changes on the proposal", { description: `${orList(namesWith("memory.approve"))} can approve it.${auditNote}` });
  };

  const dismiss = (p: MemProposal) => {
    const index = items.findIndex((x) => x.id === p.id);
    remove(p.id);
    toast.success(`Dismissed ${p.title.replace(/`/g, "")}`, {
      description:
        p.from === "rejected" || p.from === "accepted"
          ? "corev won't propose it again unless more findings like these come up."
          : p.from === "profile"
            ? "corev won't propose it again until the repo profile changes."
            : "corev won't propose it again from that chat.",
      action: {
        label: "Undo",
        onClick: () =>
          setItems((list) => {
            if (list.some((x) => x.id === p.id)) return list;
            const next = [...list];
            next.splice(Math.min(index, next.length), 0, p);
            return next;
          }),
      },
    });
  };

  return (
    <>
      <PageHeader
        title="Memory proposals"
        description="Entries corev suggests from what people do in reviews. Nothing goes into memory until someone approves it."
        actions={
          <Button variant="outline" asChild>
            <a href={backHref}>
              <Brain /> Memory
            </a>
          </Button>
        }
      />

      <div className="space-y-4">
        <Alert>
          <ShieldCheck />
          <AlertTitle>Pull request content can never write memory</AlertTitle>
          <AlertDescription>
            Proposals only come from things people do in corev: rejecting or accepting findings, a repo's profile and Cori chats. Text in a pull request, its diff or its comments can't create or change an entry, so a
            pull request can't plant instructions for the next review.
          </AlertDescription>
        </Alert>

        <InboxPermissions perms={perms} edition={edition} />

        {edition === "personal" ? (
          <Card size="sm">
            <CardContent className="flex items-start gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                <Label htmlFor="mem-auto-accept">Accept proposals automatically</Label>
                <p className="text-xs text-muted-foreground">
                  {auto
                    ? "On: corev adds proposals straight away. You can still edit or delete them in memory, and each one says where it came from."
                    : "Off: every proposal waits here for you."}
                </p>
              </div>
              <Switch
                id="mem-auto-accept"
                checked={auto}
                onCheckedChange={(v) => {
                  setAuto(v);
                  toast.info(v ? "Proposals are accepted automatically" : "Proposals wait for you again", { description: v ? "The ones already here stay until you decide." : undefined });
                }}
              />
            </CardContent>
          </Card>
        ) : (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <UsersRound className="size-3.5 shrink-0" aria-hidden /> Every proposal needs someone with <Code>memory.approve</Code>: {orList(namesWith("memory.approve"))}.
          </p>
        )}

        {items.length > 0 && (
          <ToggleGroup type="single" variant="outline" size="sm" value={filter} onValueChange={(v) => v && setFilter(v as FilterId)} className="flex-wrap" aria-label="Show proposals from">
            <ToggleGroupItem value="all">
              <Inbox /> All {items.length}
            </ToggleGroupItem>
            {counts.map(({ id, n }) => {
              const Icon = fromMeta[id].icon;
              return (
                <ToggleGroupItem key={id} value={id} disabled={n === 0}>
                  <Icon /> {fromMeta[id].label} {n}
                </ToggleGroupItem>
              );
            })}
          </ToggleGroup>
        )}

        {visible.map((p) => (
          <ProposalCard
            key={p.id}
            p={p}
            perms={perms}
            edition={edition}
            editing={editing === p.id}
            onEdit={() => setEditing(p.id)}
            onCancel={() => setEditing(null)}
            onApprove={(d) => approve(p, d)}
            onSave={(d) => saveOnly(p, d)}
            onDismiss={() => dismiss(p)}
          />
        ))}

        {items.length === 0 && (
          <Empty className="border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Inbox />
              </EmptyMedia>
              <EmptyTitle>No proposals waiting</EmptyTitle>
              <EmptyDescription>
                corev proposes an entry when people keep rejecting or accepting the same kind of finding, when a repo profile is detected, and when you ask Cori to remember something.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" asChild>
                <a href={backHref}>
                  <Brain /> Back to memory
                </a>
              </Button>
            </EmptyContent>
          </Empty>
        )}

        {items.length > 0 && visible.length === 0 && <p className="rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground">Nothing from {fromMeta[filter as ProposalFrom].label.toLowerCase()} right now.</p>}
      </div>
    </>
  );
}

function InboxPermissions({ perms, edition }: { perms: MemPerms; edition: Edition }) {
  if (edition === "personal" || perms.approve) return null;
  return (
    <Alert>
      {perms.manage ? <Pencil /> : <Eye />}
      <AlertTitle>{perms.manage ? "Only admins can approve" : "View only"}</AlertTitle>
      <AlertDescription>
        Signed in as {perms.persona?.name} ({perms.persona?.role}).{" "}
        {perms.manage ? "You can edit a proposal so it's ready, but approving or dismissing it needs " : "Acting on proposals needs "}
        <Code>memory.approve</Code>: {orList(namesWith("memory.approve"))}.
      </AlertDescription>
    </Alert>
  );
}

const evidenceIcon = { review: GitPullRequest, cori: MessageSquare, "repo-setup": ScanSearch } as Record<string, typeof GitPullRequest>;

function ProposalCard({
  p,
  perms,
  edition,
  editing,
  onEdit,
  onCancel,
  onApprove,
  onSave,
  onDismiss,
}: {
  p: MemProposal;
  perms: MemPerms;
  edition: Edition;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onApprove: (d?: EntryDraft) => void;
  onSave: (d: EntryDraft) => void;
  onDismiss: () => void;
}) {
  const { href } = useNav();
  const scope = scopeById(p.scope);
  const tab = tabById(p.tab);
  const From = fromMeta[p.from].icon;
  const blocked = fullReason(p.scope, p.tokens);
  const draft: EntryDraft = { scope: p.scope, tab: p.tab, title: p.title, body: p.body, paths: p.paths, languages: p.languages, tags: p.tags, reviewBy: "" };

  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription className="flex items-start gap-2 text-xs">
          <From className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0">
            <span className="font-medium text-foreground">{fromMeta[p.from].label}</span> · <Inline text={p.origin[edition]} />
          </span>
        </CardDescription>
        <CardTitle className="min-w-0 break-words">
          <Inline text={p.title} />
        </CardTitle>
        <CardAction>
          <Badge variant="outline" className="font-normal text-muted-foreground">
            {p.when}
          </Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-3">
        {editing ? (
          <EntryForm
            id={`prop-${p.id}`}
            initial={draft}
            tabs={memTabs}
            scopes={scopesFor(edition)}
            showTab
            onSave={(d) => (perms.approve ? onApprove(d) : onSave(d))}
            onCancel={onCancel}
            saveLabel={perms.approve ? "Approve" : "Save changes"}
            saveIcon={perms.approve ? <Check /> : undefined}
            saveDisabled={(d) => (perms.approve ? (d.tab ? fullReason(d.scope, estimateTokens(d.body)) : "Pick a tab.") : undefined)}
            note={
              !perms.approve && (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Lock className="size-3.5 shrink-0" aria-hidden /> Only admins can approve. Your changes stay on the proposal for them.
                </p>
              )
            }
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
              <span>Goes to</span>
              {scope && (
                <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground">
                  <ScopeIcon scope={scope} className="size-3.5" />
                  <span className="truncate">{scope.name}</span>
                  <span className="text-muted-foreground">›</span>
                  {tab && <TabIcon icon={tab.icon} className="size-3.5 shrink-0 text-muted-foreground" />}
                  <span className="truncate">{tab?.name}</span>
                </span>
              )}
              <span className="tabular-nums">{fmtTokens(p.tokens)} tokens</span>
            </div>
            <div className="rounded-lg border bg-muted/30 px-3 py-2.5">
              <MemoryMarkdown body={p.body} />
            </div>
            <Facets paths={p.paths} languages={p.languages} tags={p.tags} />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span className="text-muted-foreground">Based on</span>
              {p.evidence.map((e) => {
                const Icon = evidenceIcon[e.screen] ?? GitPullRequest;
                return (
                  <a key={e.label} href={href(e.screen, e.params)} className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
                    <Icon className="size-3.5 text-muted-foreground" aria-hidden />
                    <span className={e.screen === "review" ? "font-mono" : undefined}>{e.label}</span>
                  </a>
                );
              })}
            </div>
            {blocked && perms.approve && (
              <p className="flex items-start gap-1.5 text-xs text-destructive">
                <X className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {blocked}
              </p>
            )}
          </>
        )}
      </CardContent>

      {!editing && (
        <CardFooter className="flex-wrap gap-2">
          {perms.approve ? (
            <>
              <Button size="sm" onClick={() => onApprove()} disabled={!!blocked}>
                <Check /> Approve
              </Button>
              <Button size="sm" variant="outline" onClick={onEdit}>
                <Pencil /> Edit
              </Button>
              <Button size="sm" variant="ghost" onClick={onDismiss}>
                <X /> Dismiss
              </Button>
            </>
          ) : perms.manage ? (
            <>
              <Button size="sm" variant="outline" onClick={onEdit}>
                <Pencil /> Edit
              </Button>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <Lock className="size-3.5" aria-hidden /> Only admins can approve
              </span>
            </>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Eye className="size-3.5" aria-hidden /> View only. {orList(namesWith("memory.approve"))} can approve it.
            </span>
          )}
        </CardFooter>
      )}
    </Card>
  );
}
