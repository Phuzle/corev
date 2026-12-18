// Renders the repo's Markdown (docs and skills) with the site's type scale.
// Links between docs (`install.md`) become site routes; other repo paths go to GitHub.
import { Check, Copy, Link2 } from "lucide-react";
import { Children, type ComponentProps, isValidElement, type ReactNode, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button } from "@/components/ui/button";
import { REPO } from "./content";
import { Link } from "./router";

export function slugify(text: string) {
  return text
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

const textOf = (node: ReactNode): string =>
  Children.toArray(node)
    .map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : isValidElement<{ children?: ReactNode }>(c) ? textOf(c.props.children) : ""))
    .join("");

/** Headings (##, ###) of a page, for "On this page". */
export function headings(md: string) {
  const out: { depth: 2 | 3; text: string; id: string }[] = [];
  let fenced = false;
  for (const line of md.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    const m = !fenced && line.match(/^(#{2,3})\s+(.+)$/);
    if (m) {
      const text = m[2].replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[`*_]/g, "");
      out.push({ depth: m[1].length as 2 | 3, text, id: slugify(text) });
    }
  }
  return out;
}

/**
 * Where a link in a Markdown file under `base` (e.g. "docs" or "skills/phuzle/x" in `repo`) points on this site.
 * Sibling docs become /docs/<name>/; everything else opens on GitHub, in corev unless `repo` says otherwise.
 */
export function resolveHref(href: string, base: string, repo = REPO): string {
  if (/^[a-z]+:/i.test(href) || href.startsWith("#")) return href;
  const [path, hash = ""] = href.split("#");
  const parts = base.split("/").filter(Boolean);
  for (const p of path.split("/")) {
    if (p === "..") parts.pop();
    else if (p && p !== ".") parts.push(p);
  }
  const full = parts.join("/");
  const anchor = hash ? `#${hash}` : "";
  const doc = full.match(/^docs\/([^/]+)\.md$/);
  if (doc && repo === REPO) return `/docs/${doc[1] === "README" ? "" : `${doc[1]}/`}${anchor}`;
  return `${repo}/${full.includes(".") ? "blob" : "tree"}/main/${full}${anchor}`;
}

function Heading({ level, children }: { level: 2 | 3 | 4; children?: ReactNode }) {
  const id = slugify(textOf(children));
  const Tag = `h${level}` as const;
  const size = { 2: "mt-12 mb-4 text-2xl", 3: "mt-8 mb-3 text-lg", 4: "mt-6 mb-2 text-base" }[level];
  return (
    <Tag id={id} className={`group scroll-mt-20 font-heading font-semibold tracking-tight ${size}`}>
      {children}
      <a href={`#${id}`} className="ml-2 inline-flex align-middle text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`Link to ${textOf(children)}`}>
        <Link2 className="size-4" />
      </a>
    </Tag>
  );
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const text = textOf(children).replace(/\n$/, "");
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="group relative my-5">
      <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-4 font-mono text-[0.8125rem] leading-6">{children}</pre>
      <Button size="icon-sm" variant="ghost" className="absolute top-2 right-2 bg-background/80 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={copy} aria-label={copied ? "Copied" : "Copy code"}>
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}

function components(base: string, repo: string): Components {
  return {
    h1: ({ children }) => <h1 className="mt-10 mb-4 font-heading text-3xl font-semibold tracking-tight">{children}</h1>,
    h2: ({ children }) => <Heading level={2}>{children}</Heading>,
    h3: ({ children }) => <Heading level={3}>{children}</Heading>,
    h4: ({ children }) => <Heading level={4}>{children}</Heading>,
    p: ({ children }) => <p className="my-4 leading-7">{children}</p>,
    a: ({ href = "", children }) => {
      const to = resolveHref(href, base, repo);
      const external = /^https?:/.test(to);
      return (
        <Link href={to} className="font-medium text-primary underline-offset-4 hover:underline" {...(external ? { target: "_blank", rel: "noreferrer" } : {})}>
          {children}
        </Link>
      );
    },
    ul: ({ children }) => <ul className="my-4 ml-6 list-disc space-y-1.5 marker:text-muted-foreground">{children}</ul>,
    ol: ({ children }) => <ol className="my-4 ml-6 list-decimal space-y-1.5 marker:text-muted-foreground">{children}</ol>,
    li: ({ children }) => <li className="pl-1 leading-7">{children}</li>,
    blockquote: ({ children }) => <blockquote className="my-5 rounded-r-lg border-l-2 border-primary/60 bg-muted/40 px-4 py-1 text-muted-foreground">{children}</blockquote>,
    hr: () => <hr className="my-10" />,
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    code: ({ className, children }) =>
      className ? <code className={className}>{children}</code> : <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[0.85em]">{children}</code>,
    table: ({ children }) => (
      <div className="my-6 overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">{children}</table>
      </div>
    ),
    thead: ({ children }) => <thead className="bg-muted/50">{children}</thead>,
    th: ({ children, style }) => (
      <th className="border-b px-3 py-2 text-left font-medium" style={style}>
        {children}
      </th>
    ),
    td: ({ children, style }) => (
      <td className="border-b px-3 py-2 align-top [tr:last-child_&]:border-0" style={style}>
        {children}
      </td>
    ),
    img: ({ src, alt }) => <img src={typeof src === "string" ? resolveHref(src, base, repo).replace(`${repo}/blob/`, `${repo}/raw/`) : undefined} alt={alt ?? ""} className="my-6 rounded-lg border" />,
  };
}

export function Markdown({ text, base, repo = REPO, ...rest }: { text: string; base: string; repo?: string } & Omit<ComponentProps<"div">, "children">) {
  return (
    <div {...rest}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components(base, repo)}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
