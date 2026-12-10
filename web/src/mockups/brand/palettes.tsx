// Colour variants for logo D. The bubble takes `icon`, the fork takes
// `accent`. Each variant also sets the UI tokens shadcn reads, so "Apply"
// recolours every mockup. "mono" is today's black-and-white look.
import { useEffect, useSyncExternalStore } from "react";

export type PaletteId = "mono" | "ember" | "indigo" | "plum" | "lagoon";

export type Tokens = {
  icon: string;
  accent: string;
  primary: string;
  primaryFg: string;
  secondary: string;
  secondaryFg: string;
  ring: string;
  background: string;
  surface: string;
  sidebar: string;
  subtle: string;
  border: string;
  mutedFg: string;
  foreground: string;
};

export type Palette = {
  id: PaletteId;
  name: string;
  idea: string;
  /** What to watch for when using it. */
  caveat: string;
  light: Tokens;
  dark: Tokens;
  /** Filled app icon and favicon. */
  appIcon: { bg: string; mark: string; accent: string };
};

export const palettes: Palette[] = [
  {
    id: "mono",
    name: "Mono",
    idea: "Today's look: one colour, black on white and white on black, shadcn neutral.",
    caveat: "Safe everywhere, but nothing about it is ownable.",
    light: {
      icon: "#171717", accent: "#171717",
      primary: "#171717", primaryFg: "#FAFAFA", secondary: "#F5F5F5", secondaryFg: "#171717", ring: "#A3A3A3",
      background: "#FFFFFF", surface: "#FFFFFF", sidebar: "#FAFAFA", subtle: "#F5F5F5", border: "#E5E5E5", mutedFg: "#737373", foreground: "#0A0A0A",
    },
    dark: {
      icon: "#FAFAFA", accent: "#FAFAFA",
      primary: "#E5E5E5", primaryFg: "#171717", secondary: "#262626", secondaryFg: "#FAFAFA", ring: "#737373",
      background: "#0A0A0A", surface: "#171717", sidebar: "#171717", subtle: "#262626", border: "#262626", mutedFg: "#A3A3A3", foreground: "#FAFAFA",
    },
    appIcon: { bg: "#0A0A0A", mark: "#FAFAFA", accent: "#FAFAFA" },
  },
  {
    id: "ember",
    name: "Ember",
    idea: "Graphite bubble, ember-orange fork. The UI stays graphite; orange only marks the logo, focus rings and links.",
    caveat: "Orange sits near the amber used for major findings, so keep it out of finding UI.",
    light: {
      icon: "#1C1917", accent: "#EA580C",
      primary: "#1C1917", primaryFg: "#FAFAF9", secondary: "#F5F5F4", secondaryFg: "#1C1917", ring: "#FB923C",
      background: "#FFFFFF", surface: "#FFFFFF", sidebar: "#FAFAF9", subtle: "#F5F5F4", border: "#E7E5E4", mutedFg: "#78716C", foreground: "#0C0A09",
    },
    dark: {
      icon: "#FAFAF9", accent: "#FB923C",
      primary: "#F5F5F4", primaryFg: "#1C1917", secondary: "#292524", secondaryFg: "#FAFAF9", ring: "#EA580C",
      background: "#0C0A09", surface: "#1C1917", sidebar: "#151210", subtle: "#292524", border: "#2E2A27", mutedFg: "#A8A29E", foreground: "#FAFAF9",
    },
    appIcon: { bg: "#1C1917", mark: "#FAFAF9", accent: "#FB923C" },
  },
  {
    id: "indigo",
    name: "Indigo",
    idea: "Indigo bubble, cyan fork. Indigo buttons and tinted secondary surfaces on cool slate neutrals.",
    caveat: "Cyan is a step away from the sky blue used for minor findings; fine in the logo, avoid it for badges.",
    light: {
      icon: "#4338CA", accent: "#0891B2",
      primary: "#4F46E5", primaryFg: "#FFFFFF", secondary: "#EEF2FF", secondaryFg: "#3730A3", ring: "#818CF8",
      background: "#FFFFFF", surface: "#FFFFFF", sidebar: "#F8FAFC", subtle: "#F1F5F9", border: "#E2E8F0", mutedFg: "#64748B", foreground: "#0F172A",
    },
    dark: {
      icon: "#A5B4FC", accent: "#22D3EE",
      primary: "#818CF8", primaryFg: "#1E1B4B", secondary: "#1E1B4B", secondaryFg: "#E0E7FF", ring: "#6366F1",
      background: "#020617", surface: "#0F172A", sidebar: "#0B1222", subtle: "#1E293B", border: "#1E293B", mutedFg: "#94A3B8", foreground: "#F8FAFC",
    },
    appIcon: { bg: "#4F46E5", mark: "#FFFFFF", accent: "#67E8F9" },
  },
  {
    id: "plum",
    name: "Plum",
    idea: "Violet bubble, magenta fork. Violet buttons on zinc neutrals: the warmest, most playful of the four.",
    caveat: "Purple is common among AI tools, so it stands out less; magenta is close to the red used for critical findings.",
    light: {
      icon: "#6D28D9", accent: "#DB2777",
      primary: "#7C3AED", primaryFg: "#FFFFFF", secondary: "#F5F3FF", secondaryFg: "#5B21B6", ring: "#A78BFA",
      background: "#FFFFFF", surface: "#FFFFFF", sidebar: "#FAFAFA", subtle: "#F4F4F5", border: "#E4E4E7", mutedFg: "#71717A", foreground: "#09090B",
    },
    dark: {
      icon: "#C4B5FD", accent: "#F472B6",
      primary: "#A78BFA", primaryFg: "#2E1065", secondary: "#2E1065", secondaryFg: "#EDE9FE", ring: "#8B5CF6",
      background: "#09090B", surface: "#18181B", sidebar: "#121214", subtle: "#27272A", border: "#27272A", mutedFg: "#A1A1AA", foreground: "#FAFAFA",
    },
    appIcon: { bg: "#6D28D9", mark: "#FFFFFF", accent: "#F9A8D4" },
  },
  {
    id: "lagoon",
    name: "Lagoon",
    idea: "Deep-teal bubble, coral fork. Teal buttons on faintly green-grey neutrals: calm, distinct from the usual blues.",
    caveat: "Teal leans towards green, which reads as \"approved\" and corev never approves; coral is near the critical red.",
    light: {
      icon: "#0F766E", accent: "#E8553F",
      primary: "#0F766E", primaryFg: "#FFFFFF", secondary: "#F0FDFA", secondaryFg: "#115E59", ring: "#2DD4BF",
      background: "#FFFFFF", surface: "#FFFFFF", sidebar: "#F8FAFA", subtle: "#F1F5F5", border: "#E1E8E7", mutedFg: "#5F7270", foreground: "#0A1514",
    },
    dark: {
      icon: "#5EEAD4", accent: "#FF8A75",
      primary: "#2DD4BF", primaryFg: "#042F2E", secondary: "#0B2B29", secondaryFg: "#CCFBF1", ring: "#14B8A6",
      background: "#060D0C", surface: "#0E1817", sidebar: "#0A1312", subtle: "#16221F", border: "#1C2A28", mutedFg: "#93A6A3", foreground: "#F2F8F7",
    },
    appIcon: { bg: "#0F766E", mark: "#FFFFFF", accent: "#FFC2B5" },
  },
];

