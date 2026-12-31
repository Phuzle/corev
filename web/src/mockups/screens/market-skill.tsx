// One marketplace skill: its text, files and versions; install, pin, update.
// The "skill-update" screen is this page with the Update dialog open.
import { cn } from "cn";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  CircleAlert,
  CircleArrowUp,
  CircleCheck,
  CircleDashed,
  Download,
  FileCode,
  Files,
  FileText,
  Fingerprint,
  FlaskConical,
  FolderSearch,
  Lock,
  Pin,
  PinOff,
  Scale,
  Search,
  ShieldCheck,
  Tag,
  Trash2,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { BrandIcon } from "@/components/brand-icon";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Toggle } from "@/components/ui/toggle";
import { type EvalFixture, marketSkillDetail, registryCategoryAgents, registryLanguageLabels, registryLanguagePaths, type RegistrySkill, registrySkills, skillRegistries, tagsOf, webhookFixtures } from "../data";
import { Code, PageHeader } from "../kit";
import { Hint, IconAction, IconTip, LoadFailed, StateBar, useMockParam } from "../lib/states";
import { useNav } from "../lib/nav";
import { InstallReviewDialog } from "./skill-install-review";
import { CategoryIcon, EvalsLine, LanguageIcon, LanguageMarks, Publisher } from "./skill-market";
import { SourceMark } from "./skill-sources";

type Installed = NonNullable<RegistrySkill["installed"]>;
type DiffKind = "ctx" | "add" | "del";

interface Detail {
  repo: string;
  checksum: string;
  size: string;
  agents: string[];
  paths: string[];
  files: { path: string; size: string }[];
  versions: { version: number; date: string; notes: string; checksum: string }[];
  changelog: string;
  skillMd: string;
  fixtures?: EvalFixture[];
  updateDiff?: { kind: DiffKind; text: string }[];
  updateFiles?: { path: string; added: number; removed: number }[];
}

const installedClass = "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";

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
  code: ({ children, className }) => <code className={cn("rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]", className)}>{children}</code>,
  pre: ({ children }) => (
    <pre className="my-4 overflow-x-auto rounded-lg border bg-muted/50 p-3 font-mono text-xs leading-relaxed [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-[1em]">{children}</pre>
  ),
  hr: () => <hr className="my-6" />,
};

function Rendered({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("text-sm text-foreground [&>*:first-child]:mt-0 [&>*:last-child]:mb-0", className)}>
      <Markdown remarkPlugins={[remarkGfm]} components={md}>
        {children}
      </Markdown>
    </div>
  );
}

