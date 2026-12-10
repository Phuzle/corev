// State of the app-wide drop / paste overlay, shared by the listener in the
// shell (DropAnywhere), the mockup screen that shows one state at a time, and
// pages with their own drop target (they claim file drags so it stays away).
import { useEffect, useSyncExternalStore } from "react";
import { type DemoKind, demoItem, type Recognised } from "./classify";

export type DropState =
  | { phase: "idle" }
  /** Something is being dragged over the window; we only know how many files. */
  | { phase: "dragging"; files: number; demo?: boolean }
  /** Dropped or pasted, recognised, waiting for the user to confirm. */
  | { phase: "ready"; item: Recognised; demo?: boolean };

let state: DropState = { phase: "idle" };
const listeners = new Set<() => void>();
/** Where focus was before the overlay opened; it goes back there on close. */
let returnFocus: HTMLElement | null = null;

export function getDropState() {
  return state;
}

export function setDropState(next: DropState) {
  const wasOpen = state.phase !== "idle";
  if (!wasOpen && next.phase !== "idle") returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  state = next;
  for (const l of listeners) l();
  if (wasOpen && next.phase === "idle" && returnFocus) {
    const el = returnFocus;
    returnFocus = null;
    if (document.contains(el)) el.focus({ preventScroll: true });
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useDropState() {
  return useSyncExternalStore(subscribe, getDropState, getDropState);
}

export function showRecognised(item: Recognised) {
  setDropState({ phase: "ready", item });
}

export function closeDrop() {
  setDropState({ phase: "idle" });
}

/** Mockup screen: show one state of the overlay. */
export function openDemo(kind: DemoKind) {
  setDropState(kind === "drag" ? { phase: "dragging", files: 2, demo: true } : { phase: "ready", item: demoItem(kind), demo: true });
}

export function closeDemo() {
  if (state.phase !== "idle" && state.demo) setDropState({ phase: "idle" });
}

// ───────────── pages with their own drop target ─────────────

let fileClaims = 0;

/** True while a page that handles file drops itself (the Skills page) is mounted. */
export function filesClaimed() {
  return fileClaims > 0;
}

/** A page with its own full-page file drop target calls this, so the app-wide overlay leaves file drags to it. */
export function useClaimFileDrops(active = true) {
  useEffect(() => {
    if (!active) return;
    fileClaims += 1;
    return () => {
      fileClaims -= 1;
    };
  }, [active]);
}
