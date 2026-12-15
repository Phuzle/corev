// The marketplace tab. There's no registry yet (and no install API), so it says so and points at what works today.
// The search and category filter are shown disabled, as a preview of the browse toolbar.
import { Link } from "@tanstack/react-router";
import { BookText, Container, CreditCard, Database, Languages, Layers, type LucideIcon, Plus, Search, Shield, Store, Tags, TestTubeDiagonal, Upload } from "lucide-react";
import { MultiSelectFilter } from "@/components/data/multi-select-filter";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";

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
      <fieldset disabled className="flex flex-wrap items-center gap-2">
        <legend className="sr-only">Browse the marketplace (not available yet)</legend>
        <InputGroup className="h-8 w-full sm:w-64" data-disabled>
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search the marketplace" aria-label="Search the marketplace" disabled />
        </InputGroup>
        <MultiSelectFilter label="Category" icon={Tags} options={categories.map((c) => ({ value: c.id, label: c.id, icon: <c.icon /> }))} value={[]} onChange={() => {}} />
      </fieldset>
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
