import { Construction } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

/** Stands in for a page that isn't wired to the API yet; links to its mockup. */
export function Placeholder({ title, mockup }: { title: string; mockup: string }) {
  return (
    <Empty className="min-h-[60vh] border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Construction />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>This page isn't wired to the API yet.</EmptyDescription>
      </EmptyHeader>
      {import.meta.env.DEV && (
        <EmptyContent>
          <Button variant="outline" asChild>
            <a href={`/mockups.html#/${mockup}`}>Open the mockup</a>
          </Button>
        </EmptyContent>
      )}
    </Empty>
  );
}
