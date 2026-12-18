// Header and footer of every page of the public site (from the site-chrome mockup).
import { BookOpen, BookText, CircleDot, Download, Layers, LayoutGrid, type LucideIcon, Menu, Moon, Rocket, Route, Scale, ScrollText, Shield, ShieldAlert, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import type { ReactNode } from "react";
import { cn } from "cn";
import { BrandIcon } from "@/components/brand-icon";
import { Lockup } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { REPO, SKILLS_REPO } from "./content";
import { Link } from "./router";

/** Sections of the home page, reachable from every page. */
const sections: { id: string; label: string; icon: LucideIcon }[] = [
  { id: "features", label: "Features", icon: LayoutGrid },
  { id: "how", label: "How it works", icon: Route },
  { id: "editions", label: "Editions", icon: Layers },
  { id: "install", label: "Install", icon: Download },
  { id: "security", label: "Security", icon: Shield },
];

const githubMark = <BrandIcon brand="github" tone="mono" />;

export type SitePage = "home" | "docs" | "skills";

function ThemeButton() {
  const { resolvedTheme, setTheme } = useTheme();
  const label = resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")} aria-label={label}>
          {resolvedTheme === "dark" ? <Sun /> : <Moon />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function SiteHeader({ current }: { current: SitePage }) {
  const page = (p: SitePage) => (current === p ? ({ "aria-current": "page" } as const) : {});
  return (
    <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="shrink-0 rounded-md" aria-label="corev home">
          <Lockup size={22} />
        </Link>
        {/* Icons only where there's room for them next to every label. */}
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex [&_svg]:hidden lg:[&_svg]:block">
          {sections.map((n) => (
            <Button key={n.id} variant="ghost" size="sm" asChild>
              <Link href={`/#${n.id}`}>
                <n.icon /> {n.label}
              </Link>
            </Button>
          ))}
          <Button variant="ghost" size="sm" className={cn(current === "skills" && "bg-accent text-accent-foreground")} asChild>
            <Link href="/skills/" {...page("skills")}>
              <BookOpen /> Skills
            </Link>
          </Button>
          <Button variant="ghost" size="sm" className={cn(current === "docs" && "bg-accent text-accent-foreground")} asChild>
            <Link href="/docs/" {...page("docs")}>
              <BookText /> Docs
            </Link>
          </Button>
        </nav>
        <div className="ml-auto flex items-center gap-1">
          {/* Tablet widths: the nav takes the room, so the button keeps only the mark. */}
          <Button variant="outline" size="sm" className="hidden sm:inline-flex" asChild>
            <a href={REPO}>
              {githubMark} <span className="md:max-lg:sr-only">Star on GitHub</span>
            </a>
          </Button>
          <ThemeButton />
          <Sheet>
            <Tooltip>
              <TooltipTrigger asChild>
                <SheetTrigger asChild>
                  <Button variant="ghost" size="icon" className="md:hidden" aria-label="Menu">
                    <Menu />
                  </Button>
                </SheetTrigger>
              </TooltipTrigger>
              <TooltipContent>Menu</TooltipContent>
            </Tooltip>
            <SheetContent side="right" className="w-72">
              <SheetHeader>
                <SheetTitle>
                  <Lockup size={20} />
                </SheetTitle>
              </SheetHeader>
              <nav aria-label="Main" className="flex flex-col gap-1 px-4">
                {sections.map((n) => (
                  <SheetClose key={n.id} asChild>
                    <Button variant="ghost" className="justify-start" asChild>
                      <Link href={`/#${n.id}`}>
                        <n.icon /> {n.label}
                      </Link>
                    </Button>
                  </SheetClose>
                ))}
                <SheetClose asChild>
                  <Button variant="ghost" className={cn("justify-start", current === "skills" && "bg-accent")} asChild>
                    <Link href="/skills/" {...page("skills")}>
                      <BookOpen /> Skills
                    </Link>
                  </Button>
                </SheetClose>
                <SheetClose asChild>
                  <Button variant="ghost" className={cn("justify-start", current === "docs" && "bg-accent")} asChild>
                    <Link href="/docs/" {...page("docs")}>
                      <BookText /> Docs
                    </Link>
                  </Button>
                </SheetClose>
                <Button variant="ghost" className="justify-start" asChild>
                  <a href={`${REPO}/releases`}>
                    <ScrollText /> Changelog
                  </a>
                </Button>
                <Separator className="my-2" />
                <Button variant="outline" className="justify-start" asChild>
                  <a href={REPO}>{githubMark} Star on GitHub</a>
                </Button>
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const cols: [string, { label: string; icon: ReactNode; href: string }[]][] = [
    [
      "Product",
      [
        { label: "Features", icon: <LayoutGrid />, href: "/#features" },
        { label: "Editions", icon: <Layers />, href: "/#editions" },
        { label: "Install", icon: <Download />, href: "/#install" },
        { label: "Changelog", icon: <ScrollText />, href: `${REPO}/releases` },
      ],
    ],
    [
      "Skills",
      [
        { label: "Built-in skills", icon: <BookOpen />, href: "/skills/" },
        { label: "Skills on GitHub", icon: githubMark, href: `${SKILLS_REPO}/tree/main/skills/phuzle` },
      ],
    ],
    [
      "Docs",
      [
        { label: "Getting started", icon: <Rocket />, href: "/docs/" },
        { label: "Configuration", icon: <BookText />, href: "/docs/configuration/" },
        { label: "Threat model", icon: <Shield />, href: "/docs/threat-model/" },
      ],
    ],
    [
      "Project",
      [
        { label: "GitHub", icon: githubMark, href: REPO },
        { label: "Issues", icon: <CircleDot />, href: `${REPO}/issues` },
        { label: "Security policy", icon: <ShieldAlert />, href: `${REPO}/blob/main/SECURITY.md` },
        { label: "License", icon: <Scale />, href: `${REPO}/blob/main/LICENSE` },
      ],
    ],
  ];
  return (
    <footer className="border-t">
      <div className="mx-auto grid max-w-6xl grid-cols-2 gap-8 px-4 py-12 sm:px-6 md:grid-cols-[1.5fr_1fr_1fr_1fr_1fr]">
        <div className="col-span-2 space-y-3 md:col-span-1">
          <Lockup size={22} />
          <p className="max-w-xs text-sm text-muted-foreground">AI code review you run yourself.</p>
        </div>
        {cols.map(([h, items]) => (
          <nav key={h} aria-label={h} className="space-y-3 text-sm">
            <div className="font-medium">{h}</div>
            <ul className="space-y-2 text-muted-foreground">
              {items.map((i) => (
                <li key={i.label}>
                  <Link href={i.href} className="inline-flex items-start gap-2 rounded-sm hover:text-foreground [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0">
                    {i.icon}
                    {i.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>© {__BUILD_YEAR__} Phuzle Labs</span>
          <span>Source-available · corev under FSL-1.1-ALv2 · corev-enterprise under PolyForm Noncommercial</span>
        </div>
      </div>
    </footer>
  );
}