/** Split SKILL.md into frontmatter pairs and the body. */
function splitSkillMd(text: string) {
  const [, fm = "", body = text] = text.split(/^---$/m);
  const pairs = fm
    .split("\n")
    .map((l) => l.match(/^(\w+):\s*(.*)$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => [m[1]!, m[2]!] as const);
  return { pairs, body: body.replace(/^\n+/, "") };
}

/** The changelog section for one version, without its heading. */
function changelogEntry(changelog: string, version: number) {
  const hit = changelog.split(/^## /m).find((p) => p.startsWith(`v${version} `));
  return hit ? hit.split("\n").slice(1).join("\n").trim() : "";
}

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h.toString(16).padStart(8, "0");
}

/** A shorter page for skills that only have a registry entry. */
function derive(s: RegistrySkill): Detail {
  const h = hash(s.name);
  const checksum = `sha256:${h.slice(0, 4)}…${h.slice(4, 8)}`;
  const tags = tagsOf(s);
  const agents = tags.category ? registryCategoryAgents[tags.category] : [];
  const paths = [...new Set(tags.languages.flatMap((l) => registryLanguagePaths[l] ?? [`**/*.${l}`]))];
  const reg = skillRegistries.find((r) => r.name === s.registry);
  const repo = reg?.kind === "private" ? `github.acme.dev/platform/corev-skills/skills/${s.name}` : `github.com/${s.registry}/tree/main/skills/${s.name}`;
  // "Pod security: root users, missing limits…" → one bullet per item.
  const list = s.description.replace(/\.$/, "").split(": ").pop()!;
  const bullets = list
    .split(/,\s*/)
    .map((b) => `- ${b.charAt(0).toUpperCase()}${b.slice(1)}.`)
    .join("\n");
  const skillMd = `---
name: ${s.name}
description: ${s.description}
${tags.languages.length ? `languages: [${tags.languages.join(", ")}]\npaths: [${paths.map((p) => `"${p}"`).join(", ")}]\nagents: [${agents.join(", ")}]\n` : ""}---

# ${s.name}

${s.description}

## What to look for

${bullets}

## How to report it

- Name the file and line, and suggest the smallest fix.
- Critical or major only when a user or an attacker can reach it.
`;
  return {
    repo,
    checksum,
    size: `${(3 + (parseInt(h.slice(0, 2), 16) % 60) / 10).toFixed(1)} kB`,
    agents,
    paths,
    files: [
      { path: "SKILL.md", size: `${(2 + (parseInt(h.slice(2, 4), 16) % 30) / 10).toFixed(1)} kB` },
      { path: "evals/README.md", size: "1.1 kB" },
    ],
    versions: [{ version: s.version, date: s.updated, notes: "Current release.", checksum }],
    changelog: `## v${s.version} · ${s.updated}\n- Current release. Earlier versions are in the registry's git history.`,
    skillMd,
  };
}

function detailFor(s: RegistrySkill): Detail {
  if (s.name === marketSkillDetail.name) return { ...marketSkillDetail, fixtures: webhookFixtures };
  return derive(s);
}

/** Made-up text for the files that aren't SKILL.md. */
function fileText(path: string, d: Detail) {
  if (path === "SKILL.md") return d.skillMd;
  if (path.includes("retry")) return "# Retry schedules\n\n| Attempt | Wait |\n| --- | --- |\n| 1 | 0 s |\n| 2 | 30 s, ±20% |\n| 3 | 2 min, ±20% |\n| 4 | 10 min, ±20% |\n\nStop after 6 attempts and move the event to the dead-letter queue.";
  if (path.includes("signatures")) return "# Signatures\n\n- HMAC-SHA256 over the raw body, before parsing.\n- Compare in constant time.\n- Accept the old and the new secret while a key is being replaced.";
  return "# Evals\n\nEach folder in fixtures/ holds a diff and the findings it should produce.";
}

const skillStates = [
  { value: "normal", label: "Normal" },
  { value: "untagged", label: "No category" },
  { value: "installed", label: "Installed" },
  { value: "loading", label: "Loading" },
  { value: "gone", label: "Empty (gone)" },
  { value: "error", label: "Error" },
  { value: "viewonly", label: "No permission" },
] as const;

export default function MarketSkillScreen() {
  const { params, go, screen } = useNav();
  const state = useMockParam(skillStates);
  // Opened from Browse the address names the skill; on its own, the state picks one that shows it.
  const name = params.skill || (screen === "skill-update" || state === "installed" ? "webhook-delivery" : state === "untagged" ? "commit-messages" : "k8s-hardening");
  const found = registrySkills.find((s) => s.name === name);
  const skill = found && state === "untagged" ? { ...found, untagged: true, installed: undefined } : found;
  const bar = screen === "market-skill" && <StateBar options={skillStates} className="mb-6" />;

  if (state === "loading")
    return (
      <>
        {bar}
        <div className="space-y-4" role="status" aria-label="Loading the skill">
          <Skeleton className="h-8 w-64 max-w-full" />
          <Skeleton className="h-4 w-96 max-w-full" />
          <Skeleton className="h-6 w-72 max-w-full" />
          <Skeleton className="mt-8 h-96 w-full rounded-xl" />
        </div>
      </>
    );
  if (state === "error")
    return (
      <>
        {bar}
        <LoadFailed title={`Couldn't load ${name}`}>Its source didn't answer.</LoadFailed>
      </>
    );
  if (!skill || state === "gone")
    return (
      <>
        {bar}
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>{name} is gone</EmptyTitle>
            <EmptyDescription>Its source no longer offers it.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => go("skill-market")}>
              <ArrowLeft /> Back to the Marketplace
            </Button>
          </EmptyContent>
        </Empty>
      </>
    );

  return (
    <>
      {bar}
      <SkillDetail key={`${skill.name}|${state}`} skill={skill} canInstall={state !== "viewonly"} />
    </>
  );
}

