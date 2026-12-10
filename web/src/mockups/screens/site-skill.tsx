// corev.phuzle.com/skills/<name>: one skill, with Install in corev and the CLI command.
import { cn } from "cn";
import {
  BadgeCheck,
  Bot,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Files,
  FileText,
  FlaskConical,
  FolderSearch,
  Hash,
  HardDrive,
  LayoutGrid,
  Link,
  Pencil,
  Plug,
  RotateCcw,
  Save,
  Scale,
  ScrollText,
  SearchX,
  SquareTerminal,
  Tag,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { defaultCorevUrl, marketSkillDetail, type RegistrySkill, registrySkills, type SkillCategory } from "../data";
import { Kv } from "../kit";
import { useNav } from "../lib/nav";
import { SiteFooter, SiteHeader } from "./site-chrome";
import { CategoryIcon, LanguageIcon } from "./skill-market";

const REGISTRY = "phuzle/corev-skills";
const COREV_URL_KEY = "corev-site-corev-url";

const languageLabels: Record<string, string> = {
  typescript: "TypeScript",
  python: "Python",
  go: "Go",
  rust: "Rust",
  java: "Java",
  kotlin: "Kotlin",
  yaml: "YAML",
  terraform: "Terraform",
  graphql: "GraphQL",
  sql: "SQL",
  any: "Any language",
};
const languageLabel = (l: string) => languageLabels[l] ?? l.charAt(0).toUpperCase() + l.slice(1);

// ── Page data: full detail for webhook-delivery, a shorter page derived from the registry entry otherwise ──

interface SkillPage {
  skill: RegistrySkill;
  /** Full detail exists (versions, changelog, paths). */
  full: boolean;
  checksum: string;
  size: string;
  agents: string[];
  paths: string[];
  files: { path: string; size: string }[];
  versions: { version: string; date: string; notes: string; checksum: string }[];
  changelog?: string;
  frontmatter: [string, string][];
  body: string;
  lastEvalRun: string;
}

const categoryAgents: Record<SkillCategory, string[]> = {
  Frameworks: ["Correctness", "Performance"],
  Languages: ["Correctness"],
  Security: ["Security"],
  Infra: ["Security", "Infra/CI"],
  Data: ["Data & migrations", "Performance"],
  Payments: ["Correctness", "Payments invariants"],
  Testing: ["Tests"],
  Docs: ["API & contracts", "Docs consistency"],
};

function splitSkillMd(src: string): { frontmatter: [string, string][]; body: string } {
  const m = src.match(/^---\n([\s\S]*?)\n---\n+([\s\S]*)$/);
  if (!m) return { frontmatter: [], body: src };
  const frontmatter = m[1]
    .split("\n")
    .map((line): [string, string] => {
      const i = line.indexOf(":");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    })
    .filter(([k]) => k !== "");
  return { frontmatter, body: m[2] };
}

/** A stable, fake checksum so derived pages don't all show the same one. */
function fakeChecksum(seed: string) {
  let h = 2166136261;
  const parts: string[] = [];
  for (const salt of ["a", "b"]) {
    for (const c of seed + salt) {
      h ^= c.charCodeAt(0);
      h = Math.imul(h, 16777619);
    }
    parts.push((h >>> 0).toString(16).padStart(8, "0").slice(0, 4));
  }
  return `sha256:${parts[0]}…${parts[1]}`;
}

const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Turns "Area: a, b, and c." into a short SKILL.md with one bullet per item. */
function derivedBody(s: RegistrySkill) {
  const text = s.description.replace(/\.$/, "");
  const list = text.includes(": ") ? text.slice(text.indexOf(": ") + 2) : text;
  const bullets = list
    .split(/,\s*/)
    .map((b) => sentenceCase(b.replace(/^and\s+/, "").trim()))
    .filter(Boolean);
  const labels = s.languages.map(languageLabel);
  const langs = s.languages.includes("any") ? "code in any language" : labels.length > 1 ? `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}` : labels[0];
  return `# ${s.name}

Use this when the change touches ${langs}.

## What to look for

${bullets.map((b) => `- ${b}.`).join("\n")}

## How to report it

- Point at the line, say what can go wrong, and suggest the smallest fix.
- Skip tests, fixtures and generated code unless the rule is about them.
`;
}

function pageFor(name: string): SkillPage | undefined {
  const skill = registrySkills.find((s) => s.name === name && s.registry === REGISTRY);
  if (!skill) return undefined;
  if (name === marketSkillDetail.name) {
    const d = marketSkillDetail;
    return {
      skill,
      full: true,
      checksum: d.checksum,
      size: d.size,
      agents: d.agents,
      paths: d.paths,
      files: d.files,
      versions: d.versions,
      changelog: d.changelog,
      ...splitSkillMd(d.skillMd),
      lastEvalRun: d.versions[0].date,
    };
  }
  const body = derivedBody(skill);
  const checksum = fakeChecksum(skill.name + skill.version);
  return {
    skill,
    full: false,
    checksum,
    size: `${(body.length / 1000 + 2.4).toFixed(1)} kB`,
    agents: categoryAgents[skill.category],
    paths: [],
    files: [
      { path: "SKILL.md", size: `${(body.length / 1000).toFixed(1)} kB` },
      { path: "evals/README.md", size: "1.2 kB" },
    ],
    versions: [{ version: skill.version, date: skill.updated, notes: "Current release.", checksum }],
    frontmatter: [
      ["name", skill.name],
      ["description", skill.description],
      ["languages", `[${skill.languages.join(", ")}]`],
      // MIT is the registry default, so only other licences are written out.
      ...(skill.licence === "MIT" ? [] : [["license", skill.licence] as [string, string]]),
    ],
    body,
    lastEvalRun: skill.updated,
  };
}

// ── Your corev URL, kept in localStorage ──

function readCorevUrl() {
  try {
    return localStorage.getItem(COREV_URL_KEY) || defaultCorevUrl;
  } catch {
    return defaultCorevUrl;
  }
}

function useCorevUrl() {
  const [url, setUrl] = useState(readCorevUrl);
  const save = (next: string) => {
    try {
      if (next === defaultCorevUrl) localStorage.removeItem(COREV_URL_KEY);
      else localStorage.setItem(COREV_URL_KEY, next);
    } catch {
      /* private mode: keep it for this page only */
    }
    setUrl(next);
  };
  return [url, save] as const;
}

const normaliseUrl = (v: string) => v.trim().replace(/\/+$/, "");
const validUrl = (v: string) => /^https?:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(v);

// ── Markdown ──

const md: Components = {
  h1: ({ children }) => <h1 className="mb-3 font-heading text-xl font-semibold tracking-tight">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-6 mb-2 font-heading text-base font-semibold first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="mt-4 mb-2 text-sm font-semibold">{children}</h3>,
  p: ({ children }) => <p className="my-3 leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="my-3 list-disc space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ul>,
  ol: ({ children }) => <ol className="my-3 list-decimal space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  a: ({ children, href }) => (
    <a href={href} className="underline underline-offset-4">
      {children}
    </a>
  ),
  blockquote: ({ children }) => <blockquote className="my-3 border-l-2 pl-3 text-muted-foreground">{children}</blockquote>,
  code: ({ children, className }) => <code className={cn("rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] break-words", className)}>{children}</code>,
  pre: ({ children }) => (
    <pre className="my-4 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-[1em]">{children}</pre>
  ),
  table: ({ children }) => (
    <div className="my-4 overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b bg-muted/50 px-3 py-1.5 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border-b px-3 py-1.5 align-top">{children}</td>,
  hr: () => <hr className="my-6" />,
};

function Rendered({ source }: { source: string }) {
  return (
    <div className="min-w-0 text-sm text-foreground">
      <Markdown remarkPlugins={[remarkGfm]} components={md}>
        {source}
      </Markdown>
    </div>
  );
}

// ── Page ──

export default function SiteSkill() {
  const { params, go, href } = useNav();
  const name = params.skill || marketSkillDetail.name;
  const page = pageFor(name);

  return (
    <div className="min-h-svh bg-background">
      <SiteHeader current="skills" />
      <main className="mx-auto max-w-6xl px-4 pt-8 pb-20 sm:px-6 lg:pt-10">
        <Breadcrumb className="mb-6">
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink href={href("site-skills")}>Skills</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator>
              <ChevronRight />
            </BreadcrumbSeparator>
            <BreadcrumbItem className="min-w-0">
              <BreadcrumbPage className="truncate font-mono">{name}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        {page ? (
          <SkillDetail page={page} />
        ) : (
          <Empty className="border py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchX />
              </EmptyMedia>
              <EmptyTitle>No skill called {name}</EmptyTitle>
              <EmptyDescription>It may have been renamed or removed from {REGISTRY}.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button variant="outline" onClick={() => go("site-skills")}>
                <LayoutGrid /> Browse skills
              </Button>
            </EmptyContent>
          </Empty>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

/** "TypeScript, Python, Go", each with its mark. */
function LanguageList({ languages }: { languages: string[] }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {languages.map((l) => (
        <span key={l} className="inline-flex items-center gap-1">
          <LanguageIcon lang={l} tone="mono" className="size-3.5" />
          {languageLabel(l)}
        </span>
      ))}
    </span>
  );
}

function CategoryBadge({ category }: { category: SkillCategory }) {
  return (
    <Badge variant="outline">
      <CategoryIcon category={category} /> {category}
    </Badge>
  );
}

function SkillDetail({ page }: { page: SkillPage }) {
  const { skill } = page;
  return (
    <>
      {/* Header */}
      <div className="mb-8 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="min-w-0 font-mono text-2xl font-semibold tracking-tight break-all sm:text-3xl">{skill.name}</h1>
          <CategoryBadge category={skill.category} />
        </div>
        <p className="max-w-3xl text-muted-foreground">{skill.description}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="font-medium text-foreground">{skill.author}</span>
            {skill.verified && <VerifiedBadge />}
          </span>
          <Meta icon={<Tag />}>
            <span className="font-mono">v{skill.version}</span>
          </Meta>
          <Meta icon={<Scale />}>{skill.licence}</Meta>
          <LanguageList languages={skill.languages} />
          <Meta icon={<Download />}>{skill.installs.toLocaleString("en")} installs</Meta>
          <Meta icon={<Clock />}>Updated {skill.updated}</Meta>
          <Meta icon={<Hash />}>
            <span className="font-mono text-xs">{page.checksum}</span>
          </Meta>
        </div>
      </div>

      {/* Install first on small screens, details after the content. */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-[auto_1fr] lg:gap-8">
        <aside className="min-w-0 lg:col-start-2 lg:row-start-1">
          <InstallCard name={skill.name} />
        </aside>

        <div className="min-w-0 space-y-6 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <SkillMdCard page={page} />
          <VersionsCard page={page} />
          <EvalsCard page={page} />
          <FilesCard page={page} />
        </div>

        <aside className="min-w-0 space-y-6 lg:col-start-2 lg:row-start-2">
          <DetailsCard page={page} />
        </aside>
      </div>
    </>
  );
}

function Meta({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 [&>svg]:size-3.5 [&>svg]:shrink-0">
      {icon}
      {children}
    </span>
  );
}

function VerifiedBadge() {
  return (
    <Badge className="gap-1 bg-sky-500/15 text-sky-700 dark:text-sky-400">
      <BadgeCheck /> Verified
    </Badge>
  );
}

function SkillMdCard({ page }: { page: SkillPage }) {
  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2 font-mono text-sm">
          <FileText className="size-4 text-muted-foreground" /> SKILL.md
        </CardTitle>
        <CardAction className="text-xs text-muted-foreground">{page.files[0]?.size}</CardAction>
      </CardHeader>
      <CardContent className="space-y-5">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-lg border bg-muted/40 p-3 font-mono text-xs">
          {page.frontmatter.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="break-words">{v}</dd>
            </div>
          ))}
        </dl>
        <Rendered source={page.body} />
      </CardContent>
    </Card>
  );
}

function VersionList({ page }: { page: SkillPage }) {
  return (
    <div className="divide-y">
      {page.versions.map((v, i) => (
        <div key={v.version} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:gap-4">
          <div className="flex items-center gap-2 sm:w-32 sm:shrink-0">
            <span className="font-mono font-medium">{v.version}</span>
            {i === 0 && <Badge variant="secondary">Latest</Badge>}
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p>{v.notes}</p>
            <p className="text-xs text-muted-foreground">
              {v.date} · <span className="font-mono">{v.checksum}</span>
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function VersionsCard({ page }: { page: SkillPage }) {
  if (!page.changelog) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Tag className="size-4 text-muted-foreground" /> Versions
          </CardTitle>
          <CardDescription>corev follows the latest version unless you pin one.</CardDescription>
        </CardHeader>
        <CardContent>
          <VersionList page={page} />
        </CardContent>
      </Card>
    );
  }
  return (
    <Card className="gap-0 pt-0">
      <Tabs defaultValue="versions">
        <div className="overflow-x-auto border-b px-4 pt-3">
          <TabsList variant="line">
            <TabsTrigger value="versions">
              <Tag /> Versions
            </TabsTrigger>
            <TabsTrigger value="changelog">
              <ScrollText /> Changelog
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="versions" className="px-4 pt-4">
          <p className="mb-4 text-sm text-muted-foreground">corev follows the latest version unless you pin one. Each version keeps its checksum.</p>
          <VersionList page={page} />
        </TabsContent>
        <TabsContent value="changelog" className="px-4 pt-4">
          <Rendered source={page.changelog} />
        </TabsContent>
      </Tabs>
    </Card>
  );
}

function EvalsCard({ page }: { page: SkillPage }) {
  const e = page.skill.evals;
  const pct = Math.round((e.found / e.seeded) * 100);
  const stats = [
    { label: "Seeded issues found", value: `${e.found}/${e.seeded}`, note: `${pct}% of known issues`, progress: pct },
    { label: "Clean PRs passed", value: String(e.clean), note: "No findings expected" },
    { label: "False positives", value: String(e.falsePositives), note: e.falsePositives === 0 ? "None reported" : "Findings that weren't seeded" },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FlaskConical className="size-4 text-muted-foreground" /> Eval results
        </CardTitle>
        <CardDescription>Evals are small seeded PRs with known issues, plus clean ones, run in the registry's CI on every change.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-3 sm:grid-cols-3">
          {stats.map((s) => (
            <div key={s.label} className="space-y-1.5 rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">{s.label}</div>
              <div className="font-heading text-2xl font-semibold tabular-nums">{s.value}</div>
              {s.progress !== undefined && <Progress value={s.progress} aria-label={s.label} />}
              <div className="text-xs text-muted-foreground">{s.note}</div>
            </div>
          ))}
        </div>
      </CardContent>
      <CardFooter className="gap-1.5 text-xs text-muted-foreground">
        <Plug className="size-3.5 shrink-0" />
        Last run {page.lastEvalRun} on v{page.skill.version} · mock connector
      </CardFooter>
    </Card>
  );
}

function FilesCard({ page }: { page: SkillPage }) {
  const base = `github.com/${REGISTRY}/tree/main/skills/${page.skill.name}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Files className="size-4 text-muted-foreground" /> Files
        </CardTitle>
        <CardDescription>
          {page.files.length} files · {page.size} · text only
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="divide-y overflow-hidden rounded-lg border">
          {page.files.map((f) => (
            <Item key={f.path} size="xs" asChild className="flex-nowrap rounded-none text-left hover:bg-muted">
              <button type="button" onClick={() => toast.info(`Opens ${base}/${f.path}`)}>
                <ItemMedia>
                  <FileText className="size-4 text-muted-foreground" />
                </ItemMedia>
                <ItemContent className="min-w-0">
                  <ItemTitle className="block w-full truncate font-mono text-xs">{f.path}</ItemTitle>
                </ItemContent>
                <ItemActions className="shrink-0 text-xs text-muted-foreground">{f.size}</ItemActions>
              </button>
            </Item>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function InstallCard({ name }: { name: string }) {
  const { go } = useNav();
  const [corevUrl, setCorevUrl] = useCorevUrl();
  const installUrl = `${corevUrl}/skills/install?name=${encodeURIComponent(name)}&registry=${REGISTRY}`;
  const command = `corev skills install ${name}`;
  const [copied, setCopied] = useState(false);

  const install = () => {
    toast.info(`Opening ${installUrl}`);
    go("skill-install", { skill: name });
  };

  const copy = () => {
    void navigator.clipboard?.writeText(command).catch(() => {});
    setCopied(true);
    toast.success("Copied the install command");
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Install in corev</CardTitle>
        <CardDescription>Opens your corev at its install screen. corev checks the skill there before you turn it on.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Button size="lg" className="w-full" onClick={install}>
            <Download /> Install in corev
          </Button>
          <p className="font-mono text-[11px] leading-relaxed break-all text-muted-foreground">{installUrl}</p>
        </div>
        <Separator />
        <CorevUrlSetting value={corevUrl} onSave={setCorevUrl} />
        <Separator />
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <SquareTerminal className="size-4 text-muted-foreground" /> Or from a terminal
          </div>
          <div className="flex min-w-0 items-center gap-1 rounded-lg border bg-muted/50 py-1 pr-1 pl-3">
            <code className="min-w-0 flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap">
              <span className="text-muted-foreground select-none">$ </span>
              {command}
            </code>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label="Copy command" onClick={copy}>
                  {copied ? <Check /> : <Copy />}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{copied ? "Copied" : "Copy command"}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function CorevUrlSetting({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const next = normaliseUrl(draft);
  const invalid = draft.trim() !== "" && !validUrl(next);

  const save = () => {
    if (!validUrl(next)) return;
    onSave(next);
    setOpen(false);
    toast.success("Saved your corev URL", { description: next });
  };

  const reset = () => {
    setDraft(defaultCorevUrl);
    onSave(defaultCorevUrl);
    setOpen(false);
    toast.success("Reset to the default corev URL");
  };

  return (
    <Collapsible
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setDraft(value);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-medium">
            <Link className="size-4 text-muted-foreground" /> Your corev URL
          </div>
          <div className="truncate font-mono text-xs text-muted-foreground">{value}</div>
        </div>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" className="shrink-0">
            <Pencil /> {open ? "Close" : "Change"}
          </Button>
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent className="pt-3">
        <Field data-invalid={invalid || undefined}>
          <FieldLabel htmlFor="corev-url" className="sr-only">
            Your corev URL
          </FieldLabel>
          <Input
            id="corev-url"
            value={draft}
            spellCheck={false}
            aria-invalid={invalid || undefined}
            className="font-mono text-xs md:text-xs"
            placeholder={defaultCorevUrl}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
            }}
          />
          {invalid ? <FieldError>Enter a full URL, starting with http:// or https://</FieldError> : <FieldDescription className="text-xs">Kept in this browser only.</FieldDescription>}
        </Field>
        <div className="mt-3 flex gap-2">
          <Button size="sm" onClick={save} disabled={!validUrl(next)}>
            <Save /> Save
          </Button>
          <Button size="sm" variant="ghost" onClick={reset} disabled={value === defaultCorevUrl && next === defaultCorevUrl}>
            <RotateCcw /> Use default
          </Button>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function DetailsCard({ page }: { page: SkillPage }) {
  const { skill } = page;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Details</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="divide-y">
          <Kv k="Registry">
            <span className="inline-flex items-center gap-1.5">
              <BrandIcon brand="github" tone="mono" className="size-3.5" title="GitHub" />
              {skill.registry}
            </span>
          </Kv>
          <Kv k="Category">
            <CategoryBadge category={skill.category} />
          </Kv>
          <Kv k="Licence">
            <span className="inline-flex items-center gap-1.5">
              <Scale className="size-3.5 shrink-0 text-muted-foreground" />
              {skill.licence}
            </span>
          </Kv>
          <Kv k="Size">
            <span className="inline-flex items-center gap-1.5">
              <HardDrive className="size-3.5 shrink-0 text-muted-foreground" />
              {page.size}
            </span>
          </Kv>
        </div>
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Bot className="size-3.5" /> Agents that load it
          </div>
          <div className="flex flex-wrap gap-1">
            {page.agents.map((a) => (
              <Badge key={a} variant="secondary">
                <Bot /> {a}
              </Badge>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <FolderSearch className="size-3.5" /> Attaches on
          </div>
          {page.paths.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {page.paths.map((p) => (
                <Badge key={p} variant="outline" className="font-mono font-normal">
                  {p}
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-sm">
              {skill.languages.includes("any") ? (
                "Any change"
              ) : (
                <>
                  Changes in <LanguageList languages={skill.languages} />
                </>
              )}
            </p>
          )}
        </div>
        <Button variant="outline" className="w-full" onClick={() => toast.info(`Opens github.com/${REGISTRY}/tree/main/skills/${skill.name}`)}>
          <BrandIcon brand="github" tone="mono" /> View source on GitHub
        </Button>
      </CardContent>
    </Card>
  );
}
