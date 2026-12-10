// Appearance: the user's theme (light, dark, system) and UI accent.
// The accent is a CSS-variable set in index.css, switched by <html data-accent>.
// Personal keeps both per browser (localStorage); Enterprise saves them per
// member with an org default (mocked here with the same local store).
import { cn } from "cn";
import { Check, Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useSyncExternalStore } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useNav } from "./nav";

export type AccentId = "plum" | "ember" | "indigo" | "lagoon" | "moss" | "mono";

/** Swatches mirror --primary in index.css for each accent. */
export const accents: { id: AccentId; name: string; light: string; dark: string; note: string }[] = [
  { id: "plum", name: "Plum", light: "#7C3AED", dark: "#A78BFA", note: "Default" },
  { id: "ember", name: "Ember", light: "#C2410C", dark: "#FB923C", note: "Matches the logo" },
  { id: "indigo", name: "Indigo", light: "#4F46E5", dark: "#818CF8", note: "Cool blue-violet" },
  { id: "lagoon", name: "Lagoon", light: "#0F766E", dark: "#2DD4BF", note: "Deep teal" },
  { id: "moss", name: "Moss", light: "#3F7A34", dark: "#8FC27A", note: "Soft green" },
  { id: "mono", name: "Mono", light: "#171717", dark: "#E5E5E5", note: "No colour" },
];

export const DEFAULT_ACCENT: AccentId = "plum";
const KEY = "corev-accent";
const listeners = new Set<() => void>();
const isAccent = (v: unknown): v is AccentId => typeof v === "string" && accents.some((a) => a.id === v);

function urlAccent(): AccentId | undefined {
  const v = new URLSearchParams(location.hash.split("?")[1] ?? "").get("accent");
  return isAccent(v) ? v : undefined;
}

function read(): AccentId {
  const u = urlAccent();
  if (u) return u;
  try {
    const v = localStorage.getItem(KEY);
    return isAccent(v) ? v : DEFAULT_ACCENT;
  } catch {
    return DEFAULT_ACCENT;
  }
}

function emit() {
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === KEY && l();
  addEventListener("storage", onStorage);
  addEventListener("hashchange", l);
  return () => {
    listeners.delete(l);
    removeEventListener("storage", onStorage);
    removeEventListener("hashchange", l);
  };
}

export function setAccent(id: AccentId) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private mode */
  }
  // A URL override (?accent=…) would win over the stored value; drop it.
  if (urlAccent()) {
    const [path, q = ""] = location.hash.split("?");
    const params = new URLSearchParams(q);
    params.delete("accent");
    const rest = params.toString();
    location.hash = `${path}${rest ? `?${rest}` : ""}`;
  }
  emit();
}

export function useAccent(): AccentId {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_ACCENT);
}

/** Puts the current accent on <html data-accent>. Mount once. */
export function AccentSync() {
  const accent = useAccent();
  useEffect(() => {
    document.documentElement.dataset.accent = accent;
  }, [accent]);
  return null;
}

export type ThemeChoice = "light" | "dark" | "system";

/** Theme choice that also respects the mockups' ?theme= URL override. */
export function useThemeChoice(): [ThemeChoice, (t: ThemeChoice) => void] {
  const { theme, setTheme } = useTheme();
  const { params, screen, go } = useNav();
  const forced = params.theme === "light" || params.theme === "dark" ? params.theme : undefined;
  const value: ThemeChoice = forced ?? (theme === "light" || theme === "dark" ? theme : "system");
  const set = (t: ThemeChoice) => {
    setTheme(t);
    if (forced) go(screen, { ...params, theme: t === "system" ? "" : t });
  };
  return [value, set];
}

export function AccentSwatch({ id, className }: { id: AccentId; className?: string }) {
  const a = accents.find((x) => x.id === id)!;
  return (
    <span aria-hidden className={cn("relative inline-flex size-4 shrink-0 overflow-hidden rounded-full ring-1 ring-foreground/15", className)}>
      <span className="size-full dark:hidden" style={{ background: a.light }} />
      <span className="hidden size-full dark:block" style={{ background: a.dark }} />
    </span>
  );
}

export function ThemePicker({ value, onChange, className }: { value: ThemeChoice; onChange: (t: ThemeChoice) => void; className?: string }) {
  return (
    <ToggleGroup type="single" variant="outline" value={value} onValueChange={(v) => v && onChange(v as ThemeChoice)} aria-label="Theme" className={className}>
      <ToggleGroupItem value="light" className="gap-1.5 px-3">
        <Sun /> Light
      </ToggleGroupItem>
      <ToggleGroupItem value="dark" className="gap-1.5 px-3">
        <Moon /> Dark
      </ToggleGroupItem>
      <ToggleGroupItem value="system" className="gap-1.5 px-3">
        <Monitor /> System
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

/** Six accent tiles. Each tile previews a button in that accent. */
export function AccentPicker({ value, onChange, className }: { value: AccentId; onChange: (a: AccentId) => void; className?: string }) {
  return (
    <div role="radiogroup" aria-label="Accent" className={cn("grid grid-cols-2 gap-2 sm:grid-cols-3", className)}>
      {accents.map((a) => {
        const on = a.id === value;
        return (
          <button
            key={a.id}
            type="button"
            role="radio"
            aria-checked={on}
            data-accent={a.id}
            onClick={() => onChange(a.id)}
            className={cn(
              "flex items-center gap-2.5 rounded-lg border bg-card p-2.5 text-left text-sm outline-none transition-colors hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50",
              on && "border-primary ring-1 ring-primary",
            )}
          >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
              {on ? <Check className="size-4" /> : <span className="size-2 rounded-full bg-primary-foreground/70" />}
            </span>
            <span className="min-w-0">
              <span className="block font-medium">{a.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{a.note}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
