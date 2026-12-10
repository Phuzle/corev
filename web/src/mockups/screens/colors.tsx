import { ArrowLeft, Check, ChevronDown, Copy, Plus, TriangleAlert, X } from "lucide-react";
import type { CSSProperties } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LogoMark, Lockup } from "../brand/logos";
import { type Palette, type PaletteId, palettes, setPalette, type Tokens, tokenRows, tokenVars, usePalette } from "../brand/palettes";
import { useNav } from "../lib/nav";
import { ThemeButton } from "../shell";

const variants = palettes.filter((p) => p.id !== "mono");

function copy(hex: string) {
  navigator.clipboard?.writeText(hex).then(
    () => toast(`Copied ${hex}`),
    () => toast(hex, { description: "Copy blocked by the browser." }),
  );
}

function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
}

export default function Colors() {
  const { href } = useNav();
  const applied = usePalette();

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
          <span className="text-sm font-medium">Logo colours</span>
          <nav className="ml-auto hidden items-center gap-1 md:flex">
            {variants.map((p) => (
              <Button key={p.id} variant="ghost" size="sm" asChild>
                <a href={`#var-${p.id}`} onClick={(e) => (e.preventDefault(), scrollTo(`var-${p.id}`))}>
                  <LogoMark id="fork" size={14} color={p.light.icon} accent={p.light.accent} className="dark:hidden" />
                  <LogoMark id="fork" size={14} color={p.dark.icon} accent={p.dark.accent} className="hidden dark:block" />
                  {p.name}
                </a>
              </Button>
            ))}
          </nav>
          <Button variant="ghost" size="sm" className="ml-auto md:ml-0" asChild>
            <a href={href("brand")}>All marks</a>
          </Button>
          <ThemeButton />
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-14 px-4 py-8 sm:px-6">
        <section className="space-y-6">
          <div className="max-w-2xl space-y-2">
            <h1 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">Colour for logo D</h1>
            <p className="text-sm text-muted-foreground">
              The bubble takes the <b className="font-medium text-foreground">icon</b> colour and the fork takes the <b className="font-medium text-foreground">accent</b>, so the
              agents fanning out stand apart from the comment. Each variant also sets primary, secondary, focus ring and neutrals for light and dark. Press{" "}
              <b className="font-medium text-foreground">Apply</b> to recolour every mockup; the colour dot in the bottom bar switches it anywhere.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {palettes.map((p) => (
              <OverviewCard key={p.id} p={p} applied={applied === p.id} />
            ))}
          </div>
        </section>

        {variants.map((p) => (
          <VariantSection key={p.id} p={p} applied={applied === p.id} />
        ))}
      </main>
    </div>
  );
}

function ApplyButton({ id, applied, className }: { id: PaletteId; applied: boolean; className?: string }) {
  return (
    <Button
      size="sm"
      variant={applied ? "secondary" : "outline"}
      className={className}
      onClick={() => {
        setPalette(id);
        toast(applied ? "Already applied" : "Applied to all mockups", { description: "Switch it back from the colour dot in the bottom bar." });
      }}
    >
      {applied && <Check />} {applied ? "Applied" : "Apply"}
    </Button>
  );
}

