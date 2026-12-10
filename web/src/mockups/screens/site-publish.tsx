// corev.phuzle.com/skills/publish: how to publish a skill by pull request to phuzle/corev-skills.
import {
  ArrowRight,
  BadgeCheck,
  Ban,
  Braces,
  ChevronRight,
  CircleCheck,
  FileText,
  FlaskConical,
  FolderGit2,
  FolderTree,
  GitCommitHorizontal,
  GitFork,
  GitMerge,
  GitPullRequest,
  LayoutGrid,
  Lock,
  type LucideIcon,
  Scale,
  UserCheck,
} from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon, brandTitle } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { publishSteps, skillRegistries } from "../data";
import { Code } from "../kit";
import { useNav } from "../lib/nav";
import { SiteFooter, SiteHeader } from "./site-chrome";
import { RegistryTile } from "./skill-market";

const REGISTRY = "phuzle/corev-skills";

/** One icon per step of publishSteps (fork, evals, pull request, merge). */
const stepIcons: LucideIcon[] = [GitFork, FlaskConical, GitPullRequest, GitMerge];

/** When a check runs. */
const whenIcons: Record<string, LucideIcon> = { "Every push": GitCommitHorizontal, Maintainers: UserCheck, "On merge": GitMerge };

/** Hosts a private registry can live on. */
const registryHosts: BrandId[] = ["github", "gitlab", "gitea", "bitbucket", "azuredevops"];

const githubMark = <BrandIcon brand="github" tone="mono" />;

/** [path, note] per line of the folder tree. */
const layout: [string, string][] = [
  ["skills/<name>/", ""],
  ["├── SKILL.md", "required"],
  ["├── references/", "optional"],
  ["│   └── retry-schedules.md", ""],
  ["└── evals/", ""],
  ["    ├── README.md", ""],
  ["    └── fixtures/<case>/", "1+ seeded, 1+ clean"],
  ["        ├── diff.patch", ""],
  ["        └── expected.yaml", ""],
];

const frontmatter: { field: string; required: boolean; about: string; example: string }[] = [
  { field: "name", required: true, about: "Lowercase and hyphens. Matches the folder name.", example: "webhook-delivery" },
  { field: "description", required: true, about: "One sentence. Shown in search, and used to decide when to load the skill.", example: "Retries, idempotency keys and signature checks for webhooks." },
  { field: "languages", required: false, about: "Languages it applies to. Leave it out for any language.", example: "[typescript, go]" },
  { field: "paths", required: false, about: "Globs that attach the skill on their own.", example: '["**/webhooks/**"]' },
  { field: "agents", required: false, about: "Agents that may load it. Leave it out for all of them.", example: "[Correctness, Security]" },
  { field: "license", required: false, about: "SPDX id. Leave it out for MIT, the registry's default.", example: "Apache-2.0" },
];

const exampleFrontmatter = `---
name: webhook-delivery
description: Retries, idempotency keys and signature checks for webhooks.
languages: [typescript, python, go]
paths: ["**/webhooks/**", "**/*webhook*"]
agents: [Correctness, Security]
---`;

const checks: { id: string; title: string; body: string; when: string }[] = [
  { id: "lint / frontmatter", title: "Frontmatter lint", body: "Required fields are set, globs parse, and the name matches the folder.", when: "Every push" },
  { id: "lint / licence", title: "Licence allow-list", body: "The licence is OSI-approved or Creative Commons.", when: "Every push" },
  { id: "review / skill-text", title: "Security and unslop review", body: "corev's security and unslop agents read the skill text for instructions aimed at the reviewer, requests for secrets, and filler.", when: "Every push" },
  { id: "evals / mock", title: "Evals, mock connector", body: "Your fixtures run with the mock connector, so every contributor gets a result without a model key.", when: "Every push" },
  { id: "evals / model", title: "Evals, real model", body: "A maintainer runs the same fixtures with a real model before merging.", when: "Maintainers" },
  { id: "index / checksum", title: "Checksum", body: "A checksum of the skill folder is added to index.json. corev checks it on install.", when: "On merge" },
];

