// The accent and theme pickers live in @/lib/appearance; the mockups add a ?theme= URL override.
import { useTheme } from "next-themes";
import type { ThemeChoice } from "@/lib/appearance";
import { useNav } from "./nav";

export { accents, AccentPicker, AccentSwatch, AccentSync, DEFAULT_ACCENT, setAccent, ThemePicker, useAccent, type AccentId, type ThemeChoice } from "@/lib/appearance";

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