function OverviewCard({ p, applied }: { p: Palette; applied: boolean }) {
  return (
    <Card size="sm" className={cn("justify-between", applied && "ring-2 ring-primary")}>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2">
          {p.name}
          {p.id === "mono" && <Badge variant="outline">Today</Badge>}
        </CardTitle>
        <CardDescription>{p.idea}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 overflow-hidden rounded-lg ring-1 ring-foreground/10">
          {(["light", "dark"] as const).map((m) => (
            <div key={m} className="flex aspect-square items-center justify-center" style={{ background: p[m].background }}>
              <LogoMark id="fork" size={56} color={p[m].icon} accent={p[m].accent} />
            </div>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          {(["icon", "accent", "primary", "secondary"] as const).map((k) => (
            <span key={k} title={`${k} ${p.light[k]}`} className="size-5 rounded-full ring-1 ring-foreground/15" style={{ background: p.light[k] }} />
          ))}
          <span className="ml-auto text-[10px] text-muted-foreground">light</span>
        </div>
      </CardContent>
      <CardFooter>
        <ApplyButton id={p.id} applied={applied} className="w-full" />
      </CardFooter>
    </Card>
  );
}

function VariantSection({ p, applied }: { p: Palette; applied: boolean }) {
  return (
    <section id={`var-${p.id}`} className="scroll-mt-20 space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <LogoMark id="fork" size={28} color={p.light.icon} accent={p.light.accent} className="mt-0.5 dark:hidden" />
        <LogoMark id="fork" size={28} color={p.dark.icon} accent={p.dark.accent} className="mt-0.5 hidden dark:block" />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="font-heading text-xl font-semibold tracking-tight">{p.name}</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{p.idea}</p>
          <p className="flex max-w-2xl items-start gap-1.5 text-xs text-muted-foreground">
            <TriangleAlert className="mt-px size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            {p.caveat}
          </p>
        </div>
        <ApplyButton id={p.id} applied={applied} />
      </div>

      {/* Marks on the variant's own light and dark backgrounds */}
      <div className="grid gap-4 md:grid-cols-2">
        {(["light", "dark"] as const).map((m) => {
          const t = p[m];
          return (
            <div key={m} className="space-y-6 rounded-xl p-5 ring-1" style={{ background: t.background, color: t.foreground, ["--tw-ring-color" as string]: t.border }}>
              <div className="text-xs capitalize" style={{ color: t.mutedFg }}>
                {m}
              </div>
              <div className="flex justify-center py-2">
                <LogoMark id="fork" size={168} color={t.icon} accent={t.accent} className="max-w-full" />
              </div>
              <div className="flex flex-wrap items-end gap-x-7 gap-y-4">
                <Fig label="16 · simplified" color={t.mutedFg}>
                  <LogoMark id="fork" size={16} small color={t.icon} accent={t.accent} />
                </Fig>
                <Fig label="24" color={t.mutedFg}>
                  <LogoMark id="fork" size={24} color={t.icon} accent={t.accent} />
                </Fig>
                <Fig label="32" color={t.mutedFg}>
                  <LogoMark id="fork" size={32} color={t.icon} accent={t.accent} />
                </Fig>
                <Fig label="lockup 32" color={t.mutedFg} start>
                  <Lockup id="fork" size={32} color={t.icon} accent={t.accent} />
                </Fig>
                <Fig label="one colour" color={t.mutedFg}>
                  <LogoMark id="fork" size={32} color={t.icon} />
                </Fig>
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card size="sm">
          <CardHeader>
            <CardTitle>App icon</CardTitle>
            <CardDescription>Filled: the mark in white with the fork in a light accent.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-5">
            {[128, 64, 32].map((s) => (
              <Fig key={s} label={String(s)}>
                <span className="flex items-center justify-center shadow-md" style={{ width: s, height: s, borderRadius: s * 0.225, background: p.appIcon.bg }}>
                  <LogoMark id="fork" size={s * 0.6} small={s <= 32} color={p.appIcon.mark} accent={p.appIcon.accent} />
                </span>
              </Fig>
            ))}
            <Fig label="inverse">
              <span className="flex size-16 items-center justify-center rounded-[14px] bg-white shadow-md ring-1 ring-neutral-200">
                <LogoMark id="fork" size={38} color={p.light.icon} accent={p.light.accent} />
              </span>
            </Fig>
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader>
            <CardTitle>Favicon</CardTitle>
            <CardDescription>16 px, filled so it reads on light and dark tab bars.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {[
              { surface: "bg-neutral-200 text-neutral-900", tab: "bg-white", dim: "text-neutral-500" },
              { surface: "bg-neutral-900 text-neutral-100", tab: "bg-neutral-800", dim: "text-neutral-400" },
            ].map((c, i) => (
              <div key={i} className={cn("rounded-lg px-2 pt-2", c.surface)}>
                <div className="flex items-end gap-1">
                  <div className={cn("flex h-8 w-52 max-w-[60%] items-center gap-2 rounded-t-lg px-3 text-xs", c.tab)}>
                    <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px]" style={{ background: p.appIcon.bg }}>
                      <LogoMark id="fork" size={13} small strokeWidth={2.4} color={p.appIcon.mark} accent={p.appIcon.accent} />
                    </span>
                    <span className="flex-1 truncate">Queue · corev</span>
                    <X className={cn("size-3", c.dim)} />
                  </div>
                  <div className={cn("flex h-8 min-w-0 flex-1 items-center gap-2 px-3 text-xs", c.dim)}>
                    <span className="size-4 shrink-0 rounded-full bg-current opacity-30" />
                    <span className="truncate">Pull request #482</span>
                  </div>
                  <Plus className={cn("mb-2 size-4", c.dim)} />
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {/* Live UI in the variant's tokens */}
      <div className="space-y-3">
        <h3 className="text-sm font-medium">In the app</h3>
        <div className="grid gap-4 lg:grid-cols-2">
          <UiPreview t={p.light} />
          <UiPreview t={p.dark} dark />
        </div>
      </div>

      <TokenTable p={p} />
      <Separator />
    </section>
  );
}

function Fig({ label, color, start, children }: { label: string; color?: string; start?: boolean; children: React.ReactNode }) {
  return (
    <figure className={cn("flex flex-col gap-2", start ? "items-start" : "items-center")}>
      {children}
      <figcaption className={cn("text-[10px]", !color && "text-muted-foreground")} style={color ? { color } : undefined}>
        {label}
      </figcaption>
    </figure>
  );
}

/** Real shadcn components with the variant's tokens set on a wrapper. */
function UiPreview({ t, dark }: { t: Tokens; dark?: boolean }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border bg-background text-foreground", dark && "dark")} style={tokenVars(t) as CSSProperties}>
      <div className="grid sm:grid-cols-[150px_1fr]">
        <aside className="hidden space-y-0.5 border-r bg-sidebar p-2.5 text-sm sm:block">
          <div className="mb-3 px-1.5 py-1">
            <Lockup id="fork" size={18} tone="brand" />
          </div>
          {["Queue", "Agents", "Policies", "Usage"].map((n, i) => (
            <div key={n} className={cn("rounded-md px-2 py-1.5", i === 0 ? "bg-sidebar-accent font-medium" : "text-muted-foreground")}>
              {n}
            </div>
          ))}
        </aside>
        <div className="min-w-0 space-y-3 p-4">
          <div className="flex items-center gap-2 sm:hidden">
            <Lockup id="fork" size={16} tone="brand" />
          </div>
          <div>
            <div className="font-mono text-xs text-muted-foreground">acme/payments#482</div>
            <div className="font-semibold tracking-tight">Retry webhook deliveries with idempotency keys</div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Badge>Ready to post</Badge>
            <Badge variant="secondary">Payments strict</Badge>
            <Badge variant="outline">3m 12s</Badge>
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Agents · 7 of 11 done</span>
              <span>$0.42</span>
            </div>
            <Progress value={64} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm">Approve &amp; post</Button>
            <Button size="sm" variant="secondary">
              Re-run
            </Button>
            <Button size="sm" variant="outline">
              GitHub
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Switch defaultChecked aria-label="Auto-post" />
            <span className="text-sm">Auto-post</span>
            <a href="#" onClick={(e) => e.preventDefault()} className="ml-auto text-sm font-medium underline-offset-4 hover:underline" style={{ color: "var(--brand-accent)" }}>
              View diff
            </a>
          </div>
          <div className="rounded-md border border-ring px-2.5 py-1.5 text-sm text-muted-foreground ring-[3px] ring-ring/40">Focused input</div>
        </div>
      </div>
    </div>
  );
}

function TokenTable({ p }: { p: Palette }) {
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-medium">Tokens</h3>
      <div className="overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Token</TableHead>
              <TableHead>Light</TableHead>
              <TableHead>Dark</TableHead>
              <TableHead className="hidden sm:table-cell">Used for</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tokenRows.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="font-medium">{r.label}</TableCell>
                {(["light", "dark"] as const).map((m) => (
                  <TableCell key={m}>
                    <button type="button" onClick={() => copy(p[m][r.key])} className="group inline-flex items-center gap-2 rounded-md font-mono text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                      <span className="size-5 rounded-md ring-1 ring-foreground/15" style={{ background: p[m][r.key] }} />
                      {p[m][r.key]}
                      <Copy className="size-3 opacity-0 group-hover:opacity-60" />
                    </button>
                  </TableCell>
                ))}
                <TableCell className="hidden text-muted-foreground sm:table-cell">{r.use}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="sm" className="group">
            <ChevronDown className="transition-transform group-data-[state=open]:rotate-180" /> CSS variables
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <pre className="mt-2 max-h-80 overflow-auto rounded-xl border bg-muted/50 p-4 font-mono text-xs leading-relaxed">{css(p)}</pre>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

function css(p: Palette) {
  const block = (sel: string, t: Tokens) =>
    `${sel} {\n${Object.entries(tokenVars(t))
      .map(([k, v]) => `  ${k}: ${v};`)
      .join("\n")}\n}`;
  return `${block(":root", p.light)}\n\n${block(".dark", p.dark)}`;
}
