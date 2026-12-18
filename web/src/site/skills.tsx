// /skills/ and /skills/<name>/: the skills built into corev, read from src/skills/builtin (a corev-skills release).
// (The public registry in the site-skills mockup comes later.)
import { ArrowLeft, Bot, Braces, Database, FileQuestion, Languages, ListChecks, type LucideIcon, Search, SearchX, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SiteFooter, SiteHeader } from "./chrome";
import { SKILLS_REPO, type Skill, skills } from "./content";
import { Markdown } from "./markdown";
import { Link } from "./router";

const languageBrands: Record<string, BrandId> = {
  c: "c",
  cpp: "cplusplus",
  css: "css",
  dockerfile: "docker",
  go: "go",
  java: "java",
  kotlin: "kotlin",
  javascript: "javascript",
  typescript: "typescript",
  kubernetes: "kubernetes",
  php: "php",
  python: "python",
  ruby: "ruby",
  rust: "rust",
  shell: "gnubash",
  swift: "swift",
  terraform: "terraform",
  ci: "githubactions",
};

const languageNames: Record<string, string> = {
  c: "C",
  cpp: "C++",
  csharp: "C#",
  css: "CSS",
  ci: "CI pipelines",
  javascript: "JavaScript",
  typescript: "TypeScript",
  php: "PHP",
  sql: "SQL",
};
const languageName = (l: string) => languageNames[l] ?? l.charAt(0).toUpperCase() + l.slice(1);

function LanguageIcon({ lang, className }: { lang: string; className?: string }) {
  return <BrandIcon brand={languageBrands[lang]} fallback={lang === "sql" ? Database : Braces} title={languageName(lang)} className={className} />;
}

const kinds: { id: "all" | Skill["kind"]; label: string; icon: LucideIcon }[] = [
  { id: "all", label: "All", icon: ListChecks },
  { id: "review", label: "Review topics", icon: Bot },
  { id: "language", label: "Languages", icon: Languages },
];

function SkillCard({ s }: { s: Skill }) {
  return (
    <Link href={`/skills/${s.name}/`} className="rounded-xl">
      <Card size="sm" className="h-full transition-colors hover:bg-accent/50">
        <CardHeader>
          <CardTitle className="font-mono text-sm">{s.name}</CardTitle>
          <CardDescription className="line-clamp-3 leading-relaxed">{s.description}</CardDescription>
        </CardHeader>
        {s.languages.length > 0 && (
          <CardContent className="mt-auto flex flex-wrap items-center gap-2">
            {s.languages.map((l) => (
              <LanguageIcon key={l} lang={l} />
            ))}
          </CardContent>
        )}
      </Card>
    </Link>
  );
}

export function SkillsPage() {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<(typeof kinds)[number]["id"]>("all");
  useEffect(() => {
    document.title = "Built-in skills · corev";
  }, []);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return skills.filter((s) => (kind === "all" || s.kind === kind) && (!needle || `${s.name} ${s.description} ${s.languages.join(" ")}`.toLowerCase().includes(needle)));
  }, [q, kind]);

  return (
    <div className="min-h-svh bg-background">
      <SiteHeader current="skills" />
      <main className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
        <div className="mb-8 max-w-2xl space-y-3">
          <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Skills</div>
          <h1 className="font-heading text-4xl font-semibold tracking-tight">Built into corev</h1>
          <p className="text-muted-foreground">
            {skills.length} skills in the Agent Skills format. Agents load one when the change touches its paths or languages. Each is a <code className="font-mono text-sm">SKILL.md</code> you can read and copy. Add your own in corev, or keep them in
            the repo.
          </p>
        </div>

        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center">
          <InputGroup className="sm:max-w-sm">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search skills" aria-label="Search skills" />
            {q && (
              <InputGroupAddon align="inline-end">
                <InputGroupButton size="icon-xs" onClick={() => setQ("")} aria-label="Clear search">
                  <X />
                </InputGroupButton>
              </InputGroupAddon>
            )}
          </InputGroup>
          <Tabs value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
            <TabsList>
              {kinds.map((k) => (
                <TabsTrigger key={k.id} value={k.id}>
                  <k.icon /> {k.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          <span className="text-sm text-muted-foreground sm:ml-auto" aria-live="polite">
            {shown.length} of {skills.length}
          </span>
        </div>

        {shown.length ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((s) => (
              <SkillCard key={s.name} s={s} />
            ))}
          </div>
        ) : (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <SearchX />
              </EmptyMedia>
              <EmptyTitle>No skills match</EmptyTitle>
              <EmptyDescription>Try another word, or show every kind.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button
                variant="outline"
                onClick={() => {
                  setQ("");
                  setKind("all");
                }}
              >
                <X /> Clear filters
              </Button>
            </EmptyContent>
          </Empty>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

export function SkillPage({ name }: { name: string }) {
  const s = skills.find((x) => x.name === name);
  useEffect(() => {
    document.title = s ? `${s.name} skill · corev` : "Not found · corev";
  }, [s]);
  const path = `skills/phuzle/${name}`;

  return (
    <div className="min-h-svh bg-background">
      <SiteHeader current="skills" />
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <Button variant="ghost" size="sm" className="-ml-2 mb-6" asChild>
          <Link href="/skills/">
            <ArrowLeft /> All skills
          </Link>
        </Button>
        {s ? (
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_16rem]">
            <article className="min-w-0">
              <h1 className="font-mono text-3xl font-semibold tracking-tight">{s.name}</h1>
              <p className="mt-3 text-lg text-muted-foreground">{s.description}</p>
              <Markdown text={s.body} base={path} repo={SKILLS_REPO} className="mt-4 text-[0.9375rem]" />
            </article>
            <aside className="space-y-6 text-sm lg:sticky lg:top-20 lg:self-start">
              <div className="space-y-2">
                <div className="font-medium">Kind</div>
                <Badge variant="outline">{s.kind === "language" ? "Language" : "Review topic"}</Badge>
              </div>
              {s.languages.length > 0 && (
                <div className="space-y-2">
                  <div className="font-medium">Languages</div>
                  <ul className="space-y-1.5 text-muted-foreground">
                    {s.languages.map((l) => (
                      <li key={l} className="flex items-center gap-2">
                        <LanguageIcon lang={l} className="size-4" /> {languageName(l)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {s.agents.length > 0 && (
                <div className="space-y-2">
                  <div className="font-medium">Used by</div>
                  <div className="flex flex-wrap gap-1.5">
                    {s.agents.map((a) => (
                      <Badge key={a} variant="secondary">
                        <Bot /> {a}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
              <Button variant="outline" className="w-full" asChild>
                <a href={`${SKILLS_REPO}/tree/main/${path}`}>
                  <BrandIcon brand="github" tone="mono" /> View on GitHub
                </a>
              </Button>
            </aside>
          </div>
        ) : (
          <Empty className="border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileQuestion />
              </EmptyMedia>
              <EmptyTitle>No skill called {name}</EmptyTitle>
              <EmptyDescription>It may have been renamed.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
