import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Layers, Loader2, Play, Search } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { api, type Preview, ws } from "@/lib/api";
import { useApp } from "@/lib/state";

export function useStartReview() {
  const { wsId, go, clearBundle } = useApp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (refs: string[]) => api<{ id: string }>(`${ws(wsId)}/reviews`, { body: { refs } }),
    onSuccess: ({ id }, refs) => {
      if (refs.length > 1) clearBundle();
      qc.invalidateQueries({ queryKey: ["jobs", wsId] });
      go({ name: "review", id });
    },
    onError: (e) => toast.error("Couldn't start the review", { description: e.message }),
  });
}

export function CommandBar() {
  const { wsId, workspace, toggleBundle, bundle } = useApp();
  const [value, setValue] = useState("");
  const start = useStartReview();
  const preview = useMutation({
    mutationFn: (ref: string) => api<Preview>(`${ws(wsId)}/preview`, { body: { ref } }),
    onSuccess: (p) => {
      if (!bundle.includes(p.ref)) toggleBundle(p.ref);
      setValue("");
      toast.success(`Added to the bundle: ${p.title}`, { description: `${p.repo}${p.number ? ` #${p.number}` : ""} · +${p.additions} −${p.deletions} in ${p.files} files` });
    },
    onError: (e) => toast.error("Couldn't open that", { description: e.message }),
  });
  const v = value.trim();

  return (
    <form
      className="flex flex-1 items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (v) start.mutate([v]);
      }}
    >
      <div className="relative max-w-2xl flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-8"
          placeholder="Paste a PR or MR link, owner/repo#12, group/project!12, or a local repo path"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant="outline" disabled={!v || preview.isPending} onClick={() => preview.mutate(v)}>
            {preview.isPending ? <Loader2 className="animate-spin" /> : <Layers />}
            <span className="hidden sm:inline">Add to bundle</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>Review several changes together, e.g. an app PR and its docs PR</TooltipContent>
      </Tooltip>
      <Button type="submit" disabled={!v || start.isPending}>
        {start.isPending ? <Loader2 className="animate-spin" /> : <Play />}
        Review
      </Button>
      {workspace && (
        <Badge variant="outline" className="hidden font-mono lg:inline-flex">
          {workspace.llm.provider === "openai" ? workspace.llm.openai_model || "no model" : workspace.llm.anthropic_model}
        </Badge>
      )}
    </form>
  );
}
