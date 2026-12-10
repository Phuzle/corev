// Marketplace tab of the Skills page: Browse (registry skills) and Registries.
import { cn } from "cn";
import {
  BadgeCheck,
  BookOpen,
  BookText,
  Braces,
  Check,
  CircleArrowUp,
  CircleCheck,
  CircleDashed,
  Clock,
  Container,
  Copy,
  CreditCard,
  Database,
  Download,
  EyeOff,
  FilterX,
  Flame,
  FlaskConical,
  GitBranch,
  Globe,
  KeyRound,
  KeySquare,
  Languages,
  Layers,
  LayoutGrid,
  Lock,
  LockOpen,
  type LucideIcon,
  Pin,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Tags,
  TestTubeDiagonal,
  Trash2,
  UserPlus,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { type BrandId, BrandIcon, brandTitle } from "@/components/brand-icon";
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
import { Card, CardAction, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia } from "@/components/ui/item";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { newRegistryProbe, registryLanguageLabels, registryLock, type RegistrySkill, registrySkills, skillCategories, type SkillCategory, skillRegistries, type SkillRegistry } from "../data";
import { Code, Locked, LockBadge, Monogram } from "../kit";
import { useNav } from "../lib/nav";
import { InstallReviewDialog } from "./skill-install-review";

type View = "browse" | "registries";
type Sort = "popular" | "updated";

const installedClass = "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";

const initials = (name: string) =>
  name
    .split(/[-/\s.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

const fmtInstalls = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n));

const langLabel = (l: string) => registryLanguageLabels[l] ?? l;

/** "3 days ago" → 3, for the "Recently updated" sort. */
function ageDays(s: string) {
  if (s === "yesterday") return 1;
  if (s === "today" || s === "just now") return 0;
  const m = s.match(/(\d+)\s+(day|week|month)/);
  if (!m) return 999;
  return Number(m[1]) * { day: 1, week: 7, month: 30 }[m[2] as "day" | "week" | "month"];
}

/** Repo-name part of a git URL: https://github.com/acme/x.git → acme/x */
function registryName(url: string) {
  const path = url
    .trim()
    .replace(/^[a-z]+:\/\//, "")
    .replace(/^[^@/]+@/, "")
    .replace(/\.git$/, "")
    .replace(/\/$/, "");
  const parts = path.split(/[/:]/).filter(Boolean);
  return parts.slice(-2).join("/") || "new-registry";
}

// ───────────────────────── shared bits (also used by the detail screen and the site) ─────────────────────────

/** Registry language ids that have a brand mark. SQL has none (lucide Database); "any" gets Languages. */
const languageBrands: Record<string, BrandId> = {
  typescript: "typescript",
  python: "python",
  go: "go",
  rust: "rust",
  yaml: "yaml",
  terraform: "terraform",
  graphql: "graphql",
  java: "java",
  kotlin: "kotlin",
};

/** A registry language's mark, the same size as a lucide icon. */
export function LanguageIcon({ lang, tone, className }: { lang: string; tone?: "color" | "mono"; className?: string }) {
  return <BrandIcon brand={languageBrands[lang]} tone={tone} fallback={lang === "sql" ? Database : lang === "any" ? Languages : Braces} className={className} />;
}

/** One icon per marketplace category. */
const categoryIcons: Record<SkillCategory, LucideIcon> = {
  Frameworks: Layers,
  Languages: Languages,
  Security: Shield,
  Infra: Container,
  Data: Database,
  Payments: CreditCard,
  Testing: TestTubeDiagonal,
  Docs: BookText,
};

export function CategoryIcon({ category, className }: { category: SkillCategory; className?: string }) {
  const Icon = categoryIcons[category];
  return <Icon className={className} />;
}

/** Git host of a registry URL. Self-hosted or unknown hosts have no brand. */
function registryHostBrand(url: string): BrandId | undefined {
  const host = url
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .split(/[/:]/)[0];
  if (/github/i.test(host)) return "github";
  if (/gitlab/i.test(host)) return "gitlab";
  if (/bitbucket/i.test(host)) return "bitbucket";
  if (/codeberg/i.test(host)) return "codeberg";
  if (/gitea/i.test(host)) return "gitea";
  if (/dev\.azure\.com|visualstudio\.com/i.test(host)) return "azuredevops";
  return undefined;
}

/** The git host's mark for a repo or registry URL; `fallback` (default Globe) for self-hosted or unknown hosts. */
export function GitHostIcon({ url, tone, fallback = Globe, className }: { url: string; tone?: "color" | "mono"; fallback?: LucideIcon; className?: string }) {
  const brand = registryHostBrand(url);
  return <BrandIcon brand={brand} tone={tone} fallback={fallback} title={brand && brandTitle(brand)} className={className} />;
}

/** A registry's git host in a small tile: the host's mark, or Server (private) / Globe (public) when it has none. */
export function RegistryTile({ registry, className }: { registry: Pick<SkillRegistry, "url" | "kind">; className?: string }) {
  const brand = registryHostBrand(registry.url);
  return (
    <span className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-md border bg-background", className)}>
      <BrandIcon brand={brand} fallback={registry.kind === "private" ? Server : Globe} title={brand ? brandTitle(brand) : registry.kind === "private" ? "Private git server" : "Git server"} />
    </span>
  );
}

export function VerifiedBadge({ className }: { className?: string }) {
  return (
    <Badge variant="outline" className={cn("gap-1 border-sky-500/30 text-sky-700 dark:text-sky-400", className)}>
      <BadgeCheck /> Verified
    </Badge>
  );
}

export function PrivateRegistryBadge({ registry }: { registry: string }) {
  return (
    <Badge variant="secondary" className="max-w-full gap-1 font-normal">
      <Lock /> <span className="truncate">{registry} · private</span>
    </Badge>
  );
}

export function EvalsLine({ evals, className }: { evals: RegistrySkill["evals"]; className?: string }) {
  return (
    <span className={cn("flex items-center gap-1", className)}>
      <FlaskConical className="size-3.5 shrink-0" />
      <span>
        <span className="font-medium text-foreground/80 tabular-nums">
          {evals.found}/{evals.seeded}
        </span>{" "}
        found · {evals.falsePositives === 0 ? "no false positives" : `${evals.falsePositives} false ${evals.falsePositives === 1 ? "positive" : "positives"}`}
      </span>
    </span>
  );
}

export function LanguageChips({ languages }: { languages: string[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {languages.map((l) => (
        <Badge key={l} variant="outline" className="font-normal">
          <LanguageIcon lang={l} className="size-3" />
          {l === "any" ? "Any language" : langLabel(l)}
        </Badge>
      ))}
    </div>
  );
}

// ───────────────────────── Marketplace ─────────────────────────

export function Marketplace({ initialView = "browse" }: { initialView?: View }) {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const [view, setView] = useState<View>(initialView);
  // Private registries belong to the org, so Personal never sees them.
  const [registries, setRegistries] = useState<SkillRegistry[]>(() => skillRegistries.filter((r) => enterprise || r.kind === "public"));
  const [approvedOnlyPersonal, setApprovedOnlyPersonal] = useState(false);
  const approvedOnly = enterprise ? registryLock.enterprise.locked : approvedOnlyPersonal;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup type="single" variant="outline" spacing={0} value={view} onValueChange={(v) => v && setView(v as View)} aria-label="Marketplace view">
          <ToggleGroupItem value="browse" className="px-3">
            <LayoutGrid /> Browse
          </ToggleGroupItem>
          <ToggleGroupItem value="registries" className="px-3">
            <Server /> Registries
            <span className="text-xs text-muted-foreground tabular-nums">{registries.length}</span>
          </ToggleGroupItem>
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">
          {enterprise ? "Installs apply to everyone in Acme Inc." : "Installs apply to this workspace."}
        </p>
      </div>

      {view === "browse" ? (
        <Browse registries={registries} approvedOnly={approvedOnly} />
      ) : (
        <Registries registries={registries} setRegistries={setRegistries} approvedOnly={approvedOnly} setApprovedOnly={setApprovedOnlyPersonal} />
      )}
    </div>
  );
}

// ───────────────────────── Browse ─────────────────────────

function Browse({ registries, approvedOnly }: { registries: SkillRegistry[]; approvedOnly: boolean }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<SkillCategory | "all">("all");
  const [language, setLanguage] = useState("all");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [installedOnly, setInstalledOnly] = useState(false);
  const [sort, setSort] = useState<Sort>("popular");
  const [installing, setInstalling] = useState<RegistrySkill | null>(null);

  const available = registrySkills.filter((s) => {
    const reg = registries.find((r) => r.name === s.registry);
    return reg && (!approvedOnly || reg.approved);
  });
  const languages = [...new Set(available.flatMap((s) => s.languages))].filter((l) => l !== "any").sort((a, b) => langLabel(a).localeCompare(langLabel(b)));

  const q = query.trim().toLowerCase();
  const rows = available
    .filter(
      (s) =>
        (category === "all" || s.category === category) &&
        (language === "all" || s.languages.includes(language) || s.languages.includes("any")) &&
        (!verifiedOnly || s.verified) &&
        (!installedOnly || s.installed) &&
        (!q || s.name.includes(q) || s.description.toLowerCase().includes(q) || s.author.toLowerCase().includes(q)),
    )
    .sort((a, b) => (sort === "popular" ? b.installs - a.installs : ageDays(a.updated) - ageDays(b.updated)));

  const filtered = q || category !== "all" || language !== "all" || verifiedOnly || installedOnly;
  const clear = () => {
    setQuery("");
    setCategory("all");
    setLanguage("all");
    setVerifiedOnly(false);
    setInstalledOnly(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          <InputGroup className="min-w-0 flex-1 sm:max-w-sm">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search the marketplace" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the marketplace" />
          </InputGroup>
          <Select value={sort} onValueChange={(v) => setSort(v as Sort)}>
            <SelectTrigger className="ml-auto w-36 shrink-0 sm:w-44" aria-label="Sort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="popular">
                <Flame /> Popular
              </SelectItem>
              <SelectItem value="updated">
                <Clock /> Recently updated
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <Select value={category} onValueChange={(v) => setCategory(v as SkillCategory | "all")}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Category">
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
          <Select value={language} onValueChange={setLanguage}>
            <SelectTrigger className="w-full sm:w-40" aria-label="Language">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                <Languages /> All languages
              </SelectItem>
              {languages.map((l) => (
                <SelectItem key={l} value={l}>
                  <LanguageIcon lang={l} /> {langLabel(l)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Toggle variant="outline" pressed={verifiedOnly} onPressedChange={setVerifiedOnly}>
            <BadgeCheck /> Verified only
          </Toggle>
          <Toggle variant="outline" pressed={installedOnly} onPressedChange={setInstalledOnly}>
            <Check /> Installed only
          </Toggle>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="tabular-nums">{filtered ? `${rows.length} of ${available.length} skills` : `${available.length} skills`}</span>
        {filtered && (
          <Button variant="ghost" size="xs" onClick={clear}>
            <FilterX /> Clear filters
          </Button>
        )}
      </div>

      {rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Search />
            </EmptyMedia>
            <EmptyTitle>No skills match</EmptyTitle>
            <EmptyDescription>Try another search, or clear the filters.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((s) => (
            <SkillCard key={s.name} s={s} registry={registries.find((r) => r.name === s.registry)} onInstall={() => setInstalling(s)} />
          ))}
        </div>
      )}

      <InstallReviewDialog
        open={installing !== null}
        onOpenChange={(o) => !o && setInstalling(null)}
        variant={installing?.verified ? "clean" : "flagged"}
        skillName={installing?.name}
      />
    </div>
  );
}

function SkillCard({ s, registry, onInstall }: { s: RegistrySkill; registry?: SkillRegistry; onInstall: () => void }) {
  const { href, go } = useNav();
  const inst = s.installed;
  const canUpdate = inst && !inst.pinned && inst.version !== s.version;

  return (
    <Card size="sm" className="relative transition-shadow hover:ring-foreground/25 has-[a[data-card-link]:focus-visible]:ring-2 has-[a[data-card-link]:focus-visible]:ring-ring">
      {/* The whole card opens the skill; the footer sits above this link. */}
      <a
        data-card-link
        href={href("market-skill", { skill: s.name })}
        onClick={(e) => {
          e.preventDefault();
          go("market-skill", { skill: s.name });
        }}
        aria-label={s.name}
        className="absolute inset-0 rounded-xl outline-none"
      />
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <Monogram text={initials(s.name)} />
          <span className="min-w-0 truncate font-mono group-hover/card:underline">{s.name}</span>
        </CardTitle>
        <CardAction>
          <Badge variant="outline" className="font-mono">
            {s.version}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2.5">
        <p className="line-clamp-2 text-muted-foreground">{s.description}</p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="font-medium">{s.author}</span>
          {s.verified && <VerifiedBadge />}
          <span className="flex items-center gap-1 text-muted-foreground">
            <Scale className="size-3.5" /> {s.licence}
          </span>
        </div>
        <LanguageChips languages={s.languages} />
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <Download className="size-3.5" />
            <span className="font-medium text-foreground/80 tabular-nums">{fmtInstalls(s.installs)}</span> installs
          </span>
          <EvalsLine evals={s.evals} />
        </div>
        {registry?.kind === "private" && (
          <div>
            <PrivateRegistryBadge registry={s.registry} />
          </div>
        )}
      </CardContent>
      <CardFooter className="relative z-10 flex-wrap justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {!inst && (
            <Button size="sm" variant="outline" onClick={onInstall}>
              <Download /> Install
            </Button>
          )}
          {inst && inst.pinned && (
            <Badge variant="secondary" className="gap-1">
              <Pin /> Pinned {inst.version}
            </Badge>
          )}
          {inst && !inst.pinned && (
            <Badge className={cn("gap-1", installedClass)}>
              <Check /> Installed {inst.version}
            </Badge>
          )}
          {canUpdate && (
            <Button size="sm" onClick={() => go("skill-update", { skill: s.name })}>
              <CircleArrowUp /> Update to {s.version}
            </Button>
          )}
        </div>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Clock className="size-3.5" /> {s.updated}
        </span>
      </CardFooter>
    </Card>
  );
}

// ───────────────────────── Registries ─────────────────────────

export function Registries({
  registries,
  setRegistries,
  approvedOnly,
  setApprovedOnly,
}: {
  registries: SkillRegistry[];
  setRegistries: (fn: (r: SkillRegistry[]) => SkillRegistry[]) => void;
  approvedOnly: boolean;
  setApprovedOnly: (v: boolean) => void;
}) {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const lock = registryLock.enterprise;
  const [syncing, setSyncing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<SkillRegistry | null>(null);

  const update = (name: string, patch: Partial<SkillRegistry>) => setRegistries((rs) => rs.map((r) => (r.name === name ? { ...r, ...patch } : r)));

  const sync = (r: SkillRegistry) => {
    setSyncing(r.name);
    setTimeout(() => {
      setSyncing(null);
      update(r.name, { synced: "just now" });
      toast.info(`Synced ${r.name}`, { description: `${r.skills} skills · no changes since the last sync` });
    }, 1200);
  };

  const approve = (r: SkillRegistry) => {
    update(r.name, { approved: true });
    toast.success(`Approved ${r.name}`, { description: `Its ${r.skills} skills now show in the Marketplace.` });
  };

  const remove = (r: SkillRegistry) => {
    setRegistries((rs) => rs.filter((x) => x.name !== r.name));
    toast.success(`Removed ${r.name}`, { description: "Skills installed from it stay installed but stop getting updates." });
  };

  return (
    <div className="space-y-4">
      <Card size="sm">
        <CardContent>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldTitle className="flex flex-wrap items-center gap-2">
                <ShieldCheck className="size-4 text-muted-foreground" />
                Approved registries only
                {enterprise && <LockBadge layer={lock.layer} by={lock.by} />}
              </FieldTitle>
              <FieldDescription>
                {enterprise
                  ? "Skills from registries an admin hasn't approved stay hidden for everyone in Acme Inc."
                  : "Hide skills from registries you haven't approved in this workspace."}
              </FieldDescription>
            </FieldContent>
            {enterprise ? (
              <Locked layer={lock.layer} by={lock.by}>
                <Switch checked={lock.locked} disabled aria-label="Approved registries only" />
              </Locked>
            ) : (
              <Switch
                checked={approvedOnly}
                onCheckedChange={(v) => {
                  setApprovedOnly(v);
                  toast.info(v ? "Showing approved registries only" : "Showing every registry");
                }}
                aria-label="Approved registries only"
              />
            )}
          </Field>
        </CardContent>
      </Card>

      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Git repos with an index.json at the root. corev only reads them.</p>
        <AddRegistryDialog onAdd={(r) => setRegistries((rs) => [...rs, r])} />
      </div>

      {registries.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Server />
            </EmptyMedia>
            <EmptyTitle>No registries</EmptyTitle>
            <EmptyDescription>Add a git URL to browse its skills here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ItemGroup className="gap-2">
          {registries.map((r) => {
            const hidden = approvedOnly && !r.approved;
            return (
              <Item key={r.name} variant="outline" role="listitem" className={cn("items-start bg-card", hidden && "bg-muted/30")}>
                <ItemMedia>
                  <RegistryTile registry={r} />
                </ItemMedia>
                <ItemContent className="min-w-0 basis-60 gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-medium break-all">{r.name}</span>
                    {r.official && (
                      <Badge variant="outline" className="gap-1 border-sky-500/30 text-sky-700 dark:text-sky-400">
                        <BadgeCheck /> Official
                      </Badge>
                    )}
                    {r.kind === "private" ? (
                      <Badge variant="secondary" className="gap-1">
                        <Lock /> Private
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="gap-1">
                        <Globe /> Public
                      </Badge>
                    )}
                  </div>
                  <p className="truncate font-mono text-xs text-muted-foreground" title={r.url}>
                    {r.url}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <BookOpen className="size-3" />
                      <span className="font-medium text-foreground/80 tabular-nums">{r.skills}</span> skills
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="size-3" /> {r.synced === "never" ? "Never synced" : `Synced ${r.synced}`}
                    </span>
                    {r.auth && (
                      <span className="flex items-center gap-1">
                        <KeyRound className="size-3" /> {r.auth}
                      </span>
                    )}
                    {enterprise && r.addedBy && (
                      <span className="flex items-center gap-1">
                        <UserPlus className="size-3" /> Added by {r.addedBy}
                      </span>
                    )}
                  </div>
                  {r.approved ? (
                    <p className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                      <CircleCheck className="size-3.5" /> Approved
                    </p>
                  ) : hidden ? (
                    <p className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                      <EyeOff className="size-3.5" /> Not approved: its skills are hidden
                    </p>
                  ) : (
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">
                      <CircleDashed className="size-3.5" /> Not approved
                    </p>
                  )}
                </ItemContent>
                <ItemActions className="flex-wrap">
                  {!r.approved && (
                    <Button size="sm" onClick={() => approve(r)}>
                      <Check /> Approve
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => sync(r)} disabled={syncing === r.name}>
                    {syncing === r.name ? <Spinner /> : <RefreshCw />} Sync
                  </Button>
                  {!r.official && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button size="icon-sm" variant="ghost" aria-label={`Remove ${r.name}`} onClick={() => setRemoving(r)}>
                          <Trash2 />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>Remove registry</TooltipContent>
                    </Tooltip>
                  )}
                </ItemActions>
              </Item>
            );
          })}
        </ItemGroup>
      )}

      <AlertDialog open={removing !== null} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removing?.name}?</AlertDialogTitle>
            <AlertDialogDescription>Its skills leave the Marketplace. Skills you installed from it stay installed but stop getting updates.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => removing && remove(removing)}>
              <Trash2 /> Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

type Auth = "none" | "deploy-key" | "token";

function AddRegistryDialog({ onAdd }: { onAdd: (r: SkillRegistry) => void }) {
  const { edition } = useNav();
  const enterprise = edition === "enterprise";
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [branch, setBranch] = useState("main");
  const [auth, setAuth] = useState<Auth>("none");
  const [token, setToken] = useState("");
  const [test, setTest] = useState<"idle" | "running" | "ok">("idle");

  const reset = () => {
    setUrl("");
    setBranch("main");
    setAuth("none");
    setToken("");
    setTest("idle");
  };

  const runTest = () => {
    setTest("running");
    setTimeout(() => setTest("ok"), 1100);
  };

  const add = () => {
    const name = registryName(url);
    onAdd({
      name,
      url: url.trim(),
      kind: auth === "none" ? "public" : "private",
      skills: newRegistryProbe.skills,
      synced: "just now",
      approved: !enterprise,
      addedBy: enterprise ? "Maya Chen" : undefined,
      auth: auth === "deploy-key" ? `deploy key ····${newRegistryProbe.keyTail}` : auth === "token" ? "token ····8f2a" : undefined,
    });
    toast.success(`Added ${name}`, { description: enterprise ? `Approve it to show its ${newRegistryProbe.skills} skills.` : `${newRegistryProbe.skills} skills added to the Marketplace.` });
    setOpen(false);
    reset();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" className="shrink-0">
          <Plus /> Add registry
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a registry</DialogTitle>
          <DialogDescription>Any git repo with an index.json at the root. corev reads it on each sync and never pushes.</DialogDescription>
        </DialogHeader>
        <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4 pb-1">
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="reg-url">Git URL</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <GitHostIcon url={url} />
                </InputGroupAddon>
                <InputGroupInput
                  id="reg-url"
                  placeholder="https://github.com/acme/corev-skills"
                  className="font-mono text-xs md:text-xs"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setTest("idle");
                  }}
                />
              </InputGroup>
            </Field>
            <Field>
              <FieldLabel htmlFor="reg-branch">Branch</FieldLabel>
              <InputGroup className="sm:w-48">
                <InputGroupAddon>
                  <GitBranch />
                </InputGroupAddon>
                <InputGroupInput id="reg-branch" className="font-mono text-xs md:text-xs" value={branch} onChange={(e) => setBranch(e.target.value)} />
              </InputGroup>
            </Field>
            <Field>
              <FieldTitle id="reg-auth-label">Authentication</FieldTitle>
              <ToggleGroup
                type="single"
                variant="outline"
                spacing={0}
                value={auth}
                onValueChange={(v) => {
                  if (!v) return;
                  setAuth(v as Auth);
                  setTest("idle");
                }}
                aria-labelledby="reg-auth-label"
                className="w-full sm:w-fit"
              >
                <ToggleGroupItem value="none" className="flex-1 sm:flex-none">
                  <LockOpen /> None
                </ToggleGroupItem>
                <ToggleGroupItem value="deploy-key" className="flex-1 sm:flex-none">
                  <KeyRound /> Deploy key
                </ToggleGroupItem>
                <ToggleGroupItem value="token" className="flex-1 sm:flex-none">
                  <KeySquare /> Token
                </ToggleGroupItem>
              </ToggleGroup>
              {auth === "none" && <FieldDescription>For public repos.</FieldDescription>}
            </Field>
            {auth === "deploy-key" && (
              <Field>
                <FieldTitle>Public key</FieldTitle>
                <div className="flex items-start gap-2">
                  <Code className="min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-xs break-all">{newRegistryProbe.publicKey}</Code>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button variant="outline" size="icon" aria-label="Copy public key" onClick={() => toast.success("Copied the public key")}>
                        <Copy />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Copy public key</TooltipContent>
                  </Tooltip>
                </div>
                <FieldDescription>Add it to the repo as a read-only deploy key. corev keeps the private half.</FieldDescription>
              </Field>
            )}
            {auth === "token" && (
              <Field>
                <FieldLabel htmlFor="reg-token">Access token</FieldLabel>
                <Input id="reg-token" type="password" autoComplete="off" placeholder="Read access to this repo only" value={token} onChange={(e) => setToken(e.target.value)} />
                <FieldDescription>Stored encrypted. It's never shown again.</FieldDescription>
              </Field>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="sm" onClick={runTest} disabled={!url.trim() || test === "running"}>
                {test === "running" ? <Spinner /> : <Zap />} Test
              </Button>
              {test === "ok" && (
                <span className="flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
                  <CircleCheck className="size-4" /> Found index.json · {newRegistryProbe.skills} skills
                </span>
              )}
              {test === "idle" && <span className="text-xs text-muted-foreground">Checks the URL, branch and access.</span>}
            </div>
            {enterprise && <FieldDescription>New registries start unapproved. Their skills stay hidden until an admin approves them.</FieldDescription>}
          </FieldGroup>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button onClick={add} disabled={!url.trim()}>
            <Plus /> Add registry
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
