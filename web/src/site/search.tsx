// Docs search: every page and section of docs/*.md, matched on its title, its heading and its text.
// Opens with the button in the docs sidebar, or with / or Ctrl/⌘ K anywhere on a docs page.
import { FileText, Hash, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { docOrder, docs } from "./content";
import { slugify } from "./markdown";
import { navigate } from "./router";

interface Entry {
  id: string;
  page: string;
  heading?: string;
  href: string;
  /** The page and heading, matched first. */
  value: string;
  /** The section's text, matched after them. */
  text: string;
}

/** One entry per page and per ## or ### section, with the section's text to search. */
function entries(): Entry[] {
  const out: Entry[] = [];
  for (const slug of docOrder) {
    const doc = docs[slug];
    const base = slug ? `/docs/${slug}/` : "/docs/";
    const sections = doc.body.split(/^(?=#{2,3}\s)/m);
    out.push({ id: base, page: doc.title, href: base, value: doc.title, text: doc.summary });
    for (const s of sections) {
      const m = s.match(/^#{2,3}\s+(.+)$/m);
      if (!m) continue;
      const heading = m[1].replace(/[`*_]/g, "");
      const text = s.slice(m[0].length).replace(/[`*_|#>[\]()-]/g, " ").replace(/\s+/g, " ").slice(0, 600);
      out.push({ id: `${base}#${slugify(heading)}`, page: doc.title, heading, href: `${base}#${slugify(heading)}`, value: `${heading} ${doc.title}`, text });
    }
  }
  return out;
}

const all = entries();

/** Every word must match: in the heading or page title scores high, in the text lower. */
function score(_id: string, search: string, keywords: string[] = []) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const head = (keywords[0] ?? "").toLowerCase();
  const body = (keywords[1] ?? "").toLowerCase();
  let s = 0;
  for (const w of words) {
    if (head.includes(w)) s += 2;
    else if (body.includes(w)) s += 1;
    else return 0;
  }
  return words.length ? s / (2 * words.length) : 1;
}
const OPEN = "corev-docs-search";

/** A button that opens the search, for places other than the sidebar (phones). */
export function DocsSearchButton({ className }: { className?: string }) {
  return (
    <Button variant="outline" size="sm" className={className} onClick={() => dispatchEvent(new Event(OPEN))}>
      <Search /> Search
    </Button>
  );
}

/** Mount once per page: the sidebar button, the dialog and its shortcuts. */
export function DocsSearch() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    const show = () => setOpen(true);
    addEventListener("keydown", onKey);
    addEventListener(OPEN, show);
    return () => {
      removeEventListener("keydown", onKey);
      removeEventListener(OPEN, show);
    };
  }, []);

  return (
    <>
      <Button variant="outline" className="w-full justify-start text-muted-foreground" onClick={() => setOpen(true)}>
        <Search /> Search docs
        <Kbd className="ml-auto">/</Kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Search the docs" description="Find a page or a section of the docs">
        <Command filter={score}>
        <CommandInput placeholder="Search the docs…" />
        <CommandList>
          <CommandEmpty>Nothing in the docs matches.</CommandEmpty>
          <CommandGroup heading="Docs">
            {all.map((e) => (
              <CommandItem
                key={e.id}
                value={e.id}
                keywords={[e.value, e.text]}
                onSelect={() => {
                  setOpen(false);
                  navigate(e.href);
                }}
              >
                {e.heading ? <Hash /> : <FileText />}
                <span className="truncate">
                  {e.heading ? (
                    <>
                      {e.heading} <span className="text-muted-foreground">· {e.page}</span>
                    </>
                  ) : (
                    e.page
                  )}
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
