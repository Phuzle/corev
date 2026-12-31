// The "PR description" repo setting with every state. It also sits on the repo's Setup page.
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { HostTile, PageHeader } from "../kit";
import { useNav } from "../lib/nav";
import { LoadFailed, StateBar, useMockParam } from "../lib/states";
import { PrDescriptionCard } from "../repo/pr-description";

const states = [
  { value: "normal", label: "After approval" },
  { value: "off", label: "Off" },
  { value: "auto", label: "Automatic" },
  { value: "locked", label: "Policy lock" },
  { value: "loading", label: "Loading" },
  { value: "empty", label: "Empty" },
  { value: "error", label: "Error" },
  { value: "viewonly", label: "No permission" },
] as const;

export default function RepoPrDescriptionScreen() {
  const { go } = useNav();
  const state = useMockParam(states);
  return (
    <div className="mx-auto max-w-2xl">
      <StateBar options={states} className="mb-6" />
      <PageHeader
        title={
          <span className="flex min-w-0 items-center gap-2.5">
            <HostTile host="github" />
            <span className="truncate">acme/web</span>
          </span>
        }
        actions={
          <Button variant="outline" onClick={() => go("pr-description-approval")}>
            See a draft <ArrowRight />
          </Button>
        }
      />
      {state === "loading" ? (
        <Card role="status" aria-label="Loading the setting">
          <CardContent className="space-y-6">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-8 w-72 max-w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-7 w-64 max-w-full" />
          </CardContent>
        </Card>
      ) : state === "error" ? (
        <LoadFailed title="Couldn't load this setting">corev keeps using the last saved one.</LoadFailed>
      ) : (
        <PrDescriptionCard key={state} initial={state === "off" ? "off" : state === "auto" ? "auto" : "approval"} autoLocked={state === "locked"} readOnly={state === "viewonly"} noSkills={state === "empty"} />
      )}
    </div>
  );
}
