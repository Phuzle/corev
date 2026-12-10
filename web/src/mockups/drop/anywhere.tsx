// Drop or paste anywhere: mounted once in the app shell. Dragging files or links
// over the app, or pasting (⌘V outside a text field), shows an overlay that says
// what corev recognised and what it will do. Nothing happens until the user confirms.
// Pages with their own drop target win: an open dialog (New review, import…) and
// the Skills page's file drop zone (see useClaimFileDrops).
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useNav } from "../lib/nav";
import type { RunPrefill } from "../lib/run-prefill";
import { NewReviewDialog } from "../screens/new-review-dialog";
import { type ImportTab, SkillImportDialog } from "../screens/skill-import-dialog";
import { recogniseClipboard, recogniseTransfer } from "./classify";
import { type DropActions, AnywhereOverlay } from "./overlay";
import { closeDrop, filesClaimed, getDropState, setDropState, showRecognised, useDropState } from "./store";

const types = (dt: DataTransfer | null) => (dt ? Array.from(dt.types) : []);
const hasFiles = (dt: DataTransfer | null) => types(dt).includes("Files");
/** Files, links or text: the things the overlay can make sense of. */
const relevant = (dt: DataTransfer | null) => types(dt).some((t) => t === "Files" || t === "text/uri-list" || t === "text/plain");
const fileCount = (dt: DataTransfer | null) => (dt ? Array.from(dt.items).filter((i) => i.kind === "file").length : 0);

/** A Radix dialog, alert dialog or sheet is open: it owns drops and pastes. */
const dialogOpen = () => !!document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]');

const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || !!t.closest("input, textarea, select, [contenteditable='true']"));

export function DropAnywhere() {
  const state = useDropState();
  const { go } = useNav();
  const [review, setReview] = useState<{ open: boolean; n: number; prefill?: RunPrefill }>({ open: false, n: 0 });
  const [importer, setImporter] = useState<{ open: boolean; tab: ImportTab; name?: string }>({ open: false, tab: "upload" });

  useEffect(() => {
    let depth = 0;
    // A drag that started inside the page (text, a link, a row): not ours.
    let internal = false;
    const skip = (e: DragEvent) => internal || !relevant(e.dataTransfer) || dialogOpen() || (hasFiles(e.dataTransfer) && filesClaimed());

    const onStart = () => {
      internal = true;
    };
    const onEnd = () => {
      internal = false;
      depth = 0;
      if (getDropState().phase === "dragging") closeDrop();
    };
    const onEnter = (e: DragEvent) => {
      if (skip(e)) return;
      depth += 1;
      const s = getDropState();
      if (s.phase !== "dragging" || s.demo) setDropState({ phase: "dragging", files: fileCount(e.dataTransfer) });
    };
    const onLeave = (e: DragEvent) => {
      if (skip(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0 && getDropState().phase === "dragging") closeDrop();
    };
    const onOver = (e: DragEvent) => {
      const s = getDropState();
      if (s.phase === "dragging" && !s.demo && !internal) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
        return;
      }
      // Files dropped where nobody handles them would make the browser open the file.
      if (hasFiles(e.dataTransfer) && !e.defaultPrevented) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
      }
    };
    const onDrop = (e: DragEvent) => {
      const s = getDropState();
      const ours = s.phase === "dragging" && !s.demo && !internal;
      internal = false;
      depth = 0;
      if (!ours || !e.dataTransfer) {
        if (hasFiles(e.dataTransfer) && !e.defaultPrevented) e.preventDefault();
        return;
      }
      e.preventDefault();
      void recogniseTransfer(e.dataTransfer, "drop").then(showRecognised);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || editable(e.target) || editable(document.activeElement) || dialogOpen() || !e.clipboardData) return;
      const pending = recogniseClipboard(e.clipboardData);
      if (!pending) return;
      e.preventDefault();
      void pending.then(showRecognised);
    };

    // Capture, so a target that stops propagation still keeps the count right.
    const cap = { capture: true };
    addEventListener("dragstart", onStart, cap);
    addEventListener("dragend", onEnd, cap);
    addEventListener("dragenter", onEnter, cap);
    addEventListener("dragleave", onLeave, cap);
    // Bubble, so a page's own drop target (which calls preventDefault) goes first.
    addEventListener("dragover", onOver);
    addEventListener("drop", onDrop);
    document.addEventListener("paste", onPaste);
    return () => {
      removeEventListener("dragstart", onStart, cap);
      removeEventListener("dragend", onEnd, cap);
      removeEventListener("dragenter", onEnter, cap);
      removeEventListener("dragleave", onLeave, cap);
      removeEventListener("dragover", onOver);
      removeEventListener("drop", onDrop);
      document.removeEventListener("paste", onPaste);
    };
  }, []);

  const close = useCallback(() => closeDrop(), []);

  const actions: DropActions = {
    openReview: (prefill) => {
      closeDrop();
      setReview((r) => ({ open: true, n: r.n + 1, prefill }));
    },
    importSkills: (tab, name) => {
      closeDrop();
      setImporter({ open: true, tab, name });
    },
    addRepo: (repo) => {
      closeDrop();
      toast.success(`Added ${repo.repo} to Repositories`, { description: "Standard group, review only, manual trigger. Nothing runs until you start a review." });
      go("repos");
    },
    importExport: (items) => {
      closeDrop();
      const skills = items.filter((x) => x.type === "skills").length;
      toast.success(`Imported ${items.length} ${items.length === 1 ? "item" : "items"}`, {
        description: skills > 0 ? `${skills} ${skills === 1 ? "skill is" : "skills are"} being checked by the Security and unslop agents; ${skills === 1 ? "it stays" : "they stay"} off until you enable ${skills === 1 ? "it" : "them"}.` : "They apply from the next run.",
      });
    },
  };

  return (
    <>
      {state.phase !== "idle" && <AnywhereOverlay state={state} onClose={close} actions={actions} />}
      <NewReviewDialog key={review.n} open={review.open} onOpenChange={(o) => setReview((r) => ({ ...r, open: o }))} prefill={review.prefill} />
      <SkillImportDialog
        key={`${importer.tab}:${importer.name ?? ""}`}
        open={importer.open}
        onOpenChange={(o) => setImporter((i) => ({ ...i, open: o }))}
        initialTab={importer.tab}
        initialStep="preview"
        droppedName={importer.tab === "paste" ? undefined : importer.name}
      />
    </>
  );
}
