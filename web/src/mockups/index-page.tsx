import { ArrowRight, BookOpen, Bot, Building2, Globe, GitPullRequest, Layers, LogIn, type LucideIcon, Moon, Palette, Plug, Settings2, ShieldCheck, Smartphone, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { currentLogo, LogoMark } from "./brand/logos";
import { AccentPicker, setAccent, ThemePicker, useAccent, useThemeChoice } from "./lib/appearance";
import type { Edition } from "./data";
import { useNav } from "./lib/nav";
import { screenGroups, screens } from "./screens";
import { ThemeButton } from "./shell";

const groupIcon: Record<string, LucideIcon> = {
  "Brand & site": Globe,
  "Sign-in": LogIn,
  Reviews: GitPullRequest,
  "Review engine": Bot,
  Skills: BookOpen,
  Connections: Plug,
  Governance: ShieldCheck,
  "Across the app": Layers,
  "Enterprise admin": Building2,
};

export function IndexPage() {
  const { edition, setEdition, href } = useNav();
  const { resolvedTheme } = useTheme();
  const other = resolvedTheme === "dark" ? "light" : "dark";
  const accent = useAccent();
  const [theme, setTheme] = useThemeChoice();

  return (
    <div className="min-h-svh bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-4 sm:px-6">
          <LogoMark id={currentLogo} size={24} />
          <div className="mr-auto">
            <div className="text-sm font-semibold tracking-tight">corev 2 · M0 mockups</div>
            <div className="text-xs text-muted-foreground">Fake data, shadcn only, nothing wired to the API</div>
          </div>
          <ToggleGroup type="single" variant="outline" size="sm" value={edition} onValueChange={(v) => v && setEdition(v as Edition)} aria-label="Edition">
            <ToggleGroupItem value="personal">Personal</ToggleGroupItem>
            <ToggleGroupItem value="enterprise">Enterprise</ToggleGroupItem>
          </ToggleGroup>
          <ThemeButton />
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="mb-8 grid gap-4 md:grid-cols-[1.4fr_1fr]">
          <div className="space-y-3">
            <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">Every screen, both editions</h1>
            <p className="max-w-xl text-sm text-muted-foreground">
              Pick an edition above; screens that only exist in the other one say so. Each card opens the screen in the current theme, in the opposite theme, or inside a phone-width frame. The bar at the bottom of every screen switches edition and theme and steps through the list.
            </p>
            <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
              <Badge variant="secondary">{screens.length} screens</Badge>
              <Badge variant="secondary">{screens.filter((s) => s.edition === "enterprise").length} Enterprise-only</Badge>
              <Badge variant="secondary">{screens.filter((s) => s.edition === "personal").length} Personal-only</Badge>
              <Badge variant="secondary">⌘K inside the app</Badge>
            </div>
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Palette className="size-4 text-muted-foreground" /> Appearance
              </CardTitle>
              <CardDescription>The real setting from Settings → Appearance: theme and accent apply to every screen. The logo stays Ember.</CardDescription>
            </CardHeader>
            <div className="space-y-3 px-4">
              <ThemePicker value={theme} onChange={setTheme} className="w-full [&>*]:flex-1" />
              <AccentPicker value={accent} onChange={setAccent} />
            </div>
            <CardFooter className="gap-2">
              <Button asChild variant="outline" className="flex-1">
                <a href={href("brand")}>
                  <LogoMark size={16} /> Brand <ArrowRight />
                </a>
              </Button>
              <Button asChild variant="ghost">
                <a href={href("settings", { section: "appearance" })}>
                  <Settings2 /> In Settings
                </a>
              </Button>
            </CardFooter>
          </Card>
        </div>

        <div className="space-y-10">
          {screenGroups.map((g) => (
            <section key={g}>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
                {(() => {
                  const Icon = groupIcon[g] ?? Layers;
                  return <Icon className="size-4" />;
                })()}
                {g}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {screens
                  .filter((s) => s.group === g)
                  .map((s) => {
                    const off = s.edition && s.edition !== edition;
                    return (
                      <Card key={s.id} size="sm" className={off ? "opacity-60" : undefined}>
                        <CardHeader>
                          <CardTitle>
                            <a href={href(s.id)} className="hover:underline">
                              {s.title}
                            </a>
                          </CardTitle>
                          <CardDescription>{s.description}</CardDescription>
                          {s.edition && (
                            <CardAction>
                              <Badge variant="outline" className="capitalize">
                                {s.edition}
                              </Badge>
                            </CardAction>
                          )}
                        </CardHeader>
                        <CardFooter className="gap-1.5">
                          <Button size="sm" asChild>
                            <a href={href(s.id)}>
                              Open <ArrowRight />
                            </a>
                          </Button>
                          <Button size="sm" variant="outline" asChild>
                            <a href={href(s.id, { theme: other })}>
                              {other === "dark" ? <Moon /> : <Sun />} {other === "dark" ? "Dark" : "Light"}
                            </a>
                          </Button>
                          <Button size="sm" variant="ghost" asChild>
                            <a href={href("frame", { screen: s.id })}>
                              <Smartphone /> Mobile
                            </a>
                          </Button>
                        </CardFooter>
                      </Card>
                    );
                  })}
              </div>
            </section>
          ))}
        </div>
        <p className="mt-12 text-xs text-muted-foreground">© 2026 Phuzle Labs · corev is source-available: FSL-1.1-ALv2 for the core and Personal, PolyForm Noncommercial for Enterprise</p>
      </main>
    </div>
  );
}
