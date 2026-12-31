// One marketplace skill: its text, files and the versions corev knows, and installing, updating or approving it.
// Built from the mockup's market-skill.tsx. What a publisher wrote is shown as plain text, for exactly the
// checksum that installing or updating would save (shownChecksum).
import { spelledOut } from "@shared/hidden-text";
import { type MarketState, shownChecksum } from "@shared/skill-market";
import type { MarketSkillText } from "@shared/skill-sources";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArrowLeft,
  Ban,
  BookOpen,
  Bot,
  CircleArrowUp,
  CircleDashed,
  Download,
  FileCode,
  Files,
  FileText,
  Fingerprint,
  FolderSearch,
  Library,
  Lock,
  type LucideIcon,
  RefreshCw,
  RotateCw,
  Scale,
  Search,
  Server,
  ShieldAlert,
  Tag,
  Trash2,
  TriangleAlert,
  Unplug,
  UserCheck,
  UserRound,
  WifiOff,
  Zap,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { useCrumb } from "@/app/crumbs";
import { Code, PageHeader } from "@/components/kit";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCan } from "@/lib/can";
import { Need } from "@/lib/can-gate";
import { ago, api, ApiError, qk, useWsMutation, wsPath } from "@/lib/client";
import { triggerText, useWs } from "../lib";
import { marketSkillRoute } from "../routes";
import { shortPin, SOURCE_AREAS } from "../sources/api";
import { SourceMark } from "../sources/marks";
import { PlainText } from "../sources/plain-text";
import { InstallReviewDialog, isScript, type ReviewRequest } from "../sources/review";
import { type MarketSkill, useMarket } from "./data";
import { CategoryIcon, InstallBadge, LanguageMarks, Publisher } from "./marks";
import { Hint, IconTip } from "@/components/tips";

const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} kB`);
const amber = "text-amber-600 dark:text-amber-400";

export default function MarketSkillPage() {
  const ws = useWs();
  const { source, name } = marketSkillRoute.useParams();
  const market = useMarket(ws);
  const ref = `${source}/${name}`;
  useCrumb(ref);

  if (market.loading)
    return (
      <div className="space-y-4" role="status" aria-label="Loading the skill">
        <Skeleton className="h-8 w-64 max-w-full" />
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-6 w-72 max-w-full" />
        <Skeleton className="mt-8 h-96 w-full rounded-xl" />
      </div>
    );
  if (market.error)
    return (
      <Alert variant="destructive">
        <TriangleAlert />
        <AlertTitle>Couldn't load {ref}</AlertTitle>
        <AlertDescription>
          <p>{market.error.message}</p>
          <Button size="sm" variant="outline" className="mt-3 text-foreground" onClick={market.retry}>
            <RotateCw /> Try again
          </Button>
        </AlertDescription>
      </Alert>
    );

  const s = market.find(source, name);
  const state: MarketState = s?.state ?? "no-source";
  const why = nothingToShow[state];
  // A revoked skill that isn't installed still gets its page: the reason is what matters there.
  if (!s || why) return <Nothing ws={ws} name={ref} what={why ?? nothingToShow["no-source"]!} installed={market.installOf.has(ref)} />;
  return <SkillDetail key={ref} ws={ws} s={s} />;
}

const nothingToShow: Partial<Record<MarketState, { icon: LucideIcon; title: (name: string) => string; text: string; sources?: boolean }>> = {
  "no-source": { icon: Unplug, title: (n) => `${n} has no source here`, text: "Its source was removed, or never added to this workspace.", sources: true },
  blocked: { icon: Lock, title: (n) => `Your policy blocks ${n}`, text: "skills.sources allows the marketplace only, so skills from git repos and private servers can't be installed or updated.", sources: true },
  "source-waiting": { icon: UserCheck, title: (n) => `The source of ${n} waits for approval`, text: "corev doesn't read a source, or show its skills, before an admin approves it.", sources: true },
  unread: { icon: WifiOff, title: (n) => `${n} hasn't been read yet`, text: "corev hasn't been able to read its source so far. Check it under Sources.", sources: true },
  gone: { icon: Search, title: (n) => `${n} is gone`, text: "Its source doesn't offer it. The source's card says what it left out, and why.", sources: true },
};

