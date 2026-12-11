// Small pieces shared by the memory page, its entries and its proposals.
import { cn } from "cn";
import { Briefcase, CalendarClock, Code, Database, Folder, FolderGit2, Tag, TriangleAlert } from "lucide-react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { HostIcon } from "@/components/kit";
import { Badge } from "@/components/ui/badge";
import { languageName, parseScope, type StaleReason, staleText } from "./lib";

// ── Markdown ──
// Bodies can come from imports, so they are data: react-markdown builds elements and shows raw HTML as text,
// its URL filter drops javascript: links, and images are shown as their alt text so a note
// can't make the browser fetch a remote URL.

const md: Components = {
  h1: ({ children }) => <p className="mt-3 mb-1.5 text-sm font-semibold first:mt-0">{children}</p>,
  h2: ({ children }) => <p className="mt-3 mb-1.5 text-sm font-semibold first:mt-0">{children}</p>,
  h3: ({ children }) => <p className="mt-3 mb-1 text-sm font-medium first:mt-0">{children}</p>,
  h4: ({ children }) => <p className="mt-3 mb-1 text-sm font-medium first:mt-0">{children}</p>,
  p: ({ children }) => <p className="my-2 leading-relaxed break-words first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 marker:text-muted-foreground first:mt-0 last:mb-0">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-muted-foreground first:mt-0 last:mb-0">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noreferrer noopener" className="break-all underline underline-offset-4">
      {children}
    </a>
  ),
  img: ({ alt }) => <span className="text-muted-foreground">[image{alt ? `: ${alt}` : ""}]</span>,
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
  td: ({ children }) => <td className="border-b px-3 py-1.5 align-top">{children}</td>,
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

/** Repo scopes get their git host's mark; the workspace a briefcase. */
export function ScopeIcon({ scope, className }: { scope: string; className?: string }) {
  const p = parseScope(scope);
  if (p.kind === "repo") return p.host ? <HostIcon host={p.host} className={className} /> : <FolderGit2 className={cn("size-4 shrink-0 text-muted-foreground", className)} aria-hidden />;
  return <Briefcase className={cn("size-4 shrink-0 text-muted-foreground", className)} aria-hidden />;
}

export function LangIcon({ id, tone = "mono", className }: { id: string; tone?: "mono" | "color"; className?: string }) {
  return <BrandIcon brand={guessBrand(languageName(id))} tone={tone} fallback={id === "sql" ? Database : Code} className={className} />;
}

// ── Facets: paths, languages, tags ──

export function Facets({ paths, languages, tags }: { paths: string[]; languages: string[]; tags: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {paths.length === 0 && languages.length === 0 && <span className="text-xs text-muted-foreground">Matches every change</span>}
      {paths.map((p) => (
        <Badge key={p} variant="outline" className="max-w-full gap-1 font-mono font-normal">
          <Folder />
          <span className="truncate">{p}</span>
        </Badge>
      ))}
      {languages.map((l) => (
        <Badge key={l} variant="outline" className="gap-1 font-normal">
          <LangIcon id={l} />
          {languageName(l)}
        </Badge>
      ))}
      {tags.map((t) => (
        <Badge key={t} variant="secondary" className="max-w-full gap-1 font-normal">
          <Tag />
          <span className="truncate">{t}</span>
        </Badge>
      ))}
    </div>
  );
}

// ── Status: icon, colour and words ──

export function StaleBadge({ reason }: { reason: StaleReason }) {
  const Icon = reason === "review_due" ? CalendarClock : TriangleAlert;
  return (
    <Badge className="gap-1 bg-amber-500/15 text-amber-700 dark:text-amber-400">
      <Icon />
      {staleText[reason]}
    </Badge>
  );
}
