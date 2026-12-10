import { ArrowLeft, ArrowRight, Bot, Check, GitPullRequest, Lock, Plus, RotateCw, Settings, ShieldCheck, Star, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { currentLogo, type LogoId, LogoMark, Lockup, logoOptions } from "../brand/logos";
import { useNav } from "../lib/nav";
import { ThemeButton } from "../shell";

// Brand tiles show fixed light and dark surfaces on purpose, whatever the page theme is.
const LIGHT = "bg-white text-neutral-950 ring-1 ring-neutral-200";
const DARK = "bg-neutral-950 text-white ring-1 ring-neutral-800";

export default function Brand() {
  const { href } = useNav();
  const [picked, setPicked] = useState<LogoId | null>(null);

  return (
    <div className="min-h-svh bg-background pb-24">
      <header className="sticky top-0 z-20 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-3 sm:px-6">
          <Button variant="ghost" size="sm" asChild>
            <a href={href("index")}>
              <ArrowLeft /> Mockups
            </a>
          </Button>
          <Separator orientation="vertical" className="data-[orientation=vertical]:h-4" />
          <span className="text-sm font-medium">Logo options</span>
          <nav className="ml-auto hidden items-center gap-1 sm:flex">
            {logoOptions.map((o) => (
              <Button key={o.id} variant="ghost" size="sm" asChild>
                <a href={`#opt-${o.id}`} onClick={(e) => (e.preventDefault(), document.getElementById(`opt-${o.id}`)?.scrollIntoView({ behavior: "smooth" }))}>
                  <LogoMark id={o.id} size={14} /> {o.name.split(" · ")[0]}
                </a>
              </Button>
            ))}
          </nav>
          <ThemeButton />
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-14 px-4 py-8 sm:px-6">
        <section className="space-y-6">
          <div className="max-w-2xl space-y-2">
            <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">Logo marks for corev</h1>
            <p className="text-sm text-muted-foreground">
              Each mark is drawn like a lucide icon: a 24-unit grid, 2 px stroke, round caps and joins, one colour. The wordmark is Geist Semibold with tight tracking. Pick one and the favicon, app icon, OG image and README header follow from it. None of them uses a check mark, because corev never approves a PR.
            </p>
            <Button size="sm" variant="outline" className="mt-2" asChild>
              <a href={href("colors")}>
                <LogoMark id="fork" size={16} tone="brand" /> D in colour: four variants <ArrowRight />
              </a>
            </Button>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {logoOptions.map((o) => (
              <Card key={o.id} className={cn(picked === o.id && "ring-2 ring-foreground")}>
                <CardHeader>
                  <CardTitle className="flex items-center justify-between">
                    {o.name}
                    {currentLogo === o.id && <Badge variant="secondary">In the app shell now</Badge>}
                  </CardTitle>
                  <CardDescription>{o.idea}</CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col items-center gap-5 py-6">
                  <Lockup id={o.id} size={44} />
                  <div className="flex items-center gap-3 rounded-lg border px-3 py-2 text-muted-foreground">
                    <GitPullRequest className="size-5" />
                    <Bot className="size-5" />
                    <LogoMark id={o.id} size={20} className="text-foreground" />
                    <ShieldCheck className="size-5" />
                    <Settings className="size-5" />
                  </div>
                  <span className="text-xs text-muted-foreground">Next to lucide icons at 20 px</span>
                </CardContent>
                <CardFooter>
                  <Button
                    className="w-full"
                    variant={picked === o.id ? "default" : "outline"}
                    onClick={() => {
                      setPicked(o.id);
                      toast(`${o.name} noted for this preview`, { description: "Tell Claude in chat which one you want; nothing is saved here." });
                    }}
                  >
                    {picked === o.id ? <Check /> : null} {picked === o.id ? "Picked" : "I like this one"}
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
        </section>

        {logoOptions.map((o) => (
          <OptionSection key={o.id} id={o.id} name={o.name} />
        ))}
      </main>
    </div>
  );
}

function OptionSection({ id, name }: { id: LogoId; name: string }) {
  const [bigTheme, setBigTheme] = useState<"both" | "light" | "dark">("both");
  return (
    <section id={`opt-${id}`} className="scroll-mt-20 space-y-6">
      <div className="flex items-center gap-3">
        <LogoMark id={id} size={28} />
        <h2 className="font-heading text-xl font-semibold tracking-tight">{name}</h2>
      </div>

      {/* 16 and 32 px, light and dark */}
      <div className="grid gap-4 md:grid-cols-2">
        {[LIGHT, DARK].map((surface, i) => (
          <div key={i} className={cn("rounded-xl p-5", surface)}>
            <div className="mb-4 text-xs opacity-60">{i === 0 ? "Light" : "Dark"}</div>
            <div className="flex flex-wrap items-end gap-x-8 gap-y-5">
              <figure className="flex flex-col items-center gap-2">
                <LogoMark id={id} size={16} />
                <figcaption className="text-[10px] opacity-60">16 px</figcaption>
              </figure>
              <figure className="flex flex-col items-center gap-2">
                <LogoMark id={id} size={16} strokeWidth={2.5} />
                <figcaption className="text-[10px] opacity-60">16 px · 2.5 stroke</figcaption>
              </figure>
              {id === "fork" && (
                <figure className="flex flex-col items-center gap-2">
                  <LogoMark id={id} size={16} small />
                  <figcaption className="text-[10px] opacity-60">16 px · simplified</figcaption>
                </figure>
              )}
              <figure className="flex flex-col items-center gap-2">
                <LogoMark id={id} size={32} />
                <figcaption className="text-[10px] opacity-60">32 px</figcaption>
              </figure>
              <figure className="flex flex-col items-start gap-2">
                <Lockup id={id} size={16} />
                <figcaption className="text-[10px] opacity-60">lockup 16</figcaption>
              </figure>
              <figure className="flex flex-col items-start gap-2">
                <Lockup id={id} size={32} />
                <figcaption className="text-[10px] opacity-60">lockup 32</figcaption>
              </figure>
            </div>
          </div>
        ))}
      </div>

      {/* 512 px */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">512 px</h3>
          <Tabs value={bigTheme} onValueChange={(v) => setBigTheme(v as typeof bigTheme)}>
            <TabsList>
              <TabsTrigger value="both">Both</TabsTrigger>
              <TabsTrigger value="light">Light</TabsTrigger>
              <TabsTrigger value="dark">Dark</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <div className="flex flex-wrap gap-4">
          {(bigTheme === "both" ? [LIGHT, DARK] : bigTheme === "light" ? [LIGHT] : [DARK]).map((surface, i) => (
            <div key={i} className={cn("flex aspect-square w-full max-w-[512px] items-center justify-center rounded-2xl", surface)}>
              <LogoMark id={id} size={512} className="size-full" />
            </div>
          ))}
        </div>
      </div>

      {/* Previews */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card size="sm">
          <CardHeader>
            <CardTitle>Favicon</CardTitle>
            <CardDescription>16 px in a browser tab.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {[
              { surface: "bg-neutral-200 text-neutral-900", tab: "bg-white", dim: "text-neutral-500" },
              { surface: "bg-neutral-900 text-neutral-100", tab: "bg-neutral-800", dim: "text-neutral-400" },
            ].map((t, i) => (
              <div key={i} className={cn("rounded-lg px-2 pt-2", t.surface)}>
                <div className="flex items-end gap-1">
                  <div className={cn("flex h-8 w-52 max-w-[60%] items-center gap-2 rounded-t-lg px-3 text-xs", t.tab)}>
                    <LogoMark id={id} size={16} small strokeWidth={id === "fork" ? 2 : 2.5} />
                    <span className="flex-1 truncate">Queue · corev</span>
                    <X className={cn("size-3", t.dim)} />
                  </div>
                  <div className={cn("flex h-8 min-w-0 flex-1 items-center gap-2 px-3 text-xs", t.dim)}>
                    <span className="size-4 shrink-0 rounded-full bg-current opacity-30" />
                    <span className="truncate">Pull request #482</span>
                  </div>
                  <Plus className={cn("mb-2 size-4", t.dim)} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle>App icon</CardTitle>
            <CardDescription>Docker Desktop, the macOS dock, a PWA install.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-end gap-5">
              {[128, 64, 32].map((s) => (
                <figure key={s} className="flex flex-col items-center gap-2">
                  <div className="flex items-center justify-center bg-neutral-950 text-white shadow-md" style={{ width: s, height: s, borderRadius: s * 0.225 }}>
                    <LogoMark id={id} size={s * 0.58} small={s <= 32} strokeWidth={s <= 32 && id !== "fork" ? 2.5 : 2} />
                  </div>
                  <figcaption className="text-[10px] text-muted-foreground">{s}</figcaption>
                </figure>
              ))}
              <figure className="flex flex-col items-center gap-2">
                <div className="flex items-center justify-center bg-white text-neutral-950 shadow-md ring-1 ring-neutral-200" style={{ width: 64, height: 64, borderRadius: 14 }}>
                  <LogoMark id={id} size={37} />
                </div>
                <figcaption className="text-[10px] text-muted-foreground">inverse</figcaption>
              </figure>
            </div>
          </CardContent>
        </Card>

        <Card size="sm" className="lg:col-span-2">
          <CardHeader>
            <CardTitle>OG image</CardTitle>
            <CardDescription>1200 × 630, used for link previews of corev.phuzle.com and the GitHub repo.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            {[DARK, LIGHT].map((surface, i) => (
              <div key={i} className={cn("relative aspect-[1200/630] overflow-hidden rounded-lg", surface)}>
                <LogoMark id={id} size={400} strokeWidth={1.25} className="absolute -right-[12%] -bottom-[25%] size-[70%] opacity-[0.07]" />
                <div className="absolute inset-0 flex flex-col justify-between p-[6%]">
                  <Lockup id={id} size={30} />
                  <div className="space-y-1.5">
                    <div className="text-[clamp(14px,2.6vw,26px)] leading-tight font-semibold tracking-tight">AI code review you run yourself.</div>
                    <div className="text-[clamp(9px,1.2vw,13px)] opacity-60">Agents, skills and any model · GitHub, GitLab, Gitea, Bitbucket, Azure DevOps</div>
                  </div>
                  <div className="flex items-center justify-between text-[clamp(8px,1vw,12px)] opacity-60">
                    <span>corev.phuzle.com</span>
                    <span>Phuzle Labs</span>
                  </div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card size="sm" className="lg:col-span-2">
          <CardHeader>
            <CardTitle>README header</CardTitle>
            <CardDescription>Top of github.com/phuzle/corev, light and dark (GitHub picks via prefers-color-scheme).</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            {[LIGHT, DARK].map((surface, i) => (
              <div key={i} className={cn("flex flex-col items-center gap-3 rounded-lg px-4 py-8 text-center", surface)}>
                <Lockup id={id} size={36} />
                <div className="text-sm opacity-70">AI code review you run yourself.</div>
                <div className="flex flex-wrap justify-center gap-1.5 text-[10px]">
                  {["MIT", "Personal & Enterprise", "local models"].map((b) => (
                    <span key={b} className="rounded border border-current/20 px-1.5 py-0.5 opacity-70">
                      {b}
                    </span>
                  ))}
                  <span className="inline-flex items-center gap-1 rounded border border-current/20 px-1.5 py-0.5 opacity-70">
                    <Star className="size-2.5" /> Star
                  </span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card size="sm" className="lg:col-span-2">
          <CardHeader>
            <CardTitle>In the app</CardTitle>
            <CardDescription>Sidebar header, unlock screen, empty states.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-6">
            <div className="flex h-10 w-60 items-center gap-2 rounded-lg border bg-sidebar px-3">
              <LogoMark id={id} size={20} />
              <span className="text-[15px] font-semibold tracking-tight" style={{ letterSpacing: "-0.03em" }}>
                corev
              </span>
              <span className="ml-auto rounded border px-1.5 py-px text-[10px] text-muted-foreground">Personal</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center rounded-lg bg-muted">
                <LogoMark id={id} size={20} />
              </span>
              <span className="flex size-10 items-center justify-center rounded-full border">
                <Lock className="size-4" />
              </span>
              <span className="flex size-10 items-center justify-center rounded-lg bg-muted">
                <RotateCw className="size-4 animate-spin [animation-duration:3s]" />
              </span>
            </div>
          </CardContent>
        </Card>
      </div>
      <Separator />
    </section>
  );
}
