// /docs/ and /docs/<page>/: the repo's docs/*.md with a sidebar and "On this page".
import { ArrowLeft, ArrowRight, BookText, FileQuestion, Menu, Pencil } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Sheet, SheetClose, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "cn";
import { SiteFooter, SiteHeader } from "./chrome";
import { docGroups, docOrder, docs, REPO } from "./content";
import { headings, Markdown } from "./markdown";
import { Link, useHashScroll } from "./router";
import { DocsSearch, DocsSearchButton } from "./search";

const docHref = (slug: string) => (slug ? `/docs/${slug}/` : "/docs/");
const fileOf = (slug: string) => `docs/${slug || "README"}.md`;

function DocNav({ current, inSheet }: { current: string; inSheet?: boolean }) {
  return (
    <nav aria-label="Docs" className="space-y-6 text-sm">
      {docGroups.map((g) => (
        <div key={g.label} className="space-y-1">
          <div className="px-2 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">{g.label}</div>
          <ul className="space-y-0.5">
            {g.slugs.map((s) => {
              const link = (
                <Link
                  href={docHref(s)}
                  aria-current={s === current ? "page" : undefined}
                  className={cn(
                    "block rounded-md px-2 py-1.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                    s === current && "bg-accent font-medium text-accent-foreground",
                  )}
                >
                  {docs[s].title}
                </Link>
              );
              return <li key={s || "overview"}>{inSheet ? <SheetClose asChild>{link}</SheetClose> : link}</li>;
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function OnThisPage({ body }: { body: string }) {
  const hs = headings(body);
  if (hs.length < 2) return null;
  return (
    <nav aria-label="On this page" className="space-y-2 text-sm">
      <div className="font-medium">On this page</div>
      <ul className="space-y-1.5">
        {hs.map((h) => (
          <li key={h.id} className={h.depth === 3 ? "pl-3" : undefined}>
            <a href={`#${h.id}`} className="text-muted-foreground hover:text-foreground">
              {h.text}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function NotFound() {
  return (
    <Empty className="my-16">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileQuestion />
        </EmptyMedia>
        <EmptyTitle>No such page</EmptyTitle>
        <EmptyDescription>This page isn't in the docs. It may have moved.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild>
          <Link href="/docs/">
            <BookText /> All docs
          </Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

export function DocsPage({ slug }: { slug: string }) {
  const doc = docs[slug];
  const i = docOrder.indexOf(slug);
  const prev = i > 0 ? docOrder[i - 1] : undefined;
  const next = i >= 0 && i < docOrder.length - 1 ? docOrder[i + 1] : undefined;
  useHashScroll(slug);
  useEffect(() => {
    document.title = doc ? `${doc.title} · corev docs` : "Not found · corev docs";
  }, [doc]);

  return (
    <div className="min-h-svh bg-background">
      <SiteHeader current="docs" />
      <div className="mx-auto grid max-w-6xl gap-10 px-4 sm:px-6 lg:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[13rem_minmax(0,1fr)_12rem]">
        <aside className="sticky top-14 hidden max-h-[calc(100svh-3.5rem)] space-y-6 self-start overflow-y-auto py-10 lg:block">
          <DocsSearch />
          <DocNav current={slug} />
        </aside>

        <main className="min-w-0 py-8 lg:py-10">
          <div className="mb-6 flex gap-2 lg:hidden">
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline" size="sm">
                <Menu /> Docs menu
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 overflow-y-auto">
              <SheetHeader>
                <SheetTitle>Docs</SheetTitle>
              </SheetHeader>
              <div className="px-2 pb-6">
                <DocNav current={slug} inSheet />
              </div>
            </SheetContent>
          </Sheet>
            <DocsSearchButton />
          </div>

          {doc ? (
            <article>
              <h1 className="font-heading text-4xl font-semibold tracking-tight">{doc.title}</h1>
              <Markdown text={doc.body} base="docs" className="mt-2 text-[0.9375rem]" />

              {slug === "" && (
                <div className="mt-10 grid gap-3 sm:grid-cols-2">
                  {docOrder
                    .filter((s) => s)
                    .map((s) => (
                      <Link key={s} href={docHref(s)} className="rounded-xl">
                        <Card size="sm" className="h-full transition-colors hover:bg-accent/50">
                          <CardHeader>
                            <CardTitle>{docs[s].title}</CardTitle>
                            <CardDescription className="line-clamp-2">{docs[s].summary}</CardDescription>
                          </CardHeader>
                        </Card>
                      </Link>
                    ))}
                </div>
              )}

              <div className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t pt-6">
                <Button variant="ghost" size="sm" asChild>
                  <a href={`${REPO}/edit/main/${fileOf(slug)}`}>
                    <Pencil /> Edit this page on GitHub
                  </a>
                </Button>
                <div className="flex gap-2">
                  {prev !== undefined && (
                    <Button variant="outline" size="sm" asChild>
                      <Link href={docHref(prev)}>
                        <ArrowLeft /> {docs[prev].title}
                      </Link>
                    </Button>
                  )}
                  {next !== undefined && (
                    <Button variant="outline" size="sm" asChild>
                      <Link href={docHref(next)}>
                        {docs[next].title} <ArrowRight />
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            </article>
          ) : (
            <NotFound />
          )}
        </main>

        {doc && (
          <aside className="sticky top-14 hidden self-start max-h-[calc(100svh-3.5rem)] overflow-y-auto py-10 xl:block">
            <OnThisPage body={doc.body} />
          </aside>
        )}
      </div>
      <SiteFooter />
    </div>
  );
}