const rules: { icon: typeof Ban; title: string; body: ReactNode }[] = [
  { icon: FileText, title: "Text only", body: "Markdown and plain-text reference files. A script may sit in the folder as a reference, but nothing ever runs it." },
  { icon: Ban, title: "No instructions aimed at the reviewer", body: "Nothing that tells corev to ignore its instructions, approve a PR, post as someone else, or include secrets or links in a comment." },
  {
    icon: Scale,
    title: "OSI-approved or Creative Commons",
    body: (
      <>
        For example MIT, Apache-2.0, MPL-2.0 or CC-BY-4.0. Set <Code>license</Code> in the frontmatter if it isn't MIT.
      </>
    ),
  },
];

export default function SitePublish() {
  const { go, href } = useNav();
  const openRepo = () => toast.info(`Opens github.com/${REGISTRY}`);

  return (
    <div className="min-h-svh bg-background">
      <SiteHeader current="skills" />

      <main>
        {/* Intro */}
        <section className="mx-auto max-w-6xl px-4 pt-8 pb-14 sm:px-6 lg:pt-10">
          <Breadcrumb className="mb-10">
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink href={href("site-skills")}>Skills</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator>
                <ChevronRight />
              </BreadcrumbSeparator>
              <BreadcrumbItem>
                <BreadcrumbPage>Publish a skill</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          <div className="max-w-3xl space-y-5">
            <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Publish</div>
            <h1 className="font-heading text-4xl leading-[1.05] font-semibold tracking-tight sm:text-5xl">Publish a skill</h1>
            <p className="text-lg text-muted-foreground">
              Skills are published by pull request to <span className="font-medium text-foreground">{REGISTRY}</span>. CI checks each one, a maintainer reviews it, and on merge it shows up on this site and in corev's Marketplace.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="lg" onClick={openRepo}>
                {githubMark} Open {REGISTRY}
              </Button>
              <Button size="lg" variant="outline" onClick={() => go("site-skills")}>
                <LayoutGrid /> Browse skills
              </Button>
            </div>
          </div>
        </section>

        {/* Steps */}
        <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {publishSteps.map((s, i) => {
              const Icon = stepIcons[i] ?? CircleCheck;
              return (
                <li key={s.title}>
                  <Card size="sm" className="h-full">
                    <CardHeader>
                      <div className="mb-1 flex items-center gap-2 text-muted-foreground">
                        <span className="flex size-7 items-center justify-center rounded-full border bg-muted font-mono text-xs text-foreground">{i + 1}</span>
                        <Icon className="size-4" />
                      </div>
                      <CardTitle>{s.title}</CardTitle>
                      <CardDescription className="leading-relaxed">{s.body}</CardDescription>
                    </CardHeader>
                  </Card>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Format */}
        <section className="border-y bg-muted/30">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <SectionTitle kicker="Format" title="Folder layout and frontmatter" body="A skill is a folder with a SKILL.md, in the Agent Skills format. Reference files are optional. Eval fixtures are required." />
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
              <Card className="min-w-0 gap-0 py-0">
                <CardHeader className="border-b py-3">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <FolderTree className="size-4 text-muted-foreground" /> Folder layout
                  </CardTitle>
                </CardHeader>
                <pre className="overflow-x-auto p-4 font-mono text-xs leading-6">
                  {layout.map(([path, note]) => (
                    <div key={path}>
                      {path}
                      {note && <span className="text-muted-foreground">{"  "}# {note}</span>}
                    </div>
                  ))}
                </pre>
                <p className="border-t px-4 py-3 text-sm leading-relaxed text-muted-foreground">
                  Each case is a small PR as <Code>diff.patch</Code>. <Code>expected.yaml</Code> lists the issues the skill should help find; for a clean case it's empty.
                </p>
              </Card>

              <Card className="min-w-0 gap-0 py-0">
                <CardHeader className="border-b py-3">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <Braces className="size-4 text-muted-foreground" /> Frontmatter
                  </CardTitle>
                </CardHeader>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-4">Field</TableHead>
                      <TableHead>Required</TableHead>
                      <TableHead className="pr-4">Example</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {frontmatter.map((f) => (
                      <TableRow key={f.field}>
                        <TableCell className="min-w-44 pl-4 align-top whitespace-normal">
                          <div className="font-mono text-xs font-medium">{f.field}</div>
                          <div className="mt-1 text-xs leading-relaxed text-muted-foreground">{f.about}</div>
                        </TableCell>
                        <TableCell className="align-top">
                          {f.required ? <Badge variant="secondary">Required</Badge> : <Badge variant="outline">Optional</Badge>}
                        </TableCell>
                        <TableCell className="min-w-40 pr-4 align-top whitespace-normal">
                          <code className="font-mono text-xs break-words">{f.example}</code>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <div className="border-t p-4">
                  <div className="mb-2 text-xs text-muted-foreground">Top of a SKILL.md</div>
                  <pre className="overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed">{exampleFrontmatter}</pre>
                </div>
              </Card>
            </div>
          </div>
        </section>

        {/* CI and rules */}
        <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <SectionTitle kicker="Checks" title="What CI checks" body="A pull request can't merge until every check passes. The same checks run again when you update a skill." />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Card className="min-w-0 gap-0 py-0">
              <CardHeader className="border-b py-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <GitPullRequest className="size-4 text-muted-foreground" /> Checks on a pull request
                </CardTitle>
              </CardHeader>
              <ul className="divide-y">
                {checks.map((c) => {
                  const When = whenIcons[c.when] ?? GitCommitHorizontal;
                  return (
                    <li key={c.id} className="flex gap-3 px-4 py-3">
                      <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-500" />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-medium">{c.title}</span>
                          <span className="font-mono text-xs text-muted-foreground">{c.id}</span>
                        </div>
                        <p className="text-sm leading-relaxed text-muted-foreground">{c.body}</p>
                      </div>
                      <Badge variant="outline" className="hidden shrink-0 sm:inline-flex">
                        <When /> {c.when}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Rules</CardTitle>
                <CardDescription>A pull request that breaks one is closed with a note saying which.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                {rules.map((r) => (
                  <div key={r.title} className="flex gap-3">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted">
                      <r.icon className="size-4" />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-medium">{r.title}</div>
                      <p className="text-sm leading-relaxed text-muted-foreground">{r.body}</p>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </section>

        {/* Private registries */}
        <section className="border-y bg-muted/30">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:items-center">
            <div className="space-y-4">
              <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Private registries</div>
              <h2 className="font-heading text-3xl font-semibold tracking-tight">Keep team skills in your own repo</h2>
              <p className="text-muted-foreground">
                The same layout works in any git repo, public or private, on any host corev connects to. Add it in corev under <span className="font-medium text-foreground">Skills → Marketplace → Registries</span>, with a deploy key or token if it's private.
              </p>
              <p className="text-muted-foreground">Nothing from a private registry is sent to this site. In corev-enterprise, an admin can allow approved registries only.</p>
            </div>
            <Card>
              <CardHeader>
                <CardDescription className="flex flex-wrap items-center gap-1 text-xs">
                  Skills <ChevronRight className="size-3" /> Marketplace <ChevronRight className="size-3" /> <span className="text-foreground">Registries</span>
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {skillRegistries.slice(0, 2).map((r) => (
                  <div key={r.name} className="flex items-center gap-3 rounded-lg border p-3">
                    <RegistryTile registry={r} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-mono text-xs font-medium">{r.name}</span>
                        {r.official && (
                          <Badge variant="secondary">
                            <BadgeCheck /> Official
                          </Badge>
                        )}
                        {r.kind === "private" && (
                          <Badge variant="outline" className="gap-1">
                            <Lock /> Private
                          </Badge>
                        )}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {r.skills} skills · synced {r.synced}
                      </div>
                    </div>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-2 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                  <FolderGit2 className="size-4 shrink-0" /> Any git URL with a skills/ folder
                  <span className="ml-auto flex items-center gap-2">
                    {registryHosts.map((b) => (
                      <BrandIcon key={b} brand={b} tone="mono" title={brandTitle(b)} />
                    ))}
                  </span>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>

        {/* Next */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <Card>
            <CardContent className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="font-heading text-lg font-semibold tracking-tight">Ready to open a pull request?</div>
                <p className="text-sm text-muted-foreground">Start from an existing skill: copying its folder is the quickest way to get the layout right.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={openRepo}>
                  {githubMark} Open {REGISTRY}
                </Button>
                <Button variant="outline" onClick={() => go("site-skills")}>
                  Browse skills <ArrowRight />
                </Button>
              </div>
            </CardContent>
          </Card>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

function SectionTitle({ kicker, title, body }: { kicker: string; title: string; body: string }) {
  return (
    <div className="mb-10 max-w-2xl space-y-3">
      <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{kicker}</div>
      <h2 className="font-heading text-3xl font-semibold tracking-tight">{title}</h2>
      <p className="text-muted-foreground">{body}</p>
    </div>
  );
}
