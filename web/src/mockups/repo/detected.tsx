// What corev found on the base branch: languages by share, tools with versions,
// monorepo folders with their own stack, and existing rule files. Sources on hover and as small text.
import { Blocks, Code, FileText, FlaskConical, FolderCode, FolderCog, FolderTree, Hammer, type LucideIcon, ScanSearch, Server } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LanguageBar, TechChip, TechMark } from "./parts";
import { detection, folders, languages, plural, ruleFiles, stackGroups, type Tech, techFor } from "./stack";

const groupIcon: Record<(typeof stackGroups)[number]["id"], LucideIcon> = { frameworks: Blocks, tests: FlaskConical, build: Hammer, infra: Server };

function Block({ title, icon: Icon, count, children }: { title: string; icon: LucideIcon; count?: number; children: ReactNode }) {
  return (
    <section className="space-y-3 border-b px-4 py-4 last:border-b-0">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <Icon className="size-4 text-muted-foreground" /> {title}
        {count != null && <Badge variant="secondary">{count}</Badge>}
      </h3>
      {children}
    </section>
  );
}

function TechRow({ t }: { t: Tech }) {
  return (
    <li className="flex min-w-0 items-start gap-2.5">
      <TechMark mark={t.mark} icon={t.icon} className="mt-0.5 size-5" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className="text-sm font-medium">{t.name}</span>
          {t.version && <span className="font-mono text-xs text-muted-foreground">{t.version}</span>}
          {t.was && (
            <Badge variant="outline" className="border-primary/40 text-primary">
              was {t.was}
            </Badge>
          )}
          {t.isNew && <Badge className="bg-primary/10 text-primary">New</Badge>}
        </div>
        {t.note && <p className="truncate text-xs text-muted-foreground">{t.note}</p>}
        <Tooltip>
          <TooltipTrigger asChild>
            <p tabIndex={0} className="truncate font-mono text-xs text-muted-foreground/80">
              {t.from[0]}
              {t.from.length > 1 && ` +${t.from.length - 1}`}
            </p>
          </TooltipTrigger>
          <TooltipContent className="max-w-72">Detected from {t.from.join(", ")}</TooltipContent>
        </Tooltip>
      </div>
    </li>
  );
}

export function DetectedStack({ update = false, at }: { update?: boolean; at: string }) {
  const groups = stackGroups.map((g) => ({ ...g, ids: update && g.id === "frameworks" ? [...g.ids, "prisma"] : g.ids }));
  const tools = groups.reduce((n, g) => n + g.ids.length, 0);
  const sha = update ? detection.update.sha : detection.sha;

  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-4">
        <CardTitle className="flex items-center gap-2">
          <ScanSearch className="size-4 text-muted-foreground" /> Detected stack
        </CardTitle>
        <CardDescription>
          {plural(languages.length, "language")}, {plural(tools, "tool")}, {plural(folders.length, "folder")} and {plural(ruleFiles.length, "rule file")}. Read from {detection.branch} @ <span className="font-mono">{sha}</span>, {at}. Files only: no model ran.
        </CardDescription>
      </CardHeader>

      <Block title="Languages" icon={Code} count={languages.length}>
        <LanguageBar languages={languages} total={detection.files} />
      </Block>

      {groups.map((g) => (
        <Block key={g.id} title={g.title} icon={groupIcon[g.id]} count={g.ids.length}>
          <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {g.ids.map((id) => (
              <TechRow key={id} t={techFor(id, update)} />
            ))}
          </ul>
        </Block>
      ))}

      <Block title="Monorepo folders" icon={FolderTree} count={folders.length}>
        <p className="text-xs text-muted-foreground">
          From <span className="font-mono">workspaces</span> in the root package.json. Each folder gets its own stack.
        </p>
        <ul className="divide-y rounded-lg border">
          {folders.map((f) => {
            const Icon = f.kind === "infra" ? FolderCog : FolderCode;
            const stack = update && f.path === "packages/api" ? [...f.stack, "prisma"] : f.stack;
            return (
              <li key={f.path} className="flex flex-col gap-2 p-3 md:flex-row md:items-start md:gap-4">
                <div className="flex min-w-0 items-center gap-2 md:w-40 md:shrink-0">
                  <Icon className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate font-mono text-sm font-medium">{f.path}</span>
                  <Badge variant="outline" className="text-muted-foreground capitalize md:hidden">
                    {f.kind}
                  </Badge>
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap gap-1">
                    {stack.map((id) => {
                      const t = techFor(id, update);
                      return <TechChip key={id} name={t.name} version={t.version} mark={t.mark} icon={t.icon} from={id === "prisma" || f.kind === "infra" ? t.from : f.from} note={t.note} isNew={t.isNew} />;
                    })}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {plural(f.files, "file")} · owners <span className="font-mono">{f.owners}</span> · from <span className="font-mono break-all">{f.from}</span>
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </Block>

      <Block title="Rule files found" icon={FileText} count={ruleFiles.length}>
        <ul className="divide-y rounded-lg border">
          {ruleFiles.map((r) => (
            <li key={r.path} className="flex items-start gap-3 p-3">
              <TechMark mark={r.mark} icon={r.icon} className="mt-0.5 size-5" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-sm font-medium">{r.name}</span>
                  {r.name !== r.path && <span className="font-mono text-xs break-all text-muted-foreground">{r.path}</span>}
                </div>
                <p className="text-xs text-muted-foreground">
                  {r.size} · {r.note}
                </p>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          Not found: <span className="font-mono">.corev/</span>. corev's own config folder is optional.
        </p>
      </Block>
    </Card>
  );
}