function FilesPanel({ d }: { d: Detail }) {
  const [path, setPath] = useState(d.files[0]!.path);
  return (
    <Card className="grid gap-0 py-0 md:grid-cols-[15rem_minmax(0,1fr)]">
      <ul className="border-b p-2 md:border-r md:border-b-0" aria-label="Files">
        {d.files.map((f) => (
          <li key={f.path}>
            <button
              type="button"
              aria-pressed={path === f.path}
              onClick={() => setPath(f.path)}
              className={cn("flex w-full items-center gap-2 rounded-md px-2 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50", path === f.path && "bg-muted font-medium")}
            >
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate font-mono text-xs" title={f.path}>
                {f.path}
              </span>
              <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{f.size}</span>
            </button>
          </li>
        ))}
      </ul>
      <pre className="min-w-0 p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">{fileText(path, d)}</pre>
    </Card>
  );
}

function SkillDetail({ skill: s, canInstall }: { skill: RegistrySkill; canInstall: boolean }) {
  const { screen } = useNav();
  const d = detailFor(s);
  const latest = s.version;
  const [installed, setInstalled] = useState<Installed | null>(s.installed ?? null);
  const [updateOpen, setUpdateOpen] = useState(() => screen === "skill-update" && !!s.installed && s.installed.version !== latest);
  const [installOpen, setInstallOpen] = useState(false);
  const [uninstallOpen, setUninstallOpen] = useState(false);
  const [raw, setRaw] = useState(false);

  const registry = skillRegistries.find((r) => r.name === s.registry);
  const hasUpdate = installed !== null && installed.version !== latest;
  const { pairs, body } = splitSkillMd(d.skillMd);
  const extra = pairs.filter(([k]) => k !== "name" && k !== "description");
  const tags = tagsOf(s);
  const why = canInstall ? null : "Needs skills.manage";

  const pin = (value: string) => {
    if (value === "unpinned") {
      setInstalled((i) => i && { ...i, pinned: false });
      toast.success(`Unpinned ${s.name}`, { description: "New versions show up as updates. Nothing changes until you review one." });
      return;
    }
    const version = Number(value);
    setInstalled({ version, pinned: true });
    toast.success(`Pinned ${s.name} to v${version}`, { description: version === installed?.version ? "It stays on this version." : `Switched from v${installed?.version} and stays there.` });
  };

  const update = (andPin: boolean) => {
    setInstalled({ version: latest, pinned: andPin });
    setUpdateOpen(false);
    toast.success(`Updated ${s.name} to v${latest}`, { description: andPin ? "Pinned to this version." : "Agents load the new version from the next run." });
  };

  const uninstall = () => {
    setInstalled(null);
    toast.info(`Uninstalled ${s.name}`, { description: "Agents stop loading it from the next run." });
  };

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-baseline gap-x-3">
            <span className="font-mono break-all">{s.name}</span>
            <span className="font-mono text-sm font-normal text-muted-foreground">v{latest}</span>
          </span>
        }
        description={s.description}
        actions={
          why ? (
            <IconTip label={why} name={`Install: ${why}`} className="cursor-not-allowed">
              <Button asChild variant="outline" className="pointer-events-none opacity-60">
                <span>
                  <Lock /> {installed ? "Installed" : "Install"}
                </span>
              </Button>
            </IconTip>
          ) : installed ? (
            <>
              {hasUpdate && (
                <Button onClick={() => setUpdateOpen(true)}>
                  <CircleArrowUp /> Update to v{latest}
                </Button>
              )}
              <Select value={installed.pinned ? String(installed.version) : "unpinned"} onValueChange={pin}>
                <SelectTrigger className="w-36" aria-label="Pin a version">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unpinned">
                    <PinOff /> Not pinned
                  </SelectItem>
                  <SelectSeparator />
                  {d.versions.map((v) => (
                    <SelectItem key={v.version} value={String(v.version)}>
                      <Pin /> Pin v{v.version}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <IconAction label="Uninstall" icon={<Trash2 />} onClick={() => setUninstallOpen(true)} />
            </>
          ) : (
            <Button onClick={() => setInstallOpen(true)}>
              <Download /> Install
            </Button>
          )
        }
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          {installed && (
            <Badge className={installedClass}>
              <Check /> Installed v{installed.version}
            </Badge>
          )}
          {tags.publisher ? (
            <Publisher name={tags.publisher} />
          ) : (
            <IconTip label="The source names no publisher." className="text-muted-foreground">
              <UserRound className="size-4" /> No publisher
            </IconTip>
          )}
          {registry && (
            <IconTip label={d.repo} name={`Source: ${d.repo}`} className="text-muted-foreground">
              <SourceMark source={registry} tone="mono" className="size-4" /> {s.registry}
            </IconTip>
          )}
          <span className={cn("inline-flex items-center gap-1.5", s.licence ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")}>
            <Scale className="size-4" /> {s.licence || "No licence stated"}
          </span>
          {tags.category && (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <CategoryIcon category={tags.category} className="size-4" /> {tags.category}
            </span>
          )}
          <LanguageMarks languages={tags.languages} />
          {s.untagged && (
            <IconTip label="The source gives no category or language. corev doesn't guess them." className="text-muted-foreground">
              <CircleDashed className="size-4" /> No category or language
            </IconTip>
          )}
        </div>
      </PageHeader>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
        <Tabs defaultValue="skill" className="min-w-0 gap-4">
          <div className="no-scrollbar -mx-4 overflow-x-auto overflow-y-hidden px-4 md:mx-0 md:px-0">
            <TabsList>
              <TabsTrigger value="skill" className="px-2.5">
                <BookOpen /> Text
              </TabsTrigger>
              <TabsTrigger value="files" className="px-2.5">
                <Files /> Files
                <span className="text-xs text-muted-foreground tabular-nums">{d.files.length}</span>
              </TabsTrigger>
              <TabsTrigger value="versions" className="px-2.5">
                <Tag /> Versions
                <span className="text-xs text-muted-foreground tabular-nums">{d.versions.length}</span>
              </TabsTrigger>
              {s.evals.seeded > 0 && (
                <TabsTrigger value="evals" className="px-2.5">
                  <FlaskConical /> Evals
                </TabsTrigger>
              )}
            </TabsList>
          </div>

          <TabsContent value="skill">
            <Card className="gap-0 py-0">
              <div className="flex items-center gap-2 border-b px-4 py-2">
                <span className="font-mono text-xs font-medium">SKILL.md</span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">~{Math.round(d.skillMd.length / 4)} tokens</span>
                <Toggle size="sm" variant="outline" pressed={raw} onPressedChange={setRaw}>
                  <FileCode /> Raw
                </Toggle>
              </div>
              {raw ? (
                <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed">{d.skillMd}</pre>
              ) : (
                <div className="space-y-4 px-4 py-4">
                  {extra.length > 0 && (
                    <dl className="grid gap-x-4 gap-y-1.5 rounded-lg border bg-muted/30 p-3 text-xs sm:grid-cols-[6rem_minmax(0,1fr)]">
                      {extra.map(([k, v]) => (
                        <div key={k} className="contents">
                          <dt className="text-muted-foreground">{k}</dt>
                          <dd className="mb-1.5 font-mono break-words sm:mb-0">{v.replace(/^\[|\]$/g, "")}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  <Rendered>{body}</Rendered>
                </div>
              )}
            </Card>
          </TabsContent>

          <TabsContent value="versions">
            <Card className="gap-0 py-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Version</TableHead>
                    <TableHead>Released</TableHead>
                    <TableHead>Changes</TableHead>
                    <TableHead>Checksum</TableHead>
                    <TableHead className="pr-4 text-right">
                      <span className="sr-only">Pin</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {d.versions.map((v) => {
                    const isInstalled = installed?.version === v.version;
                    const isPinned = isInstalled && installed?.pinned;
                    return (
                      <TableRow key={v.version}>
                        <TableCell className="pl-4">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-medium">v{v.version}</span>
                            {v.version === latest && <Badge variant="outline">Latest</Badge>}
                            {isInstalled && (
                              <Badge className={cn("gap-1", installedClass)}>
                                <Check /> Installed
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{v.date}</TableCell>
                        <TableCell className="min-w-56 whitespace-normal">{v.notes}</TableCell>
                        <TableCell>
                          <Code className="text-xs">{v.checksum}</Code>
                        </TableCell>
                        <TableCell className="pr-4 text-right">
                          {isPinned ? (
                            <Badge variant="secondary" className="gap-1">
                              <Pin /> Pinned
                            </Badge>
                          ) : installed && !why ? (
                            <Button size="xs" variant="outline" onClick={() => pin(String(v.version))}>
                              <Pin /> Pin this version
                            </Button>
                          ) : v.version === latest && !why ? (
                            <Button size="xs" variant="outline" onClick={() => setInstallOpen(true)}>
                              <Download /> Install
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </Card>
          </TabsContent>

          <TabsContent value="evals" className="space-y-4">
            <EvalsPanel s={s} fixtures={d.fixtures} />
          </TabsContent>

          <TabsContent value="files">
            <FilesPanel d={d} />
          </TabsContent>
        </Tabs>

        <aside>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-1">
                Used by
                <Hint about="when agents use this skill">These agents load it when a changed file matches a path. You can also pick it for one run.</Hint>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              {d.agents.length === 0 && (
                <p className="flex items-center gap-2 text-muted-foreground">
                  <Bot className="size-4" /> Any agent
                  <Hint about="skills without agents or paths">It names no agents or paths, so agents choose it from its description.</Hint>
                </p>
              )}
              {d.agents.length > 0 && (
                <ul className="space-y-2">
                  {d.agents.map((a) => (
                    <li key={a} className="flex items-center gap-2">
                      <Bot className="size-4 text-muted-foreground" /> {a}
                    </li>
                  ))}
                </ul>
              )}
              {d.paths.length > 0 && (
                <ul className="space-y-2">
                  {d.paths.map((p) => (
                    <li key={p} className="flex items-start gap-2">
                      <FolderSearch className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <Code className="text-xs break-all">{p}</Code>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex min-w-0 items-center gap-2 border-t pt-4 text-muted-foreground">
                <Fingerprint className="size-4 shrink-0" />
                <Code className="min-w-0 truncate text-xs">{d.checksum}</Code>
                <Hint about="the checksum">What you install is these exact files. A change at the source arrives as an update to review.</Hint>
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>

      <InstallReviewDialog open={installOpen} onOpenChange={setInstallOpen} variant={s.verified ? "clean" : "flagged"} skillName={s.name} />

      {installed && hasUpdate && (
        <UpdateDialog open={updateOpen} onOpenChange={setUpdateOpen} name={s.name} from={installed.version} to={latest} detail={d} onUpdate={update} />
      )}

      <AlertDialog open={uninstallOpen} onOpenChange={setUninstallOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Uninstall {s.name}?</AlertDialogTitle>
            <AlertDialogDescription>Agents stop loading it from the next run. You can install it again from the Marketplace.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={uninstall}>
              <Trash2 /> Uninstall
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const langName = (l: string) => registryLanguageLabels[l] ?? l;

function EvalStat({ label, value, detail, pct, tone }: { label: string; value: string; detail: string; pct: number; tone: "good" | "warn" }) {
  return (
    <div className="space-y-2 rounded-lg bg-muted/50 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-lg font-semibold tabular-nums">{value}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{Math.round(pct)}%</span>
      </div>
      <Progress
        value={pct}
        aria-label={label}
        className={cn("h-1.5", tone === "good" ? "*:data-[slot=progress-indicator]:bg-emerald-500" : "*:data-[slot=progress-indicator]:bg-amber-500")}
      />
      <div>
        <div className="text-xs font-medium">{label}</div>
        <div className="text-xs text-muted-foreground">{detail}</div>
      </div>
    </div>
  );
}

function EvalsPanel({ s, fixtures }: { s: RegistrySkill; fixtures?: EvalFixture[] }) {
  const e = s.evals;
  const cleanPassed = Math.max(0, e.clean - e.falsePositives);
  return (
    <>
      <Card size="sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FlaskConical className="size-4 text-muted-foreground" /> Eval results for v{s.version}
          </CardTitle>
          <CardDescription>
            Run by the registry's CI on every release: {e.seeded} seeded issues across PRs with known bugs, and {e.clean} clean PRs that should get no findings.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <EvalStat label="Seeded issues found" value={`${e.found}/${e.seeded}`} detail={`${e.seeded - e.found} missed`} pct={(e.found / e.seeded) * 100} tone="good" />
          <EvalStat label="Clean PRs passed" value={`${cleanPassed}/${e.clean}`} detail="No findings on a correct change" pct={(cleanPassed / e.clean) * 100} tone="good" />
          <EvalStat
            label="False positives"
            value={String(e.falsePositives)}
            detail={`Across ${e.clean} clean PRs`}
            pct={(e.falsePositives / e.clean) * 100}
            tone="warn"
          />
        </CardContent>
      </Card>

      {fixtures && (
        <Card className="gap-0 py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Fixture</TableHead>
                <TableHead>Language</TableHead>
                <TableHead className="pr-4 text-right">Result</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {fixtures.map((f) => (
                <TableRow key={f.name}>
                  <TableCell className="pl-4 font-mono text-xs">{f.name}</TableCell>
                  <TableCell className="text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <LanguageIcon lang={f.lang} tone="mono" className="size-3.5" /> {langName(f.lang)}
                    </span>
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    {f.seeded > 0 ? (
                      <Badge variant="outline" className={cn("tabular-nums", f.found === f.seeded ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400")}>
                        {f.found === f.seeded ? <CircleCheck /> : <CircleAlert />}
                        {f.found}/{f.seeded} found
                      </Badge>
                    ) : (
                      <Badge variant="outline" className={cn(f.fp > 0 ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400")}>
                        {f.fp > 0 ? <CircleAlert /> : <CircleCheck />}
                        clean · {f.fp} FP
                      </Badge>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <EvalsLine evals={e} /> ·
        <span className="flex items-center gap-1">
          <BrandIcon brand="claude" tone="mono" className="size-3.5" /> <span className="font-mono">claude-sonnet-5-5</span>
        </span>
      </p>
    </>
  );
}

function DiffRow({ kind, text }: { kind: DiffKind; text: string }) {
  const bg = kind === "add" ? "bg-emerald-500/10" : kind === "del" ? "bg-destructive/10" : "";
  const gutter = kind === "add" ? "bg-emerald-500/15" : kind === "del" ? "bg-destructive/15" : "";
  return (
    <tr className={bg}>
      <td
        className={cn(
          "w-8 border-r px-2 text-center align-top font-mono text-xs leading-5 select-none",
          gutter,
          kind === "add" ? "text-emerald-600 dark:text-emerald-400" : kind === "del" ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {kind === "add" ? "+" : kind === "del" ? "−" : " "}
      </td>
      <td className="px-3 font-mono text-xs leading-5 break-words whitespace-pre-wrap">{text || " "}</td>
    </tr>
  );
}

function UpdateDialog({
  open,
  onOpenChange,
  name,
  from,
  to,
  detail: d,
  onUpdate,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  name: string;
  from: number;
  to: number;
  detail: Detail;
  onUpdate: (andPin: boolean) => void;
}) {
  const released = d.versions.find((v) => v.version === to)?.date;
  const entry = changelogEntry(d.changelog, to);
  const skillFile = d.updateFiles?.find((f) => f.path === "SKILL.md");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            Update <span className="font-mono">{name}</span>
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="font-mono">
              v{from}
            </Badge>
            <ArrowRight className="size-3.5" />
            <Badge className="font-mono">v{to}</Badge>
            {released && <span>Released {released}</span>}
          </DialogDescription>
        </DialogHeader>

        <div className="-mx-4 min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-1">
          {d.updateFiles && (
            <section className="space-y-2">
              <h3 className="text-sm font-medium">
                {d.updateFiles.length} changed {d.updateFiles.length === 1 ? "file" : "files"}
              </h3>
              <ul className="divide-y rounded-lg border">
                {d.updateFiles.map((f) => (
                  <li key={f.path} className="flex items-center gap-2.5 px-3 py-2">
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">{f.path}</span>
                    <span className="shrink-0 font-mono text-xs tabular-nums">
                      <span className="text-emerald-600 dark:text-emerald-400">+{f.added}</span> <span className="text-destructive">−{f.removed}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {d.updateDiff && (
            <section className="space-y-2">
              <h3 className="text-sm font-medium">SKILL.md</h3>
              <div className="overflow-hidden rounded-lg border">
                <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium">SKILL.md</span>
                  {skillFile && (
                    <span className="font-mono text-xs">
                      <span className="text-emerald-600 dark:text-emerald-400">+{skillFile.added}</span> <span className="text-destructive">−{skillFile.removed}</span>
                    </span>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse">
                    <tbody>
                      {d.updateDiff.map((l, i) => (
                        <DiffRow key={i} kind={l.kind} text={l.text} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {entry && (
            <section className="space-y-2">
              <h3 className="text-sm font-medium">What's new in v{to}</h3>
              <div className="rounded-lg border px-3 py-2">
                <Rendered>{entry}</Rendered>
              </div>
            </section>
          )}

          <p className="flex items-start gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-800 dark:text-emerald-300">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" />
            Security and unslop checked the new version: nothing flagged
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Not now
          </Button>
          <Button variant="outline" onClick={() => onUpdate(true)}>
            <Pin /> Update and pin
          </Button>
          <Button onClick={() => onUpdate(false)}>
            <CircleArrowUp /> Update
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
