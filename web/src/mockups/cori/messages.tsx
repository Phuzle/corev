// One message in Cori's conversation: plain text, the updates digest, a
// prepared run, a skill draft, a clarifying question or a refusal.
import { cn } from "cn";
import {
  AppWindow,
  ArrowRight,
  Ban,
  BookOpen,
  Check,
  CircleCheck,
  EyeOff,
  FileText,
  Gauge,
  GitPullRequest,
  History,
  MessageCircleQuestionMark,
  Send,
  SquarePen,
  Trash2,
  Undo2,
  Workflow,
} from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { marketSkillDetail, type RecentReview, recent } from "../data";
import { HostIcon } from "../kit";
import { useNav } from "../lib/nav";
import { CoriAvatar } from "./parts";
import { answer, type CoriAvatarId, type Message, type RunCard, setDiscarded } from "./store";
import type { Link } from "./thread";

interface Ctx {
  name: string;
  avatar: CoriAvatarId;
  /** Open the New review dialog prefilled from a run card. */
  onOpenRun: (run: RunCard) => void;
  /** Called before following a link out of the panel. */
  onLeave: () => void;
}

export function MessageView({ m, ctx }: { m: Message; ctx: Ctx }) {
  if (m.from === "user") {
    return (
      <li className="flex justify-end">
        <div className="ml-10 min-w-0 rounded-2xl rounded-br-md bg-primary px-3 py-2 text-sm break-words text-primary-foreground">
          <span className="sr-only">You: </span>
          {m.text}
        </div>
      </li>
    );
  }
  return (
    <li className="flex gap-2.5">
      <CoriAvatar avatar={ctx.avatar} size="sm" className="mt-0.5" />
      <div className="min-w-0 flex-1 space-y-2 text-sm">
        <span className="sr-only">{ctx.name}: </span>
        <CoriBody m={m} ctx={ctx} />
      </div>
    </li>
  );
}

function CoriBody({ m, ctx }: { m: Message; ctx: Ctx }) {
  switch (m.kind) {
    case "thinking":
      return (
        <p className="flex items-center gap-2 py-1 text-muted-foreground">
          <Spinner /> {ctx.name} is thinking…
        </p>
      );
    case "text":
      return (
        <>
          <p className="leading-relaxed break-words">{m.text}</p>
          {"link" in m && m.link && <LinkButton link={m.link} ctx={ctx} />}
        </>
      );
    case "updates":
      return <Updates since={m.since} ctx={ctx} />;
    case "run":
      return (
        <>
          <p className="leading-relaxed">{m.text}</p>
          <RunCardView run={m.run} ctx={ctx} />
        </>
      );
    case "draft":
      return (
        <>
          <p className="leading-relaxed">{m.text}</p>
          <DraftCard m={m} ctx={ctx} />
        </>
      );
    case "question":
      return <Question m={m} />;
    case "refusal":
      return (
        <Card size="sm" className="gap-2">
          <CardHeader>
            <CardTitle className="flex items-start gap-2 font-normal">
              <Ban className="mt-0.5 size-4 shrink-0 text-destructive" />
              <span>{m.text}</span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <LinkButton link={m.link} ctx={ctx} />
          </CardContent>
        </Card>
      );
  }
}

/** Where a link goes decides its icon. */
const linkIcon: Record<string, typeof ArrowRight> = {
  review: GitPullRequest,
  "skill-editor": SquarePen,
  "skill-update": BookOpen,
};

function LinkButton({ link, ctx }: { link: Link; ctx: Ctx }) {
  const { href } = useNav();
  const Icon = linkIcon[link.to] ?? ArrowRight;
  return (
    <Button variant="outline" size="sm" asChild>
      <a href={href(link.to, link.params)} onClick={ctx.onLeave}>
        <Icon /> {link.label}
      </a>
    </Button>
  );
}

// ── updates since you were last here ───────────────────────────────────────

const finishedIds = ["rv_7d10", "rv_6b02", "rv_5f9e"];

