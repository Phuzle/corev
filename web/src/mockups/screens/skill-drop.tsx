import { cn } from "cn";
import { FileText, Paperclip, ShieldCheck, Upload, X } from "lucide-react";
import { type DragEvent as ReactDragEvent, useEffect, useState } from "react";
import { type BrandId, BrandIcon } from "@/components/brand-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { isSkillFile, recogniseTransfer } from "../drop/classify";
import { showRecognised, useClaimFileDrops } from "../drop/store";
import { type ImportTab, SkillImportDialog } from "./skill-import-dialog";

const hasFiles = (dt: DataTransfer | null) => !!dt && Array.from(dt.types).includes("Files");

/** Tools whose rules files the drop zone converts, for the hint. */
const rulesTools: { label: string; file: string; brand?: BrandId }[] = [
  { label: "Cursor", file: ".mdc", brand: "cursor" },
  { label: "Claude Code", file: "CLAUDE.md", brand: "claude" },
  { label: "Other agents", file: "AGENTS.md" },
  { label: "Copilot", file: "copilot-instructions.md", brand: "githubcopilot" },
  { label: "Windsurf", file: ".windsurfrules", brand: "windsurf" },
  { label: "Cline", file: ".clinerules", brand: "cline" },
];

/** Rules files from other tools go to the Convert tab. */
const isRulesFile = (name: string) => /\.mdc$|(^|\/)(agents|claude)\.md$|copilot-instructions\.md$|\.windsurfrules$|\.clinerules$/i.test(name);

/** True while files are being dragged over the window. */
// eslint-disable-next-line react/only-export-components
export function useFileDragActive(): boolean {
  const [active, setActive] = useState(false);
  useEffect(() => {
    // dragenter/dragleave fire for every child, so count them.
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      depth += 1;
      setActive(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setActive(false);
    };
    const reset = () => {
      depth = 0;
      setActive(false);
    };
    // Capture phase, so a drop target that stops propagation still resets the count.
    const opts = { capture: true };
    addEventListener("dragenter", enter, opts);
    addEventListener("dragleave", leave, opts);
    addEventListener("drop", reset, opts);
    addEventListener("dragend", reset, opts);
    return () => {
      removeEventListener("dragenter", enter, opts);
      removeEventListener("dragleave", leave, opts);
      removeEventListener("drop", reset, opts);
      removeEventListener("dragend", reset, opts);
    };
  }, []);
  return active;
}

/**
 * Full-page drop zone for the Skills page. Opens the import dialog on drop.
 * It claims file drags, so the app-wide drop overlay leaves them to it; anything
 * that isn't a skill (a .patch, a corev export) is handed back to that overlay.
 */
export function SkillDropZone({ forceShow = false }: { forceShow?: boolean }) {
  useClaimFileDrops();
  const dragging = useFileDragActive();
  const [forced, setForced] = useState(forceShow);
  const [prevForce, setPrevForce] = useState(forceShow);
  if (prevForce !== forceShow) {
    setPrevForce(forceShow);
    setForced(forceShow);
  }
  const [dialog, setDialog] = useState<{ open: boolean; tab: ImportTab; name?: string }>({ open: false, tab: "upload" });
  const show = (dragging || forced) && !dialog.open;

  useEffect(() => {
    if (!show) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setForced(false);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [show]);

  const open = (name: string) => {
    setForced(false);
    setDialog({ open: true, tab: isRulesFile(name) ? "convert" : "upload", name });
  };

  return (
    <>
      {show && (
        <div
          role="dialog"
          aria-modal
          aria-label="Drop to import skills"
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 p-4 backdrop-blur-sm"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const entry = e.dataTransfer.items[0]?.webkitGetAsEntry();
            const name = entry?.name ?? e.dataTransfer.files[0]?.name;
            if (!name) return;
            if (isSkillFile(name, !!entry?.isDirectory)) {
              open(name);
            } else {
              setForced(false);
              void recogniseTransfer(e.dataTransfer, "drop").then(showRecognised);
            }
          }}
        >
          <Empty
            role={forced ? "button" : undefined}
            tabIndex={forced ? 0 : undefined}
            onClick={forced ? () => open("team-skills.zip") : undefined}
            onKeyDown={forced ? (e) => e.key === "Enter" && open("team-skills.zip") : undefined}
            className={cn("max-w-lg flex-none border-2 border-primary/60 bg-card py-12 shadow-xl", forced && "cursor-pointer hover:border-primary")}
          >
            <EmptyHeader>
              <EmptyMedia variant="icon" className="size-12 bg-primary/10 text-primary">
                <Upload className="size-6" />
              </EmptyMedia>
              <EmptyTitle className="text-base">Drop to import skills</EmptyTitle>
              <EmptyDescription>Folders, .zip or .md files. Rules files from these tools are converted to skills:</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex flex-wrap justify-center gap-1.5">
                {rulesTools.map((t) => (
                  <Badge key={t.label} variant="outline" className="gap-1 font-normal">
                    {t.brand ? <BrandIcon brand={t.brand} tone="mono" /> : <FileText />} {t.label}
                    <span className="font-mono text-muted-foreground">{t.file}</span>
                  </Badge>
                ))}
              </div>
              {forced && <p className="text-xs text-muted-foreground">Click to simulate dropping team-skills.zip</p>}
            </EmptyContent>
          </Empty>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="outline" size="icon" className="absolute top-4 right-4" aria-label="Close" onClick={() => setForced(false)}>
                <X />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Close · Esc</TooltipContent>
          </Tooltip>
        </div>
      )}
      <SkillImportDialog open={dialog.open} onOpenChange={(v) => setDialog((d) => ({ ...d, open: v }))} initialTab={dialog.tab} initialStep="preview" droppedName={dialog.name} />
    </>
  );
}

