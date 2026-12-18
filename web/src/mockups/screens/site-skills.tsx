// corev.phuzle.com/skills: the public skill marketplace, read from phuzle/corev-skills.
import {
  ArrowDownAZ,
  ArrowRight,
  BadgeCheck,
  Braces,
  Clock,
  Copy,
  Download,
  FileJson,
  FileText,
  FilterX,
  FlaskConical,
  GitPullRequest,
  Languages,
  type LucideIcon,
  Scale,
  Search,
  SearchX,
  ShieldCheck,
  Tag,
  Tags,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { marketSkillDetail, type RegistrySkill, registrySkills, skillCategories } from "../data";
import { useNav } from "../lib/nav";
import { SiteFooter, SiteHeader } from "./site-chrome";
import { CategoryIcon, LanguageIcon } from "./skill-market";

/** The site shows the official registry only; other sources are added in corev and never show here. */
const publicSkills = registrySkills.filter((s) => s.registry === "phuzle/corev-skills");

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

/** Languages to filter by. Skills tagged "any" match every language. */
const languages = [...new Set(publicSkills.flatMap((s) => s.languages))].filter((l) => l !== "any").sort((a, b) => languageLabel(a).localeCompare(languageLabel(b)));

type SortKey = "installs" | "updated" | "evals" | "name";
const sortLabels: Record<SortKey, string> = {
  installs: "Most installed",
  updated: "Recently updated",
  evals: "Best eval results",
  name: "Name",
};
const sortIcons: Record<SortKey, LucideIcon> = { installs: Download, updated: Clock, evals: FlaskConical, name: ArrowDownAZ };

const unitDays: Record<string, number> = { day: 1, week: 7, month: 30, year: 365 };
/** "3 days ago" → 3, so "Recently updated" can sort. */
function ageDays(updated: string) {
  if (updated === "yesterday") return 1;
  const m = updated.match(/^(\d+)\s+(day|week|month|year)s?\s+ago$/);
  return m ? Number(m[1]) * (unitDays[m[2]] ?? 1) : 0;
}

const evalScore = (s: RegistrySkill) => s.evals.found / s.evals.seeded;

const indexUrl = "corev.phuzle.com/skills/index.json";

/** A trimmed sample of what index.json holds for each skill. */
const indexSample = (() => {
  const s = publicSkills.find((x) => x.name === "webhook-delivery") ?? publicSkills[0];
  const e = s.evals;
  return `{
  "registry": "phuzle/corev-skills",
  "generated": "2026-12-10T06:00:00Z",
  "skills": [
    {
      "name": "${s.name}",
      "version": "${s.version}",
      "author": "${s.author}",
      "verified": ${s.verified},
      "licence": "${s.licence}",
      "languages": [${s.languages.map((l) => `"${l}"`).join(", ")}],
      "category": "${s.category}",
      "path": "skills/${s.name}",
      "checksum": "${marketSkillDetail.checksum}",
      "evals": { "seeded": ${e.seeded}, "found": ${e.found}, "clean": ${e.clean}, "falsePositives": ${e.falsePositives} }
    },
    …
  ]
}`;
})();

export default function SiteSkills() {
  const { go } = useNav();
  const [query, setQuery] = useState("");
  const [lang, setLang] = useState("all");
  const [category, setCategory] = useState("all");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>("installs");

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = publicSkills.filter(
      (s) =>
        (!q || [s.name, s.description, s.author, s.category, ...s.languages].some((x) => x.toLowerCase().includes(q))) &&
        (lang === "all" || s.languages.includes(lang) || s.languages.includes("any")) &&
        (category === "all" || s.category === category) &&
        (!verifiedOnly || s.verified),
    );
    return list.sort((a, b) => {
      if (sort === "installs") return b.installs - a.installs;
      if (sort === "updated") return ageDays(a.updated) - ageDays(b.updated);
      if (sort === "evals") return evalScore(b) - evalScore(a);
      return a.name.localeCompare(b.name);
    });
  }, [query, lang, category, verifiedOnly, sort]);

  const filtered = query !== "" || lang !== "all" || category !== "all" || verifiedOnly;
  const clearFilters = () => {
    setQuery("");
    setLang("all");
    setCategory("all");
    setVerifiedOnly(false);
  };

  return (
    <div className="min-h-svh bg-background">
      <SiteHeader current="skills" />

      <main>
        {/* Intro */}
        <section className="mx-auto grid max-w-6xl gap-10 px-4 pt-14 pb-12 sm:px-6 lg:grid-cols-[1.2fr_1fr] lg:items-center lg:pt-20">
          <div className="space-y-5">
            <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Skills</div>
            <h1 className="font-heading text-4xl leading-[1.05] font-semibold tracking-tight sm:text-5xl">Skills for corev's reviewers</h1>
            <p className="max-w-xl text-lg text-muted-foreground">
              A skill gives corev's agents what to look for in a framework, a language or a domain. These come from <span className="font-medium text-foreground">phuzle/corev-skills</span> on GitHub. Every skill is text only, linted and evaluated in CI.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="lg" onClick={() => go("site-publish")}>
                <GitPullRequest /> Publish a skill
              </Button>
              <Button size="lg" variant="outline" onClick={() => toast.info("Opens github.com/phuzle/corev-skills")}>
                <BrandIcon brand="github" tone="mono" /> Registry on GitHub
              </Button>
            </div>
          </div>
          <Card>
            <CardContent className="space-y-5">
              {[
                { icon: FileText, t: "Text only", d: "A skill is markdown. Scripts in a skill folder are kept as reference and never run." },
                { icon: FlaskConical, t: "Linted and evaluated", d: "CI lints every skill and runs its evals: small seeded PRs with known issues, and clean ones." },
                { icon: ShieldCheck, t: "Checked again on install", d: "corev's security and unslop agents read the skill before you can turn it on." },
              ].map((f) => (
                <div key={f.t} className="flex gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted">
                    <f.icon className="size-4" />
                  </span>
                  <div className="space-y-0.5">
                    <div className="font-medium">{f.t}</div>
                    <p className="text-sm leading-relaxed text-muted-foreground">{f.d}</p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </section>

        {/* Browse */}
        <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <div className="mb-6 flex flex-col gap-3 xl:flex-row xl:items-center">
            <InputGroup className="xl:max-w-72">
              <InputGroupInput placeholder="Search skills" aria-label="Search skills" value={query} onChange={(e) => setQuery(e.target.value)} />
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              {query && (
                <InputGroupAddon align="inline-end">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => setQuery("")}>
                        <X />
                      </InputGroupButton>
                    </TooltipTrigger>
                    <TooltipContent>Clear search</TooltipContent>
                  </Tooltip>
                </InputGroupAddon>
              )}
            </InputGroup>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
              <Select value={lang} onValueChange={setLang}>
                <SelectTrigger className="w-full sm:w-36" aria-label="Language">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    <Languages /> All languages
                  </SelectItem>
                  {languages.map((l) => (
                    <SelectItem key={l} value={l}>
                      <LanguageIcon lang={l} /> {languageLabel(l)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="w-full sm:w-36" aria-label="Category">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    <Tags /> All categories
                  </SelectItem>
                  {skillCategories.map((c) => (
                    <SelectItem key={c} value={c}>
                      <CategoryIcon category={c} /> {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
                <SelectTrigger className="w-full sm:w-40" aria-label="Sort">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(sortLabels) as SortKey[]).map((k) => {
                    const Icon = sortIcons[k];
                    return (
                      <SelectItem key={k} value={k}>
                        <Icon /> {sortLabels[k]}
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
              <div className="flex h-8 items-center gap-2 px-1">
                <Switch id="verified-only" checked={verifiedOnly} onCheckedChange={setVerifiedOnly} />
                <Label htmlFor="verified-only">
                  <BadgeCheck className="size-4 text-muted-foreground" /> Verified only
                </Label>
              </div>
            </div>
            <div className="flex items-center gap-2 text-sm text-muted-foreground xl:ml-auto">
              <span>
                {shown.length} {shown.length === 1 ? "skill" : "skills"}
              </span>
              {filtered && (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  <FilterX /> Clear filters
                </Button>
              )}
            </div>
          </div>

          {shown.length > 0 ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {shown.map((s) => (
                <SkillCard key={s.name} skill={s} />
              ))}
            </div>
          ) : (
            <Empty className="border py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <SearchX />
                </EmptyMedia>
                <EmptyTitle>No skills match</EmptyTitle>
                <EmptyDescription>Try another search or fewer filters. If the skill you need doesn't exist yet, you can write it.</EmptyDescription>
              </EmptyHeader>
              <EmptyContent className="flex-row justify-center">
                <Button variant="outline" onClick={clearFilters}>
                  <FilterX /> Clear filters
                </Button>
                <Button variant="ghost" onClick={() => go("site-publish")}>
                  <GitPullRequest /> Publish a skill
                </Button>
              </EmptyContent>
            </Empty>
          )}
        </section>

        {/* index.json */}
        <section className="border-y bg-muted/30">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_1.2fr] lg:items-center">
            <div className="space-y-4">
              <span className="flex size-9 items-center justify-center rounded-lg border bg-background">
                <Braces className="size-4" />
              </span>
              <h2 className="font-heading text-2xl font-semibold tracking-tight">The same list, as JSON</h2>
              <p className="text-muted-foreground">
                Every skill on this page is in a machine-readable index, with versions, checksums and eval results. corev's in-app Marketplace reads it too, so what you see here is what corev offers.
              </p>
              <div className="flex min-w-0 items-center gap-1 rounded-lg border bg-background py-1 pr-1 pl-3">
                <code className="min-w-0 flex-1 truncate font-mono text-xs">{indexUrl}</code>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Copy index URL"
                      onClick={() => {
                        void navigator.clipboard?.writeText(`https://${indexUrl}`).catch(() => {});
                        toast.success("Copied the index URL");
                      }}
                    >
                      <Copy />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Copy index URL</TooltipContent>
                </Tooltip>
              </div>
            </div>
            <Card className="min-w-0 gap-0 py-0">
              <div className="flex items-center justify-between gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
                <span className="flex min-w-0 items-center gap-1.5">
                  <FileJson className="size-3.5 shrink-0" />
                  <span className="truncate font-mono">skills/index.json</span>
                </span>
                <span className="shrink-0">sample</span>
              </div>
              <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-muted-foreground">{indexSample}</pre>
            </Card>
          </div>
        </section>

        {/* Publish */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <Card>
            <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="font-heading text-lg font-semibold tracking-tight">Wrote a skill your team relies on?</div>
                <p className="text-sm text-muted-foreground">Publish it by pull request to phuzle/corev-skills. CI checks it, a maintainer reviews it, and it shows up here on merge.</p>
              </div>
              <Button className="self-start sm:self-auto" onClick={() => go("site-publish")}>
                Publish a skill <ArrowRight />
              </Button>
            </CardContent>
          </Card>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

function VerifiedBadge() {
  return (
    <Badge className="gap-1 bg-sky-500/15 text-sky-700 dark:text-sky-400">
      <BadgeCheck /> Verified
    </Badge>
  );
}

function SkillCard({ skill }: { skill: RegistrySkill }) {
  const { go, href } = useNav();
  const e = skill.evals;
  return (
    <a
      href={href("site-skill", { skill: skill.name })}
      onClick={(ev) => {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
        ev.preventDefault();
        go("site-skill", { skill: skill.name });
      }}
      className="group/skill block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Card className="h-full transition-shadow group-hover/skill:shadow-md group-hover/skill:ring-foreground/20">
        <CardHeader>
          <CardTitle className="min-w-0 truncate font-mono text-sm">{skill.name}</CardTitle>
          <CardAction>
            <Badge variant="outline">
              <CategoryIcon category={skill.category} /> {skill.category}
            </Badge>
          </CardAction>
          <CardDescription className="line-clamp-3 leading-relaxed">{skill.description}</CardDescription>
        </CardHeader>
        <CardContent className="mt-auto space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium">{skill.author}</span>
            {skill.verified && <VerifiedBadge />}
          </div>
          <div className="flex flex-wrap gap-1">
            {skill.languages.map((l) => (
              <Badge key={l} variant="secondary" className="font-normal">
                <LanguageIcon lang={l} className="size-3" /> {languageLabel(l)}
              </Badge>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1 font-mono">
              <Tag className="size-3.5" /> v{skill.version}
            </span>
            <span className="inline-flex items-center gap-1">
              <Scale className="size-3.5" /> {skill.licence}
            </span>
            <span className="inline-flex items-center gap-1">
              <Download className="size-3.5" /> {skill.installs.toLocaleString("en")} installs
            </span>
          </div>
        </CardContent>
        <CardFooter className="gap-2 text-xs text-muted-foreground">
          <FlaskConical className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">
            <span className="font-medium text-foreground">
              {e.found}/{e.seeded}
            </span>{" "}
            seeded issues found
          </span>
          <span className="ml-auto inline-flex shrink-0 items-center gap-1">
            <Clock className="size-3.5" /> {skill.updated}
          </span>
        </CardFooter>
      </Card>
    </a>
  );
}
