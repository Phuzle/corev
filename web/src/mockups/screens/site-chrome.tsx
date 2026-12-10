// Header and footer shared by every corev.phuzle.com page mockup.
import { Menu, Star } from "lucide-react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { currentLogo, Lockup } from "../brand/logos";
import { useNav } from "../lib/nav";
import { ThemeButton } from "../shell";

/** Sections of the home page, reachable from every page. */
const sections = [
  { id: "features", label: "Features" },
  { id: "how", label: "How it works" },
  { id: "editions", label: "Editions" },
  { id: "install", label: "Install" },
  { id: "security", label: "Security" },
];

export type SitePage = "home" | "skills";

/**
 * On the home page, section links scroll. Elsewhere they go home first.
 * "Skills" opens the marketplace pages (site-skills).
 */
export function SiteHeader({ current }: { current: SitePage }) {
  const { href, go } = useNav();
  const toSection = (id: string) => {
    if (current === "home") document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
    else {
      go("site");
      setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }), 300);
    }
  };
  const skillsLink = (
    <a href={href("site-skills")} aria-current={current === "skills" ? "page" : undefined}>
      Skills
    </a>
  );
  return (
    <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <a href={href("site")} className="shrink-0" aria-label="corev home">
          <Lockup id={currentLogo} size={22} tone="brand" />
        </a>
        <nav className="hidden items-center gap-1 md:flex">
          {sections.map((n) => (
            <Button key={n.id} variant="ghost" size="sm" onClick={() => toSection(n.id)}>
              {n.label}
            </Button>
          ))}
          <Button variant="ghost" size="sm" className={cn(current === "skills" && "bg-accent text-accent-foreground")} asChild>
            {skillsLink}
          </Button>
          <Button variant="ghost" size="sm">
            Docs
          </Button>
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="outline" size="sm" className="hidden sm:inline-flex" onClick={() => toast("Opens github.com/phuzle/corev")}>
            <Star /> Star on GitHub
          </Button>
          <ThemeButton />
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="md:hidden" aria-label="Menu">
                <Menu />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-72">
              <SheetHeader>
                <SheetTitle>
                  <Lockup id={currentLogo} size={20} tone="brand" />
                </SheetTitle>
              </SheetHeader>
              <div className="flex flex-col gap-1 px-4">
                {sections.map((n) => (
                  <SheetClose key={n.id} asChild>
                    <Button variant="ghost" className="justify-start" onClick={() => toSection(n.id)}>
                      {n.label}
                    </Button>
                  </SheetClose>
                ))}
                <SheetClose asChild>
                  <Button variant="ghost" className={cn("justify-start", current === "skills" && "bg-accent")} asChild>
                    {skillsLink}
                  </Button>
                </SheetClose>
                <Button variant="ghost" className="justify-start">
                  Docs
                </Button>
                <Button variant="ghost" className="justify-start">
                  Changelog
                </Button>
                <Separator className="my-2" />
                <Button variant="outline" className="justify-start">
                  <Star /> Star on GitHub
                </Button>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  const { href } = useNav();
  const cols: [string, { label: string; to?: string }[]][] = [
    ["Product", [{ label: "Features" }, { label: "Editions" }, { label: "Install" }, { label: "Changelog" }]],
    ["Skills", [{ label: "Browse skills", to: "site-skills" }, { label: "Publish a skill", to: "site-publish" }, { label: "Registry on GitHub" }]],
    ["Docs", [{ label: "Getting started" }, { label: "Agents and groups" }, { label: "Threat model" }]],
    ["Project", [{ label: "GitHub" }, { label: "Issues" }, { label: "Security policy" }, { label: "License" }]],
  ];
  return (
    <footer className="border-t">
      <div className="mx-auto grid max-w-6xl grid-cols-2 gap-8 px-4 py-12 sm:px-6 md:grid-cols-[1.5fr_1fr_1fr_1fr_1fr]">
        <div className="col-span-2 space-y-3 md:col-span-1">
          <Lockup id={currentLogo} size={22} tone="brand" />
          <p className="max-w-xs text-sm text-muted-foreground">AI code review you run yourself.</p>
        </div>
        {cols.map(([h, items]) => (
          <div key={h} className="space-y-3 text-sm">
            <div className="font-medium">{h}</div>
            <ul className="space-y-2 text-muted-foreground">
              {items.map((i) => (
                <li key={i.label}>
                  <a href={i.to ? href(i.to) : href("site")} className="hover:text-foreground" onClick={i.to ? undefined : (e) => e.preventDefault()}>
                    {i.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>© 2026 Phuzle Labs</span>
          <span>MIT licensed · corev.phuzle.com</span>
        </div>
      </div>
    </footer>
  );
}
