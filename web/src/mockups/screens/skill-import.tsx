import { BookOpen, Upload } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { skills } from "../data";
import { PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { SkillImportDialog } from "./skill-import-dialog";

/** Skills page with the import dialog open. "skill-convert" opens on the Convert tab's preview. */
export default function SkillImportScreen() {
  const { screen } = useNav();
  const convert = screen === "skill-convert";
  const [open, setOpen] = useState(true);
  const library = skills.filter((s) => s.source === "library").length;
  const builtin = skills.filter((s) => s.source === "built-in").length;

  return (
    <>
      <PageHeader
        title="Skills"
        description="Checklists agents load while reviewing."
        actions={
          <Button variant="outline" onClick={() => setOpen(true)}>
            <Upload /> Import
          </Button>
        }
      />
      <Card size="sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BookOpen className="size-4 text-muted-foreground" /> Your library
          </CardTitle>
          <CardDescription>
            {library} skills in your library and {builtin} built-in. Import more from git, a zip, a pasted SKILL.md or another tool's rules.
          </CardDescription>
          <CardAction>
            <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
              <Upload /> Import
            </Button>
          </CardAction>
        </CardHeader>
      </Card>
      <SkillImportDialog key={screen} open={open} onOpenChange={setOpen} initialTab={convert ? "convert" : "git"} initialStep={convert ? "preview" : "source"} />
    </>
  );
}
