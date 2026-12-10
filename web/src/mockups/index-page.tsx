import { ArrowRight, Moon, Smartphone, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { currentLogo, LogoMark } from "./brand/logos";
import { palettes } from "./brand/palettes";
import type { Edition } from "./data";
import { useNav } from "./lib/nav";
import { screenGroups, screens } from "./screens";
import { ThemeButton } from "./shell";

export function IndexPage() {
  const { edition, setEdition, href } = useNav();
  const { resolvedTheme } = useTheme();
  const other = resolvedTheme === "dark" ? "light" : "dark";

  return (
    <div className="min-h-svh bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-4 sm:px-6">
          <LogoMark id={currentLogo} size={24} tone="brand" />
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
              <CardTitle>Logo D · now pick a colour</CardTitle>
              <CardDescription>The comment fork (B + C) is in the app. Five colour options, each recolours every screen.</CardDescription>
            </CardHeader>
            <div className="flex items-center justify-around px-4 pb-1">
              {palettes.map((p) => (
                <a key={p.id} href={href("colors")} className="flex flex-col items-center gap-2 rounded-md p-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                  <LogoMark id="fork" size={36} color={p.light.icon} accent={p.light.accent} className="dark:hidden" />
                  <LogoMark id="fork" size={36} color={p.dark.icon} accent={p.dark.accent} className="hidden dark:block" />
                  <span className="text-xs text-muted-foreground">{p.name}</span>
                </a>
              ))}
            </div>
            <CardFooter className="gap-2">
              <Button asChild className="flex-1">
                <a href={href("colors")}>
                  Colour variants <ArrowRight />
                </a>
              </Button>
              <Button asChild variant="outline">
                <a href={href("brand")}>All marks</a>
              </Button>
            </CardFooter>
          </Card>
        </div>

        <div className="space-y-10">
          {screenGroups.map((g) => (
            <section key={g}>
              <h2 className="mb-3 text-sm font-medium text-muted-foreground">{g}</h2>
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
                            <a href={href(s.id)}>Open</a>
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
        <p className="mt-12 text-xs text-muted-foreground">© 2026 Phuzle Labs · corev is MIT licensed</p>
      </main>
    </div>
  );
}