/** The states with no skill to show. */
function Nothing({ ws, name, what, installed }: { ws: string; name: string; what: NonNullable<(typeof nothingToShow)[MarketState]>; installed: boolean }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <what.icon />
        </EmptyMedia>
        <EmptyTitle className="break-all">{what.title(name)}</EmptyTitle>
        <EmptyDescription>
          {what.text} {installed && "It's installed: your copy stays as it is, in the library."}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row flex-wrap justify-center">
        <Button variant="outline" asChild>
          <Link to="/w/$ws/skills" params={{ ws }} search={{ tab: "market" }}>
            <ArrowLeft /> Back to the Marketplace
          </Link>
        </Button>
        {what.sources && (
          <Button variant="outline" asChild>
            <Link to="/w/$ws/skills" params={{ ws }} search={{ tab: "market", view: "sources" }}>
              <Server /> Sources
            </Link>
          </Button>
        )}
        {installed && (
          <Button variant="outline" asChild>
            <Link to="/w/$ws/skills/$name" params={{ ws, name }}>
              <Library /> Open in the library
            </Link>
          </Button>
        )}
      </EmptyContent>
    </Empty>
  );
}

function SkillDetail({ ws, s }: { ws: string; s: MarketSkill }) {
  const { offer, install, update, source, state } = s;
  const qc = useQueryClient();
  const can = useCan(ws);
  const [reviewing, setReviewing] = useState<ReviewRequest | null>(null);
  const [uninstalling, setUninstalling] = useState(false);

  const checksum = shownChecksum(state, s);
  const text = useQuery({
    queryKey: qk(ws, "market-text", source.id, s.name, checksum),
    queryFn: () => api<MarketSkillText>(wsPath(ws, `/skill-sources/${encodeURIComponent(source.id)}/text`), { body: { name: s.name, checksum } }),
    enabled: checksum !== null,
    retry: false,
    staleTime: Infinity,
  });
  // The source moved on: what it offers now may already be known, and then this page shows that instead.
  const moved = text.error instanceof ApiError && text.error.status === 409;
  useEffect(() => {
    if (moved) void qc.invalidateQueries({ queryKey: qk(ws, "skill-sources", "offers") });
  }, [moved, qc, ws]);

  const check = useWsMutation(ws, () => api<{ updates: string[]; error?: string }>(wsPath(ws, `/skill-sources/${encodeURIComponent(source.id)}/check`), { method: "POST" }), {
    invalidate: SOURCE_AREAS,
    onSuccess: (r) => {
      if (r.error) toast.error(`Couldn't reach ${source.name}`, { description: r.error });
      else toast.success(`Checked ${source.name}`, { description: r.updates.includes(s.ref) ? "The new version waits for your review." : undefined });
    },
  });
  const approve = useWsMutation(ws, () => api(wsPath(ws, "/skill-installs/approve"), { body: { ref: s.ref } }), { invalidate: SOURCE_AREAS, success: `Approved ${s.ref}: it can be turned on` });
  const uninstall = useWsMutation(ws, () => api(wsPath(ws, "/skill-installs/uninstall"), { body: { ref: s.ref } }), {
    invalidate: SOURCE_AREAS,
    success: `Uninstalled ${s.ref}: agents stop loading it from the next run`,
    onSettled: () => setUninstalling(false),
  });

  const facts = text.data?.facts;
  const description = offer?.description || facts?.description;
  const licence = offer ? offer.licence : install?.licence;
  const author = offer ? offer.author : install?.author;
  // Installed from another source that had this name: this one's copy replaces it through an install.
  const elsewhere = !!install && install.source_id !== source.id;
  const canCheck = can("skills.manage") && source.scope === "workspace";
  const checkButton = (label: string) =>
    canCheck && (
      <Button size="sm" variant="outline" className="text-foreground" onClick={() => check.mutate()} disabled={check.isPending}>
        {check.isPending ? <Spinner /> : <RefreshCw />} {label}
      </Button>
    );
  const files = text.data
    ? text.data.files.map((f) => ({ path: f.path, bytes: new Blob([f.text]).size, text: f.text }))
    : (offer && offer.checksum === checksum ? offer.files : []).map((f) => ({ ...f, text: undefined }));
  const versions = versionsOf(s);
  // The version of the text below, which for a revoked or waiting skill isn't the source's newest.
  const version = checksum === null ? offer?.version : versions.find((v) => v.checksum === checksum)?.version;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-baseline gap-x-3">
            <span className="font-mono break-all">{s.ref}</span>
            {version != null && <span className="font-mono text-sm font-normal text-muted-foreground">v{version}</span>}
          </span>
        }
        description={description && <PlainText text={description} />}
        actions={
          <>
            {(state === "available" || (state === "changed" && elsewhere)) && (
              <Need ws={ws} perm="skills.manage">
                <Button onClick={() => setReviewing({ kind: "source", sourceId: source.id, source, names: [s.name], seen: checksum ?? undefined })}>
                  <Download /> {install ? "Install this one" : "Install"}
                </Button>
              </Need>
            )}
            {state === "approval" && (
              <Need ws={ws} perm="policy.manage">
                {/* What's approved is the text below, so it has to be readable first. */}
                <Button onClick={() => approve.mutate()} disabled={approve.isPending || !text.data}>
                  {approve.isPending ? <Spinner /> : <UserCheck />} Approve this version
                </Button>
              </Need>
            )}
            {install && update && state !== "revoked" && (
              <Need ws={ws} perm="skills.manage">
                {can("skills.manage") ? (
                  <Button variant={state === "approval" ? "outline" : "default"} asChild>
                    <Link to="/w/$ws/skills/$name/update" params={{ ws, name: s.ref }}>
                      <CircleArrowUp /> Review update
                    </Link>
                  </Button>
                ) : (
                  <Button>
                    <CircleArrowUp /> Review update
                  </Button>
                )}
              </Need>
            )}
            {install && (
              <>
                <Button variant="outline" asChild>
                  <Link to="/w/$ws/skills/$name" params={{ ws, name: s.ref }}>
                    <Library /> In your library
                  </Link>
                </Button>
                <Need ws={ws} perm="skills.manage">
                  <Button variant="ghost" size="icon" aria-label={`Uninstall ${s.ref}`} title="Uninstall" onClick={() => setUninstalling(true)}>
                    <Trash2 />
                  </Button>
                </Need>
              </>
            )}
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          {(state === "revoked" || state === "approval") && <InstallBadge state={state} />}
          {install && <InstallBadge state="installed" version={install.kind === "server" ? install.version : undefined} />}
          {install && update && <InstallBadge state="update" />}
          {offer &&
            (offer.publisher ? (
              <Publisher name={offer.publisher} />
            ) : (
              <IconTip label="The source names no publisher." className="text-muted-foreground">
                <UserRound className="size-4" /> No publisher
              </IconTip>
            ))}
          {author && author !== offer?.publisher && <span className="max-w-full truncate text-muted-foreground">By {spelledOut(author)}</span>}
          <IconTip label={source.url} name={`Source: ${source.url}`} className="max-w-full text-muted-foreground">
            <SourceMark source={source} tone="mono" className="size-4" /> <span className="truncate">{source.name}</span>
          </IconTip>
          <span className={cn("inline-flex min-w-0 items-center gap-1.5", licence ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400")}>
            <Scale className="size-4 shrink-0" /> <span className="truncate">{licence ? spelledOut(licence) : "No licence stated"}</span>
          </span>
          {offer?.category && (
            <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <CategoryIcon category={offer.category} className="size-4 shrink-0" /> <span className="truncate">{spelledOut(offer.category)}</span>
            </span>
          )}
          {!!offer?.languages.length && <LanguageMarks languages={offer.languages} />}
          {offer && offer.status !== "revoked" && !offer.category && !offer.languages.length && (
            <IconTip label="The source gives no category or language. corev doesn't guess them." className="text-muted-foreground">
              <CircleDashed className="size-4" /> No category or language
            </IconTip>
          )}
        </div>
      </PageHeader>

      <div className="mb-6 space-y-3 empty:hidden">
        {state === "revoked" && (
          <Notice icon={ShieldAlert} tone="bad" title="Revoked by its source">
            <p>
              {offer?.reason ? <PlainText text={offer.reason} /> : "The source gave no reason."}{" "}
              {install ? "It can't be updated any more. Your copy, which you read here, stays as it was, and stays on if it's on: turn it off or uninstall it." : "It can't be installed."}
            </p>
          </Notice>
        )}
        {offer?.status === "deprecated" && (
          <Notice icon={TriangleAlert} title="Deprecated by its source">
            <p>{offer.reason ? <PlainText text={offer.reason} /> : "The source gave no reason."}</p>
          </Notice>
        )}
        {state === "removed" && (
          <Notice icon={Unplug} title="Its source doesn't offer it any more">
            <p>Your copy stays as it was, and gets no more updates. What you read here is that copy.</p>
            {leftOut(s).map((p) => (
              <p key={p}>
                <PlainText text={p} />
              </p>
            ))}
          </Notice>
        )}
        {state === "approval" && (
          <Notice icon={UserCheck} title="Waits for an admin">
            <p>The installed version stays off until an admin approves it. What you read here is that version.</p>
          </Notice>
        )}
        {update && state === "update" && (
          <Notice icon={CircleArrowUp} tone="info" title="An update waits for your review">
            <p>What you read here is the new version. Agents keep the one you installed until someone takes the update.</p>
          </Notice>
        )}
        {state === "changed" && (
          <Notice icon={CircleArrowUp} tone="info" title={elsewhere ? "Installed from another source" : "Its source has another version"}>
            <p>
              {elsewhere
                ? `The copy you have came from a source that used this name before. What you read here is what ${source.name} offers now.`
                : "What you read here is that version. It becomes an update to review at the next check; agents keep the one you installed."}
            </p>
            {!elsewhere && checkButton("Check for the update")}
          </Notice>
        )}
        {source.status.state === "error" && (
          <Notice icon={WifiOff} title={`${source.name} couldn't be reached ${ago(source.status.at)}`}>
            <p>
              <PlainText text={source.status.error} />. This page shows what it offered at its last good check.
            </p>
            {checkButton("Try again")}
          </Notice>
        )}
      </div>

      {checksum !== null && (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_280px]">
          <Tabs defaultValue="skill" className="min-w-0 gap-4">
            <div className="no-scrollbar -mx-4 overflow-x-auto overflow-y-hidden px-4 md:mx-0 md:px-0">
              <TabsList>
                <TabsTrigger value="skill" className="px-2.5">
                  <BookOpen /> Text
                </TabsTrigger>
                <TabsTrigger value="files" className="px-2.5">
                  <Files /> Files
                  {files.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{files.length}</span>}
                </TabsTrigger>
                <TabsTrigger value="versions" className="px-2.5">
                  <Tag /> Versions
                  <span className="text-xs text-muted-foreground tabular-nums">{versions.length}</span>
                </TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="skill">
              <Card className="gap-0 py-0">
                <div className="flex items-center gap-2 border-b px-4 py-2">
                  <span className="font-mono text-xs font-medium">SKILL.md</span>
                  {text.data && <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">~{Math.round((textOf(text.data, "SKILL.md")?.length ?? 0) / 4)} tokens</span>}
                </div>
                <FileBody path="SKILL.md" text={text} source={source.name} moved={moved && checkButton("Check the source")} />
              </Card>
            </TabsContent>
            <TabsContent value="files">
              <FilesPanel files={files} text={text} source={source.name} moved={moved && checkButton("Check the source")} />
            </TabsContent>
            <TabsContent value="versions">
              <Versions rows={versions} />
            </TabsContent>
          </Tabs>
          <aside>
            <UsedBy text={text} checksum={checksum} />
          </aside>
        </div>
      )}

      <InstallReviewDialog ws={ws} request={reviewing} onOpenChange={(o) => !o && setReviewing(null)} />
      <AlertDialog open={uninstalling} onOpenChange={setUninstalling}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Uninstall {s.ref}?</AlertDialogTitle>
            <AlertDialogDescription>
              Agents stop loading it from the next run. {offer && state !== "revoked" ? "You can install it again from the Marketplace." : "Its source doesn't offer it any more, so you can't install it again."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={uninstall.isPending}
              onClick={(e) => {
                e.preventDefault();
                uninstall.mutate();
              }}
            >
              {uninstall.isPending ? <Spinner /> : <Trash2 />} Uninstall
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const tones = { warn: "border-amber-500/50 *:[svg]:text-amber-600 dark:*:[svg]:text-amber-400", bad: "border-destructive/40 *:[svg]:text-destructive", info: "border-sky-500/40 *:[svg]:text-sky-700 dark:*:[svg]:text-sky-400" };

function Notice({ icon: Icon, title, tone = "warn", children }: { icon: LucideIcon; title: string; tone?: keyof typeof tones; children: ReactNode }) {
  return (
    <Alert className={tones[tone]}>
      <Icon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="min-w-0 break-words">{children}</AlertDescription>
    </Alert>
  );
}

/** What the source's last fetch says about this skill, when it left it out. */
const leftOut = (s: MarketSkill) => s.source.problems.filter((p) => p.startsWith(`${s.name}: `) || (p.split(": ")[0] ?? "").split("/").at(-1) === s.name).slice(0, 3);

const textOf = (t: MarketSkillText, path: string) => t.files.find((f) => f.path === path)?.text;

/** One file's text, or where reading it stands. */
function FileBody({ path, text, source, moved }: { path: string; text: UseQueryResult<MarketSkillText>; source: string; moved: ReactNode }) {
  if (text.error && !text.isFetching)
    return (
      <div className="space-y-2 p-4" role="alert">
        <p className="flex items-start gap-1.5 text-sm">
          <TriangleAlert className={cn("mt-0.5 size-4 shrink-0", amber)} />
          <span className="min-w-0 break-words">Couldn't read the text: {text.error.message}</span>
        </p>
        <div className="flex flex-wrap gap-2 pl-5.5">
          <Button size="sm" variant="outline" onClick={() => void text.refetch()}>
            <RotateCw /> Try again
          </Button>
          {moved}
        </div>
      </div>
    );
  if (!text.data)
    return (
      <div className="space-y-2 p-4">
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner /> Reading it from {source}…
        </p>
        {["w-2/3", "w-full", "w-5/6", "w-1/2"].map((w) => (
          <Skeleton key={w} className={cn("h-3", w)} />
        ))}
      </div>
    );
  const body = textOf(text.data, path);
  if (!body) return <p className="p-4 text-sm text-muted-foreground">Empty file.</p>;
  return (
    <pre dir="ltr" tabIndex={0} role="region" aria-label={`Text of ${spelledOut(path)}`} className="min-w-0 p-4 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset">
      <PlainText text={body} />
    </pre>
  );
}

function FilesPanel({ files, text, source, moved }: { files: { path: string; bytes: number }[]; text: UseQueryResult<MarketSkillText>; source: string; moved: ReactNode }) {
  const [picked, setPicked] = useState("SKILL.md");
  const sorted = [...files].sort((a, b) => (a.path === "SKILL.md" ? -1 : b.path === "SKILL.md" ? 1 : a.path.localeCompare(b.path)));
  const path = sorted.some((f) => f.path === picked) ? picked : "SKILL.md";
  return (
    <Card className="grid gap-0 py-0 md:grid-cols-[15rem_minmax(0,1fr)]">
      <ul className="max-h-64 overflow-y-auto border-b p-2 md:max-h-none md:border-r md:border-b-0" aria-label="Files">
        {sorted.map((f) => (
          <li key={f.path}>
            <button
              type="button"
              aria-pressed={path === f.path}
              onClick={() => setPicked(f.path)}
              className={cn("flex w-full items-center gap-2 rounded-md px-2 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50", path === f.path && "bg-muted font-medium")}
            >
              {isScript(f.path) ? <FileCode className="size-4 shrink-0 text-muted-foreground" /> : <FileText className="size-4 shrink-0 text-muted-foreground" />}
              <span className="min-w-0 flex-1 truncate font-mono text-xs" title={spelledOut(f.path)}>
                <PlainText text={f.path} />
              </span>
              <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{kb(f.bytes)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="min-w-0">
        {isScript(path) && (
          <p className="border-b px-4 py-2">
            <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400">
              <Ban /> kept as reference, never run
            </Badge>
          </p>
        )}
        <FileBody path={path} text={text} source={source} moved={moved} />
      </div>
    </Card>
  );
}

interface VersionRow {
  checksum: string;
  version: number | null;
  pin: string | null;
  seen: number | null;
  is: ("offered" | "update" | "installed")[];
}

/** The versions corev knows: what the source offers, an update it saved and the installed copy. Same files, same row. */
function versionsOf({ offer, update, install, source }: MarketSkill): VersionRow[] {
  const rows: VersionRow[] = [];
  // For git, those numbers are only corev's own count.
  const numbered = source.type === "server";
  const add = (is: VersionRow["is"][number], r: Omit<VersionRow, "is">) => {
    const same = rows.find((x) => x.checksum === r.checksum);
    if (!same) rows.push({ ...r, is: [is] });
    else {
      same.is.push(is);
      same.version ??= r.version;
    }
  };
  if (offer && offer.status !== "revoked") add("offered", { checksum: offer.checksum, version: offer.version, pin: source.pin, seen: source.status.state === "ok" ? source.status.at : null });
  if (update) add("update", { checksum: update.to.checksum, version: numbered ? update.to.version : null, pin: update.to.pin, seen: update.found_at });
  if (install) add("installed", { checksum: install.checksum, version: install.kind === "server" ? install.version : null, pin: install.pin, seen: install.installed_at });
  return rows;
}

function Versions({ rows }: { rows: VersionRow[] }) {
  return (
    <Card className="gap-0 py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">Version</TableHead>
            <TableHead>Seen</TableHead>
            <TableHead>Source at</TableHead>
            <TableHead className="pr-4">Checksum</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((v) => (
            <TableRow key={v.checksum}>
              <TableCell className="pl-4">
                <div className="flex items-center gap-1.5">
                  {v.version !== null && <span className="font-mono font-medium">v{v.version}</span>}
                  {v.is.includes("offered") && <Badge variant="outline">Offered now</Badge>}
                  {v.is.includes("update") && <InstallBadge state="update" />}
                  {v.is.includes("installed") && <InstallBadge state="installed" />}
                </div>
              </TableCell>
              <TableCell className="text-muted-foreground">{v.seen ? ago(v.seen) : "–"}</TableCell>
              <TableCell>{v.pin ? <Code className="text-xs">{shortPin(v.pin)}</Code> : "–"}</TableCell>
              <TableCell className="pr-4">
                <Code className="text-xs">{shortPin(v.checksum)}</Code>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="border-t px-4 py-2 text-xs text-muted-foreground">corev knows what the source offers now and what you installed. Older versions are at the source.</p>
    </Card>
  );
}

function UsedBy({ text, checksum }: { text: UseQueryResult<MarketSkillText>; checksum: string }) {
  const f = text.data?.facts;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1">
          Used by
          <Hint about="when agents use this skill">These agents load it when it attaches to a review. You can also pick it for one run.</Hint>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {f ? (
          <>
            <ul className="space-y-2">
              {(f.agents.length ? f.agents : [null]).map((a) => (
                <li key={a ?? "any"} className={cn("flex items-center gap-2", !a && "text-muted-foreground")}>
                  <Bot className="size-4 shrink-0 text-muted-foreground" /> <span className="min-w-0 break-all">{a ?? "Any agent"}</span>
                </li>
              ))}
            </ul>
            <p className="flex items-start gap-2 text-muted-foreground">
              <Zap className="mt-0.5 size-4 shrink-0" /> {triggerText(f)}
            </p>
            {f.languages.length > 0 && <LanguageMarks languages={f.languages} />}
            {f.paths.length > 0 && (
              <ul className="space-y-2">
                {f.paths.map((p) => (
                  <li key={p} className="flex items-start gap-2">
                    <FolderSearch className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <Code className="text-xs break-all">
                      <PlainText text={p} />
                    </Code>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : text.isFetching ? (
          <div className="space-y-2" aria-hidden>
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-40" />
          </div>
        ) : (
          <p className="text-muted-foreground">Its SKILL.md says, once corev can read it.</p>
        )}
        <div className="flex min-w-0 items-center gap-2 border-t pt-4 text-muted-foreground">
          <Fingerprint className="size-4 shrink-0" />
          <Code className="min-w-0 truncate text-xs">{shortPin(checksum)}</Code>
          <Hint about="the checksum">
            <span className="font-mono break-all">{checksum}</span>. The text and files here are exactly these. A change at the source arrives as an update to review.
          </Hint>
        </div>
      </CardContent>
    </Card>
  );
}