const statusBadge: Partial<Record<RecentReview["status"], { label: string; icon: typeof Check; className: string }>> = {
  posted: { label: "Posted", icon: Check, className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" },
  "ready to post": { label: "Ready to post", icon: Send, className: "bg-sky-500/15 text-sky-700 dark:text-sky-400" },
  "post blocked": { label: "Post blocked", icon: Ban, className: "bg-destructive/10 text-destructive" },
};

function Updates({ since, ctx }: { since: string; ctx: Ctx }) {
  const { href } = useNav();
  const finished = recent.filter((r) => finishedIds.includes(r.id));
  const blocked = recent.filter((r) => r.status === "post blocked");
  const [latest, installed] = marketSkillDetail.versions;
  return (
    <Card size="sm" className="gap-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <History className="size-4 shrink-0 text-muted-foreground" /> Updates since you were last here
        </CardTitle>
        <CardDescription className="text-xs">Since {since}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <UpdateGroup icon={<CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" />} title={`${finished.length} ${finished.length === 1 ? "review" : "reviews"} finished`}>
          {finished.map((r) => (
            <ReviewLink key={r.id} r={r} href={href("review")} onClick={ctx.onLeave} />
          ))}
        </UpdateGroup>
        <UpdateGroup icon={<Ban className="size-4 text-destructive" />} title={`${blocked.length} ${blocked.length === 1 ? "post" : "posts"} blocked by a policy`}>
          {blocked.map((r) => (
            <ReviewLink key={r.id} r={r} href={href("review")} onClick={ctx.onLeave} note="A critical finding needs a Maintainer to approve it." />
          ))}
        </UpdateGroup>
        <UpdateGroup icon={<BookOpen className="size-4 text-muted-foreground" />} title="1 marketplace skill update">
          <a href={href("skill-update")} onClick={ctx.onLeave} className="-mx-1.5 flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-mono text-xs">webhook-delivery {latest.version}</span>
              <span className="block truncate text-xs text-muted-foreground">You have {installed.version}. {latest.notes}</span>
            </span>
            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" />
          </a>
        </UpdateGroup>
      </CardContent>
    </Card>
  );
}

function UpdateGroup({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="flex items-center gap-2 text-xs font-medium">
        {icon}
        {title}
      </h3>
      <div className="pl-6">{children}</div>
    </section>
  );
}

function ReviewLink({ r, href, onClick, note }: { r: RecentReview; href: string; onClick: () => void; note?: string }) {
  const s = statusBadge[r.status];
  return (
    <a href={href} onClick={onClick} className="-mx-1.5 flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
      <HostIcon host={r.host} className="size-3.5" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-xs">
          {r.repo}
          {r.ref}
        </span>
        <span className="block truncate text-xs text-muted-foreground">{note ?? r.title}</span>
      </span>
      {s && (
        <Badge className={cn("shrink-0", s.className)}>
          <s.icon /> {s.label}
        </Badge>
      )}
    </a>
  );
}

// ── a run, prepared ────────────────────────────────────────────────────────

function RunCardView({ run, ctx }: { run: RunCard; ctx: Ctx }) {
  const rows: { k: string; icon: typeof Workflow; v: ReactNode }[] = [
    { k: "Group", icon: Workflow, v: run.group },
    { k: "Effort", icon: Gauge, v: <span className="capitalize">{run.effort}</span> },
    { k: "After", icon: run.mode === "review-only" ? EyeOff : Send, v: run.mode === "review-only" ? "Review only: nothing posted" : "Post after you approve" },
  ];
  return (
    <Card size="sm" className="gap-3">
      <CardHeader>
        <CardDescription className="flex items-center gap-1.5 text-xs">
          <GitPullRequest className="size-3.5" /> New review, ready to check
        </CardDescription>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <HostIcon host={run.host} tone="color" />
          <span className="truncate font-mono">{run.change}</span>
        </CardTitle>
        <p className="truncate text-xs text-muted-foreground">{run.title}</p>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
          {rows.map((r) => (
            <div key={r.k} className="col-span-2 grid grid-cols-subgrid items-center">
              <dt className="text-muted-foreground">{r.k}</dt>
              <dd className="flex min-w-0 items-center gap-1.5 font-medium">
                <r.icon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{r.v}</span>
              </dd>
            </div>
          ))}
          <div className="col-span-2 grid grid-cols-subgrid items-center">
            <dt className="text-muted-foreground">Estimate</dt>
            <dd className="truncate font-mono">{run.estimate}</dd>
          </div>
        </dl>
      </CardContent>
      <CardFooter className="flex-col items-stretch gap-2 sm:flex-row sm:items-center">
        <Button size="sm" onClick={() => ctx.onOpenRun(run)}>
          <AppWindow /> Open run dialog
        </Button>
        <span className="text-xs text-muted-foreground">You press Start there. {ctx.name} never starts a run.</span>
      </CardFooter>
    </Card>
  );
}

// ── a skill draft ──────────────────────────────────────────────────────────

function DraftCard({ m, ctx }: { m: Extract<Message, { kind: "draft" }>; ctx: Ctx }) {
  const { href } = useNav();
  if (m.discarded) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
        <Trash2 className="size-3.5" /> Draft <span className="font-mono">{m.draft.name}</span> discarded.
        <Button variant="link" size="xs" className="h-auto px-0" onClick={() => setDiscarded(m.id, false)}>
          <Undo2 /> Undo
        </Button>
      </div>
    );
  }
  return (
    <Card size="sm" className="gap-3">
      <CardHeader>
        <CardTitle className="flex min-w-0 flex-wrap items-center gap-2">
          <BookOpen className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono">{m.draft.name}</span>
          <Badge variant="outline" className="text-muted-foreground">
            <SquarePen /> Draft · not saved
          </Badge>
        </CardTitle>
        <CardDescription className="text-xs">{m.draft.description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-1">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <FileText className="size-3.5" /> SKILL.md
        </div>
        <pre className="max-h-48 overflow-auto rounded-lg bg-muted p-2.5 font-mono text-xs leading-relaxed">{m.draft.excerpt}</pre>
      </CardContent>
      <CardFooter className="flex-wrap gap-2">
        <Button size="sm" asChild>
          <a href={href("skill-editor", { draft: m.draft.name })} onClick={ctx.onLeave}>
            <SquarePen /> Open in skill editor
          </a>
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setDiscarded(m.id, true)}>
          <Trash2 /> Discard
        </Button>
      </CardFooter>
    </Card>
  );
}

// ── a clarifying question ──────────────────────────────────────────────────

function Question({ m }: { m: Extract<Message, { kind: "question" }> }) {
  return (
    <Card size="sm" className="gap-3">
      <CardHeader>
        <CardTitle className="flex items-start gap-2">
          <MessageCircleQuestionMark className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>{m.text}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2" role="group" aria-label={m.text}>
        {m.choices.map((c) => {
          const picked = m.answer === c;
          return (
            <Button key={c} size="sm" variant={picked ? "secondary" : "outline"} disabled={!!m.answer && !picked} aria-pressed={picked} onClick={() => answer(m.id, c)} className={cn(picked && "pointer-events-none")}>
              {picked ? <Check /> : <ArrowRight />}
              <span className={cn(c.includes("/") && "font-mono")}>{c}</span>
            </Button>
          );
        })}
      </CardContent>
    </Card>
  );
}
