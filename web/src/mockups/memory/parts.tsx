// Small pieces shared by the memory screens, MemoryUsedChip and RunMemorySection.
import { cn } from "cn";
import { Briefcase, Building2, CalendarClock, Code, Database, FileText, FolderGit2, type LucideIcon, TriangleAlert, UserRound, UsersRound } from "lucide-react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import type { Edition } from "../data";
import { Code as InlineCode, HostIcon } from "../kit";
import type { MemEntry, MemScope, ScopeLevel, TabIconId } from "./data";
import { fromMeta, tabIcons, who } from "./lib";

/** Renders `code` and **bold** inside short strings. */
export function Inline({ text }: { text: string }) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("`") && p.endsWith("`") && p.length > 1 ? (
          <InlineCode key={i}>{p.slice(1, -1)}</InlineCode>
        ) : p.startsWith("**") && p.endsWith("**") && p.length > 3 ? (
          <strong key={i} className="font-semibold">
            {p.slice(2, -2)}
          </strong>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

// ── Markdown ──

const md: Components = {
  h1: ({ children }) => <h3 className="mt-3 mb-1.5 text-sm font-semibold first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-3 mb-1.5 text-sm font-semibold first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-3 mb-1 text-sm font-medium first:mt-0">{children}</h4>,
  p: ({ children }) => <p className="my-2 leading-relaxed first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 marker:text-muted-foreground first:mt-0 last:mb-0">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-muted-foreground first:mt-0 last:mb-0">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  a: ({ children, href }) => (
    <a href={href} className="underline underline-offset-4">
      {children}
    </a>
  ),
  blockquote: ({ children }) => <blockquote className="my-2 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>,
  code: ({ children, className }) => <code className={cn("rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] break-words", className)}>{children}</code>,
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-[1em]">{children}</pre>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b bg-muted/50 px-3 py-1.5 text-left font-medium whitespace-nowrap">{children}</th>,
  td: ({ children }) => <td className="border-b px-3 py-1.5 align-top whitespace-nowrap">{children}</td>,
  hr: () => <hr className="my-3" />,
};

export function MemoryMarkdown({ body, className }: { body: string; className?: string }) {
  return (
    <div className={cn("min-w-0 text-sm text-foreground", className)}>
      <Markdown remarkPlugins={[remarkGfm]} components={md}>
        {body}
      </Markdown>
    </div>
  );
}

// ── Icons ──


export function TabIcon({ icon, className }: { icon: TabIconId; className?: string }) {
  const Icon = tabIcons[icon].icon;
  return <Icon className={className} aria-hidden />;
}

const levelIcon: Record<ScopeLevel, LucideIcon> = { workspace: Briefcase, org: Building2, team: UsersRound, repo: FolderGit2 };


/** Repo scopes get their git host's mark; the others a lucide icon. */
export function ScopeIcon({ scope, className }: { scope: MemScope; className?: string }) {
  if (scope.level === "repo" && scope.host) return <HostIcon host={scope.host} className={className} />;
  const Icon = levelIcon[scope.level];
  return <Icon className={cn("size-4 shrink-0 text-muted-foreground", className)} aria-hidden />;
}


export function LangIcon({ name, tone = "mono", className }: { name: string; tone?: "mono" | "color"; className?: string }) {
  return <BrandIcon brand={guessBrand(name)} tone={tone} fallback={/sql/i.test(name) ? Database : Code} className={className} />;
}

export function LangBadge({ name }: { name: string }) {
  return (
    <Badge variant="outline" className="gap-1 font-normal">
      <LangIcon name={name} />
      {name}
    </Badge>
  );
}

// ── Status badges: icon + colour + text ──

export function StaleBadge({ reason }: { reason: "paths" | "unused" }) {
  return (
    <Badge className="gap-1 bg-amber-500/15 text-amber-700 dark:text-amber-400">
      <TriangleAlert />
      {reason === "paths" ? "Stale: paths gone" : "Stale: unused 90+ days"}
    </Badge>
  );
}

export function ReviewDueBadge({ date }: { date: string }) {
  return (
    <Badge className="gap-1 bg-amber-500/15 text-amber-700 dark:text-amber-400">
      <CalendarClock />
      Review was due {date}
    </Badge>
  );
}

/** One line saying where an entry came from. */
export function SourceText({ entry, edition }: { entry: MemEntry; edition: Edition }) {
  const s = entry.source;
  if (s.kind === "file") {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <FileText className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 truncate">
          From <span className="font-mono">{s.path}</span> on {s.ref}
        </span>
      </span>
    );
  }
  if (s.kind === "proposal") {
    const Icon = fromMeta[s.from].icon;
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 truncate">
          Proposed by corev from {fromMeta[s.from].label.toLowerCase()} · approved by {who(s.approvedBy, edition)}
        </span>
      </span>
    );
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <UserRound className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 truncate">
        Written by {who(entry.author, edition)} · {entry.created}
      </span>
    </span>
  );
}
