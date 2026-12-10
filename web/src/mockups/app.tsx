import { ChevronLeft, ChevronRight, LayoutGrid, Moon, RotateCw, Settings2, Smartphone, Sun, Tablet, TriangleAlert } from "lucide-react";
import { useTheme } from "next-themes";
import { Component, type ReactNode, Suspense, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { currentLogo, LogoMark } from "./brand/logos";
import { accents, AccentSwatch, type AccentId, setAccent, useAccent } from "./lib/appearance";
import type { Edition } from "./data";
import { IndexPage } from "./index-page";
import { useNav } from "./lib/nav";
import { type ScreenDef, screenById, screens } from "./screens";
import { AppShell } from "./shell";

export function MockApp() {
  const { screen } = useNav();
  if (screen === "index") return <IndexPage />;
  if (screen === "frame") return <FramePage />;
  const def = screenById[screen];
  if (!def) return <NotFound />;
  return (
    <>
      <ScreenView def={def} />
      <MockBar def={def} />
    </>
  );
}

function ScreenView({ def }: { def: ScreenDef }) {
  const { edition } = useNav();
  const gated = def.edition && def.edition !== edition;
  const body = gated ? <EditionGate need={def.edition!} title={def.title} /> : <def.Component key={def.id} />;
  const content = (
    <ScreenBoundary key={def.id}>
      <Suspense fallback={<Loading />}>{body}</Suspense>
    </ScreenBoundary>
  );
  return def.chrome === "app" ? <AppShell screen={def}>{content}</AppShell> : content;
}

/** Keeps a screen that fails to load or render from blanking the whole app. Keyed by screen id, so it resets on navigation. */
class ScreenBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-[60svh] items-center justify-center p-6">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TriangleAlert />
            </EmptyMedia>
            <EmptyTitle>This screen didn't load</EmptyTitle>
            <EmptyDescription className="font-mono text-xs break-all">{this.state.error.message}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => location.reload()}>
              <RotateCw /> Reload
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    );
  }
}

function Loading() {
  return (
    <div className="space-y-4 p-6">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <div className="grid gap-4 sm:grid-cols-3">
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
        <Skeleton className="h-32" />
      </div>
    </div>
  );
}

function EditionGate({ need, title }: { need: Edition; title: string }) {
  const { setEdition } = useNav();
  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <LogoMark id={currentLogo} />
          </EmptyMedia>
          <EmptyTitle>{title} is in the {need === "enterprise" ? "Enterprise" : "Personal"} edition</EmptyTitle>
          <EmptyDescription>{need === "enterprise" ? "corev Personal has no users, so there's nothing to manage here." : "Enterprise uses sign-in instead of a passphrase."}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={() => setEdition(need)}>Switch the mockups to {need === "enterprise" ? "Enterprise" : "Personal"}</Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}

function NotFound() {
  const { href } = useNav();
  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>No such mockup</EmptyTitle>
          <EmptyDescription>That screen id isn't in the list.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild>
            <a href={href("index")}>All mockups</a>
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}