export const paletteById = Object.fromEntries(palettes.map((p) => [p.id, p])) as Record<PaletteId, Palette>;

/** Token rows for the swatch tables: key, label, what it is used for. */
export const tokenRows: { key: keyof Tokens; label: string; use: string }[] = [
  { key: "icon", label: "Icon", use: "Logo bubble" },
  { key: "accent", label: "Accent", use: "Logo fork, links, focus highlights" },
  { key: "primary", label: "Primary", use: "Main buttons, active tabs, progress" },
  { key: "primaryFg", label: "On primary", use: "Text on primary" },
  { key: "secondary", label: "Secondary", use: "Secondary buttons, tinted badges" },
  { key: "secondaryFg", label: "On secondary", use: "Text on secondary" },
  { key: "ring", label: "Ring", use: "Focus outline" },
  { key: "background", label: "Background", use: "Page" },
  { key: "surface", label: "Surface", use: "Cards, popovers" },
  { key: "sidebar", label: "Sidebar", use: "Sidebar" },
  { key: "subtle", label: "Subtle", use: "Muted fills, hover" },
  { key: "border", label: "Border", use: "Borders, inputs" },
  { key: "mutedFg", label: "Muted text", use: "Secondary text" },
  { key: "foreground", label: "Foreground", use: "Body text" },
];

