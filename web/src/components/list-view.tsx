import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FolderGit2, Inbox, Loader2, Play, RefreshCw } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ago, api, type ListInfo, type ListItem, providerName, type ProviderId, ws } from "@/lib/api";
import { href, useApp } from "@/lib/state";
import { useStartReview } from "./command-bar";

export function ChangeRow({ item }: { item: ListItem }) {
  const { bundle, toggleBundle } = useApp();
  const start = useStartReview();
  const picked = bundle.includes(item.ref);
  return (
    <div className="group flex items-center gap-3 px-4 py-3 hover:bg-muted/40">
      <Checkbox checked={picked} onCheckedChange={() => toggleBundle(item.ref)} aria-label="Add to bundle" disabled={item.draft && item.provider === "local"} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">{item.title}</span>
          {item.draft && item.provider !== "local" && <Badge variant="outline">draft</Badge>}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
          <span className="font-mono">
            {item.repo}
            {item.number ? `${item.provider === "gitlab" ? "!" : "#"}${item.number}` : ""}
          </span>
          {item.author && <span>· {item.author}</span>}
          <span>· {ago(item.updated)}</span>
        </div>
      </div>
      {item.url && (
        <Button asChild size="icon-sm" variant="ghost" className="opacity-0 group-hover:opacity-100">
          <a href={item.url} target="_blank" rel="noreferrer" aria-label="Open">
            <ExternalLink />
          </a>
        </Button>
      )}
      <Button size="sm" variant="outline" disabled={start.isPending || (item.draft && item.provider === "local")} onClick={() => start.mutate([item.ref])}>
        {start.isPending ? <Loader2 className="animate-spin" /> : <Play />} Review
      </Button>
    </div>
  );
}

export function ListView({ provider, list }: { provider: string; list: string }) {
  const { wsId, workspace } = useApp();
  const lists = useQuery({ queryKey: ["lists", wsId, workspace?.github.actor, workspace?.gitlab.actor], queryFn: () => api<ListInfo[]>(`${ws(wsId)}/lists`), enabled: !!workspace });
  const q = useQuery({ queryKey: ["list", wsId, provider, list], queryFn: () => api<ListItem[]>(`${ws(wsId)}/list/${provider}/${list}`), staleTime: 30_000 });
  const label = lists.data?.find((l) => l.provider === provider && l.id === list)?.label ?? list;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">{providerName[provider as ProviderId] ?? provider}</p>
          <h1 className="text-2xl font-semibold tracking-tight">{label}</h1>
        </div>
        <Button variant="ghost" size="sm" onClick={() => q.refetch()} disabled={q.isFetching}>
          <RefreshCw className={q.isFetching ? "animate-spin" : ""} /> Refresh
        </Button>
      </div>
      {q.error && (
        <Alert variant="destructive">
          <AlertTitle>Couldn't load this list</AlertTitle>
          <AlertDescription>{q.error.message}</AlertDescription>
        </Alert>
      )}
      {q.isLoading && (
        <Card className="divide-y p-0">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="size-4" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
          ))}
        </Card>
      )}
      {q.data && q.data.length > 0 && (
        <Card className="gap-0 divide-y overflow-hidden p-0">
          {q.data.map((i) => (
            <ChangeRow key={i.ref} item={i} />
          ))}
        </Card>
      )}
      {q.data?.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">{provider === "local" ? <FolderGit2 /> : <Inbox />}</EmptyMedia>
            <EmptyTitle>{provider === "local" ? "No local repos yet" : "Nothing here"}</EmptyTitle>
            <EmptyDescription>
              {provider === "local"
                ? "Add a repo folder to review its uncommitted changes or its branch. Works with any git host."
                : "No open changes in this list. Paste a link in the bar above to review any PR."}
            </EmptyDescription>
          </EmptyHeader>
          {provider === "local" && (
            <EmptyContent>
              <Button asChild variant="outline">
                <a href={href({ name: "settings", tab: "local" })}>Add a repo</a>
              </Button>
            </EmptyContent>
          )}
        </Empty>
      )}
    </div>
  );
}