/** Floating mockup controls: index, prev/next, edition, theme, mobile preview. */
function MockBar({ def }: { def: ScreenDef }) {
  const { framed, edition, setEdition, toggleTheme, href, params } = useNav();
  const { resolvedTheme } = useTheme();
  if (framed) return null;
  const i = screens.findIndex((s) => s.id === def.id);
  const prev = screens[(i - 1 + screens.length) % screens.length];
  const next = screens[(i + 1) % screens.length];
  const frameParams: Record<string, string> = { screen: def.id };
  if (params.theme) frameParams.theme = params.theme;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-3 z-50 flex justify-center px-3">
      <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border bg-background/90 p-1 shadow-lg ring-1 ring-foreground/5 backdrop-blur">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="rounded-full" asChild>
              <a href={href("index")} aria-label="All mockups">
                <LayoutGrid />
              </a>
            </Button>
          </TooltipTrigger>
          <TooltipContent>All mockups</TooltipContent>
        </Tooltip>
        <Button variant="ghost" size="icon-sm" className="rounded-full" asChild>
          <a href={href(prev.id)} aria-label={`Previous: ${prev.title}`} title={`Previous: ${prev.title}`}>
            <ChevronLeft />
          </a>
        </Button>
        <span className="hidden max-w-36 truncate px-1 text-xs font-medium sm:inline">{def.title}</span>
        <Button variant="ghost" size="icon-sm" className="rounded-full" asChild>
          <a href={href(next.id)} aria-label={`Next: ${next.title}`} title={`Next: ${next.title}`}>
            <ChevronRight />
          </a>
        </Button>
        <ToggleGroup type="single" size="sm" value={edition} onValueChange={(v) => v && setEdition(v as Edition)} className="mx-1" aria-label="Edition">
          <ToggleGroupItem value="personal" className="rounded-full px-2.5 text-xs">
            Personal
          </ToggleGroupItem>
          <ToggleGroupItem value="enterprise" className="rounded-full px-2.5 text-xs">
            Enterprise
          </ToggleGroupItem>
        </ToggleGroup>
        <Button variant="ghost" size="icon-sm" className="rounded-full" onClick={toggleTheme} aria-label="Toggle theme">
          {resolvedTheme === "dark" ? <Sun /> : <Moon />}
        </Button>
        <AccentMenu />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="hidden rounded-full sm:inline-flex" asChild>
              <a href={href("frame", frameParams)} aria-label="Mobile preview">
                <Smartphone />
              </a>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Preview at phone width</TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}

/** Mock-bar shortcut to the real Appearance setting (Settings → Appearance). */
function AccentMenu() {
  const id = useAccent();
  const { href } = useNav();
  const name = accents.find((a) => a.id === id)!.name;
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label={`Accent: ${name}`}>
              <AccentSwatch id={id} className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Accent: {name}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="center" className="w-48">
        <DropdownMenuLabel>Accent</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={id} onValueChange={(v) => setAccent(v as AccentId)}>
          {accents.map((a) => (
            <DropdownMenuRadioItem key={a.id} value={a.id}>
              <AccentSwatch id={a.id} className="size-3.5" />
              {a.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href={href("settings", { section: "appearance" })}>
            <Settings2 /> Appearance settings
          </a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Shows one screen in an iframe at phone or tablet width. */
function FramePage() {
  const { params, edition, href, toggleTheme } = useNav();
  const { resolvedTheme } = useTheme();
  const [width, setWidth] = useState(params.w ?? "390");
  const id = params.screen ?? "queue";
  const def = screenById[id];
  const theme = params.theme ?? resolvedTheme ?? "light";
  const accent = params.accent ? `&accent=${params.accent}` : "";
  const src = `${location.pathname}#/${id}?frame=1&theme=${theme}&edition=${edition}${accent}`;
  return (
    <div className="flex min-h-svh flex-col bg-muted/40">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background px-4 py-2">
        <Button variant="ghost" size="sm" asChild>
          <a href={href("index", { screen: "", w: "" })}>
            <ChevronLeft /> All mockups
          </a>
        </Button>
        <span className="text-sm font-medium">{def?.title ?? id}</span>
        <div className="ml-auto flex items-center gap-1">
          <ToggleGroup type="single" size="sm" variant="outline" value={width} onValueChange={(v) => v && setWidth(v)}>
            <ToggleGroupItem value="390" aria-label="Phone">
              <Smartphone /> 390
            </ToggleGroupItem>
            <ToggleGroupItem value="768" aria-label="Tablet">
              <Tablet /> 768
            </ToggleGroupItem>
          </ToggleGroup>
          <Button variant="ghost" size="icon-sm" onClick={toggleTheme} aria-label="Toggle theme">
            {theme === "dark" ? <Sun /> : <Moon />}
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={href(id, { screen: "", w: "" })}>Open full size</a>
          </Button>
        </div>
      </div>
      <div className="flex flex-1 justify-center overflow-auto p-6">
        <iframe key={src} title={def?.title ?? id} src={src} className="h-[844px] shrink-0 rounded-[28px] border-8 border-foreground/90 bg-background shadow-xl" style={{ width: Number(width) + 16 }} />
      </div>
    </div>
  );
}