/** CSS custom properties for one mode, in the names shadcn and the logo read. */
export function tokenVars(t: Tokens): Record<string, string> {
  return {
    "--background": t.background,
    "--foreground": t.foreground,
    "--card": t.surface,
    "--card-foreground": t.foreground,
    "--popover": t.surface,
    "--popover-foreground": t.foreground,
    "--primary": t.primary,
    "--primary-foreground": t.primaryFg,
    "--secondary": t.secondary,
    "--secondary-foreground": t.secondaryFg,
    "--muted": t.subtle,
    "--muted-foreground": t.mutedFg,
    "--accent": t.subtle,
    "--accent-foreground": t.foreground,
    "--border": t.border,
    "--input": t.border,
    "--ring": t.ring,
    "--sidebar": t.sidebar,
    "--sidebar-foreground": t.foreground,
    "--sidebar-primary": t.primary,
    "--sidebar-primary-foreground": t.primaryFg,
    "--sidebar-accent": t.subtle,
    "--sidebar-accent-foreground": t.foreground,
    "--sidebar-border": t.border,
    "--sidebar-ring": t.ring,
    "--brand-icon": t.icon,
    "--brand-accent": t.accent,
  };
}

const block = (sel: string, t: Tokens) =>
  `${sel}{${Object.entries(tokenVars(t))
    .map(([k, v]) => `${k}:${v}`)
    .join(";")}}`;

/** html:root / html.dark beat the plain :root / .dark rules in index.css. */
export function paletteCss(p: Palette) {
  return block("html:root", p.light) + block("html.dark", p.dark);
}

/** Small favicon: filled rounded square, white bubble, accent fork. */
export function faviconSvg(p: Palette) {
  const { bg, mark, accent } = p.appIcon;
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='7' fill='${bg}'/><g transform='translate(4 4)' fill='none' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'><path stroke='${mark}' d='M18 5.3A9 9 0 0 0 4 16.1L2.5 21.5 7.9 20A9 9 0 0 0 18 18.7'/><g stroke='${accent}'><path d='M8.5 12h8'/><path d='M8.5 12c3.5 0 4-4 8-4'/><path d='M8.5 12c3.5 0 4 4 8 4'/></g></g></svg>`;
}

// --- Store: which palette the mockups use (localStorage, or ?palette= in the hash) ---

const KEY = "corev-mockups-palette";
const isId = (v: unknown): v is PaletteId => typeof v === "string" && v in paletteById;
const listeners = new Set<() => void>();
let current: PaletteId = (() => {
  const fromUrl = new URLSearchParams(location.hash.split("?")[1] ?? "").get("palette");
  if (isId(fromUrl)) {
    localStorage.setItem(KEY, fromUrl);
    return fromUrl;
  }
  const stored = localStorage.getItem(KEY);
  return isId(stored) ? stored : "mono";
})();

function emit() {
  for (const l of listeners) l();
}

export function setPalette(id: PaletteId) {
  current = id;
  localStorage.setItem(KEY, id);
  emit();
}

addEventListener("storage", (e) => {
  if (e.key === KEY && isId(e.newValue)) {
    current = e.newValue;
    emit();
  }
});

export function usePalette(): PaletteId {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => current,
  );
}

const MONO_FAVICON = document.querySelector<HTMLLinkElement>("link[rel=icon]")?.href;

/** Mounted once at the root: applies the chosen palette and swaps the favicon. */
export function PaletteStyle() {
  const id = usePalette();
  const p = paletteById[id];
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>("link[rel=icon]");
    if (!link) return;
    link.href = id === "mono" ? (MONO_FAVICON ?? link.href) : `data:image/svg+xml,${encodeURIComponent(faviconSvg(p))}`;
  }, [id, p]);
  if (id === "mono") return null;
  return <style>{paletteCss(p)}</style>;
}
