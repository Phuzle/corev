import { ArrowLeft, Ban, Bot, Boxes, Check, CircleAlert, Copy, GitPullRequest, Lock, Palette, Plus, RotateCw, Settings, ShieldCheck, Star, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { BrandIcon, brandIds, brandTitle } from "@/components/brand-icon";
import { officialBrands, type OfficialBrandId } from "@/assets/brands";
import { ember, LogoMark, Lockup } from "../brand/logos";
import { accents, AccentSwatch } from "../lib/appearance";
import { useNav } from "../lib/nav";
import { ThemeButton } from "../shell";

// Brand tiles show fixed light and dark surfaces on purpose, whatever the page theme is,
// so the mark on them takes fixed Ember colours instead of the --logo-* variables.
const LIGHT = "bg-white text-neutral-950 ring-1 ring-neutral-200";
const DARK = "bg-neutral-950 text-white ring-1 ring-neutral-800";
const onLight = { color: ember.light.ink, accent: ember.light.fork };
const onDark = { color: ember.dark.ink, accent: ember.dark.fork };
const surfaces = [
  { cls: LIGHT, label: "On light", c: onLight },
  { cls: DARK, label: "On dark", c: onDark },
];

const swatches = [
  { name: "Ink · light", hex: ember.light.ink, use: "Bubble on light surfaces" },
  { name: "Fork · light", hex: ember.light.fork, use: "Fork on light surfaces" },
  { name: "Ink · dark", hex: ember.dark.ink, use: "Bubble on dark surfaces" },
  { name: "Fork · dark", hex: ember.dark.fork, use: "Fork on dark surfaces, app icon" },
];

const rules: { ok: boolean; text: string }[] = [
  { ok: true, text: "Ember on every surface: favicon, sidebar, site, OG image, README, app icon." },
  { ok: true, text: "One-colour (currentColor) only where colour isn't possible: print, a terminal, an embossed sticker." },
  { ok: true, text: "Clear space of one ring width (2 units of 24) on every side; never smaller than 16 px." },
  { ok: false, text: "Don't tint the mark with the user's accent. Plum, Indigo or Moss UIs still show an Ember logo." },
  { ok: false, text: "Don't rotate, outline, add a check mark or put it in a speech bubble: corev never approves a PR." },
  { ok: false, text: "Don't place another company's logo inside or touching the mark." },
];

export default function Brand() {
  const { href } = useNav();
  const copy = (hex: string) => {
    void navigator.clipboard?.writeText(hex);
    toast.success(`Copied ${hex}`);
  };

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
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <LogoMark size={16} /> Brand
          </span>
          <div className="ml-auto" />
          <ThemeButton />
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-12 px-4 py-8 sm:px-6">
        <section className="grid items-center gap-6 lg:grid-cols-[1fr_1.1fr]">
          <div className="space-y-3">
            <Badge variant="secondary" className="gap-1">
              <Check /> Final mark
            </Badge>
            <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">The comment fork, in Ember</h1>
            <p className="max-w-xl text-sm text-muted-foreground">
              A comment bubble whose mouth opens into a fork: one review, many agents fanning out. It's drawn like a lucide icon (24-unit grid, 2 px stroke, round caps and joins) so it sits well next to the UI icons. The bubble is graphite on light and warm white on dark; the fork is always ember. The wordmark is Geist Semibold with tight tracking.
            </p>
            <p className="max-w-xl text-sm text-muted-foreground">
              The logo never follows the UI accent. Users pick their own accent in{" "}
              <a className="font-medium text-foreground underline-offset-4 hover:underline" href={href("settings", { section: "appearance" })}>
                Settings → Appearance
              </a>
              ; Plum is the default.
            </p>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {accents.map((a) => (
                <span key={a.id} className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs">
                  <AccentSwatch id={a.id} className="size-3" /> {a.name}
                </span>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            {surfaces.map((s) => (
              <div key={s.label} className={cn("flex aspect-square flex-col items-center justify-center gap-4 rounded-2xl p-6", s.cls)}>
                <LogoMark size={160} className="size-[55%]" {...s.c} />
                <span className="text-xs opacity-60">{s.label}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="flex items-center gap-2 font-heading text-lg font-semibold tracking-tight">
            <Palette className="size-5 text-muted-foreground" /> Colours
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {swatches.map((s) => (
              <button key={s.name} type="button" onClick={() => copy(s.hex)} className="group flex items-center gap-3 rounded-xl border p-3 text-left outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50">
                <span className="size-10 shrink-0 rounded-lg ring-1 ring-foreground/10" style={{ background: s.hex }} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{s.name}</span>
                  <span className="block font-mono text-xs text-muted-foreground">{s.hex}</span>
                  <span className="block truncate text-xs text-muted-foreground">{s.use}</span>
                </span>
                <Copy className="size-4 text-muted-foreground opacity-0 group-hover:opacity-100" />
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            In CSS these are <code className="font-mono">--logo-ink</code> and <code className="font-mono">--logo-fork</code> in <code className="font-mono">web/src/index.css</code>, set for light and dark.
          </p>
        </section>

        <section className="space-y-4">
          <h2 className="font-heading text-lg font-semibold tracking-tight">Sizes</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {surfaces.map((s) => (
              <div key={s.label} className={cn("rounded-xl p-5", s.cls)}>
                <div className="mb-4 text-xs opacity-60">{s.label}</div>
                <div className="flex flex-wrap items-end gap-x-7 gap-y-5">
                  <figure className="flex flex-col items-center gap-2">
                    <LogoMark size={16} small {...s.c} />
                    <figcaption className="text-[10px] opacity-60">16 · simplified</figcaption>
                  </figure>
                  <figure className="flex flex-col items-center gap-2">
                    <LogoMark size={24} {...s.c} />
                    <figcaption className="text-[10px] opacity-60">24</figcaption>
                  </figure>
                  <figure className="flex flex-col items-center gap-2">
                    <LogoMark size={32} {...s.c} />
                    <figcaption className="text-[10px] opacity-60">32</figcaption>
                  </figure>
                  <figure className="flex flex-col items-start gap-2">
                    <Lockup size={20} {...s.c} />
                    <figcaption className="text-[10px] opacity-60">lockup 20</figcaption>
                  </figure>
                  <figure className="flex flex-col items-start gap-2">
                    <Lockup size={32} {...s.c} />
                    <figcaption className="text-[10px] opacity-60">lockup 32</figcaption>
                  </figure>
                  <figure className="flex flex-col items-center gap-2">
                    <LogoMark size={32} tone="current" />
                    <figcaption className="text-[10px] opacity-60">one colour</figcaption>
                  </figure>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="grid gap-4 lg:grid-cols-2">
          <Card size="sm">
            <CardHeader>
              <CardTitle>App icon</CardTitle>
              <CardDescription>Graphite tile, warm-white bubble, light ember fork. Docker Desktop, the macOS dock, a PWA install.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-end gap-5">
                {[128, 64, 32].map((s) => (
                  <figure key={s} className="flex flex-col items-center gap-2">
                    <div className="flex items-center justify-center shadow-md" style={{ width: s, height: s, borderRadius: s * 0.225, background: ember.tile.bg }}>
                      <LogoMark size={s * 0.6} small={s <= 32} color={ember.tile.ink} accent={ember.tile.fork} />
                    </div>
                    <figcaption className="text-[10px] text-muted-foreground">{s}</figcaption>
                  </figure>
                ))}
                <figure className="flex flex-col items-center gap-2">
                  <div className="flex items-center justify-center bg-white shadow-md ring-1 ring-neutral-200" style={{ width: 64, height: 64, borderRadius: 14 }}>
                    <LogoMark size={38} {...onLight} />
                  </div>
                  <figcaption className="text-[10px] text-muted-foreground">inverse</figcaption>
                </figure>
              </div>
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle>Favicon</CardTitle>
              <CardDescription>The Ember tile at 16 px, the same file in light and dark browsers.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {[
                { surface: "bg-neutral-200 text-neutral-900", tab: "bg-white", dim: "text-neutral-500" },
                { surface: "bg-neutral-900 text-neutral-100", tab: "bg-neutral-800", dim: "text-neutral-400" },
              ].map((t, i) => (
                <div key={i} className={cn("rounded-lg px-2 pt-2", t.surface)}>
                  <div className="flex items-end gap-1">
                    <div className={cn("flex h-8 w-52 max-w-[60%] items-center gap-2 rounded-t-lg px-3 text-xs", t.tab)}>
                      <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px]" style={{ background: ember.tile.bg }}>
                        <LogoMark size={12} small strokeWidth={2.4} color={ember.tile.ink} accent={ember.tile.fork} />
                      </span>
                      <span className="flex-1 truncate">Queue · corev</span>
                      <X className={cn("size-3", t.dim)} />
                    </div>
                    <div className={cn("flex h-8 min-w-0 flex-1 items-center gap-2 px-3 text-xs", t.dim)}>
                      <GitPullRequest className="size-3.5 shrink-0" />
                      <span className="truncate">Pull request #482</span>
                    </div>
                    <Plus className={cn("mb-2 size-4", t.dim)} />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card size="sm" className="lg:col-span-2">
            <CardHeader>
              <CardTitle>OG image</CardTitle>
              <CardDescription>1200 × 630, for link previews of corev.phuzle.com and the GitHub repo.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 md:grid-cols-2">
              {[surfaces[1], surfaces[0]].map((s) => (
                <div key={s.label} className={cn("relative aspect-[1200/630] overflow-hidden rounded-lg", s.cls)}>
                  <LogoMark size={400} strokeWidth={1.25} className="absolute -right-[12%] -bottom-[25%] size-[70%] opacity-[0.12]" {...s.c} />
                  <div className="absolute inset-0 flex flex-col justify-between p-[6%]">
                    <Lockup size={30} {...s.c} />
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
              {surfaces.map((s) => (
                <div key={s.label} className={cn("flex flex-col items-center gap-3 rounded-lg px-4 py-8 text-center", s.cls)}>
                  <Lockup size={36} {...s.c} />
                  <div className="text-sm opacity-70">AI code review you run yourself.</div>
                  <div className="flex flex-wrap justify-center gap-1.5 text-[10px]">
                    {["FSL-1.1-ALv2", "Personal & Enterprise", "local models"].map((b) => (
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
              <CardDescription>Sidebar header, unlock screen and next to lucide icons at 20 px. The mark stays Ember; buttons and focus rings take the user's accent.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-6">
              <div className="flex h-10 w-60 items-center gap-2 rounded-lg border bg-sidebar px-3">
                <LogoMark size={20} />
                <span className="text-[15px] font-semibold tracking-tight" style={{ letterSpacing: "-0.03em" }}>
                  corev
                </span>
                <span className="ml-auto rounded border px-1.5 py-px text-[10px] text-muted-foreground">Personal</span>
              </div>
              <div className="flex items-center gap-3 rounded-lg border px-3 py-2 text-muted-foreground">
                <GitPullRequest className="size-5" />
                <Bot className="size-5" />
                <LogoMark size={20} />
                <ShieldCheck className="size-5" />
                <Settings className="size-5" />
              </div>
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-lg bg-muted">
                  <LogoMark size={20} />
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
        </section>

        <section className="space-y-4">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 font-heading text-lg font-semibold tracking-tight">
              <Boxes className="size-5 text-muted-foreground" /> Product marks
            </h2>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Every third-party mark <code className="font-mono">BrandIcon</code> can show, in colour and in one colour. Simple Icons (CC0) first; the rest come from each company's brand page or Brandfetch, listed in <code className="font-mono">web/src/assets/brands/SOURCES.md</code>. Marks with no official SVG show a lucide icon and are flagged.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {[...brandIds].sort((a, b) => brandTitle(a).localeCompare(brandTitle(b))).map((id) => {
              const official = id in officialBrands ? officialBrands[id as OfficialBrandId] : undefined;
              const missing = official && !official.src;
              return (
                <div key={id} className="flex items-center gap-2 rounded-lg border px-2.5 py-2 text-sm">
                  <BrandIcon brand={id} className="size-5" />
                  <BrandIcon brand={id} tone="mono" className="size-4 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{brandTitle(id)}</span>
                  {missing ? (
                    <span title="No official SVG yet" className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                      <CircleAlert className="size-3.5" /> gap
                    </span>
                  ) : official ? (
                    <span className="text-[10px] text-muted-foreground">official</span>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="font-heading text-lg font-semibold tracking-tight">Use</h2>
          <ul className="grid gap-2 md:grid-cols-2">
            {rules.map((r) => (
              <li key={r.text} className="flex items-start gap-2.5 rounded-lg border p-3 text-sm">
                {r.ok ? <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <Ban className="mt-0.5 size-4 shrink-0 text-destructive" />}
                <span>
                  <span className="sr-only">{r.ok ? "Do: " : "Don't: "}</span>
                  {r.text}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
