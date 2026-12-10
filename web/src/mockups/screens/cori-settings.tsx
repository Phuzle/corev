// `cori-settings`: Settings → Cori on its own page (the same component the Settings tab renders).
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CoriSettings } from "../cori";
import { PageHeader } from "../kit";
import { toggleOpen } from "../cori/store";

export default function Screen() {
  return (
    <>
      <PageHeader
        title="Cori"
        description="The in-app helper: what it's called, which model it uses, and what it can see and do. It only suggests; every action needs your click."
        actions={
          <Button variant="outline" onClick={toggleOpen}>
            <Sparkles /> Try it · ⌘J
          </Button>
        }
      />
      <div className="max-w-3xl">
        <CoriSettings />
      </div>
    </>
  );
}