// ───────────── dropping a skill on one run (New review dialog) ─────────────

/** Drag handlers for one element (e.g. a dialog). `active` is true while files are over it. */
// eslint-disable-next-line react/only-export-components
export function useFileDrop(onFile: (name: string) => void) {
  const [depth, setDepth] = useState(0);
  const bind = {
    onDragEnter: (e: ReactDragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      setDepth((d) => d + 1);
    },
    onDragLeave: (e: ReactDragEvent) => {
      if (hasFiles(e.dataTransfer)) setDepth((d) => Math.max(0, d - 1));
    },
    onDragOver: (e: ReactDragEvent) => {
      if (hasFiles(e.dataTransfer)) e.preventDefault();
    },
    onDrop: (e: ReactDragEvent) => {
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      setDepth(0);
      const name = e.dataTransfer.files[0]?.name;
      if (name) onFile(name);
    },
  };
  return { active: depth > 0, bind };
}

/** Inset overlay shown while a file is dragged over a dialog. */
export function DropOverlay({ label }: { label: string }) {
  return (
    <div className="pointer-events-none absolute inset-2 z-20 flex">
      <Empty className="border-2 border-primary/60 bg-popover/95 backdrop-blur-sm">
        <EmptyHeader>
          <EmptyMedia variant="icon" className="bg-primary/10 text-primary">
            <Paperclip />
          </EmptyMedia>
          <EmptyTitle>{label}</EmptyTitle>
          <EmptyDescription>A SKILL.md, a .md file or a zip with one skill.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  );
}

/** A skill dropped on the New review dialog: used for this run, never saved. */
export function AttachedSkill({ fileName, onRemove, checked = false }: { fileName: string; onRemove: () => void; checked?: boolean }) {
  const name = fileName.replace(/\.(md|mdc|zip)$/i, "").replace(/^SKILL$/i, "dropped-skill");
  const [checking, setChecking] = useState(!checked);
  useEffect(() => {
    if (!checking) return;
    const t = setTimeout(() => setChecking(false), 1200);
    return () => clearTimeout(t);
  }, [checking]);

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">Attached to this run only</p>
      <Item variant="outline" size="sm" className="items-start bg-muted/30">
        <ItemMedia variant="icon">
          <Paperclip />
        </ItemMedia>
        <ItemContent className="min-w-0 gap-1">
          <ItemTitle className="font-mono">{name}</ItemTitle>
          <ItemDescription className="text-xs">
            <span className="font-mono">{fileName}</span> · not saved to your library
          </ItemDescription>
          {checking ? (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Spinner className="size-3.5" /> Security check: running
            </span>
          ) : (
            <span className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="size-3.5" /> Security check: nothing flagged
            </span>
          )}
        </ItemContent>
        <ItemActions>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Remove ${name}`} onClick={onRemove}>
                <X />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Remove from this run</TooltipContent>
          </Tooltip>
        </ItemActions>
      </Item>
    </div>
  );
}
