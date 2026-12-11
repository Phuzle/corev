// The marketplace tab. There's no registry yet, so it says so and points at what works today.
import { Link } from "@tanstack/react-router";
import { BookText, Container, CreditCard, Database, Languages, Layers, type LucideIcon, Plus, Search, Shield, Store, TestTubeDiagonal, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const categories: { id: string; icon: LucideIcon }[] = [
  { id: "Frameworks", icon: Layers },
  { id: "Languages", icon: Languages },
  { id: "Security", icon: Shield },
  { id: "Infra", icon: Container },
  { id: "Data", icon: Database },
  { id: "Payments", icon: CreditCard },
  { id: "Testing", icon: TestTubeDiagonal },
  { id: "Docs", icon: BookText },
];

export function Marketplace({ ws, onImport }: { ws: string; onImport: () => void }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2">
        <InputGroup className="sm:max-w-sm" data-disabled>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search the marketplace" aria-label="Search the marketplace" disabled />
        </InputGroup>
        <div className="no-scrollbar -mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <ToggleGroup type="single" variant="outline" size="sm" aria-label="Category" disabled className="w-max">
            {categories.map((c) => (
              <ToggleGroupItem key={c.id} value={c.id} className="px-2.5">
                <c.icon /> {c.id}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      </div>
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Store />
          </EmptyMedia>
          <EmptyTitle>The skills marketplace is coming soon</EmptyTitle>
          <EmptyDescription>
            There's nothing to browse or install yet. Today you can write your own skills, or import a SKILL.md, a Cursor rule, AGENTS.md or CLAUDE.md you already use. To share a skill, export it as a file.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row flex-wrap justify-center">
          <Button asChild>
            <Link to="/w/$ws/skills/new" params={{ ws }}>
              <Plus /> New skill
            </Link>
          </Button>
          <Button variant="outline" onClick={onImport}>
            <Upload /> Import
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}
