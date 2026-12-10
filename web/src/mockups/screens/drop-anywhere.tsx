// Drop or paste anywhere: the Queue with the app-wide overlay on top, one state
// at a time (?kind=pr|prs|skill|patch|repo|export|unknown|drag). The overlay
// itself is the real one from the shell (drop/anywhere.tsx).
import { MousePointerClick } from "lucide-react";
import { useEffect } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Kbd } from "@/components/ui/kbd";
import { type DemoKind, demoKinds } from "../drop/classify";
import { DemoSwitcher } from "../drop/overlay";
import { closeDemo, openDemo } from "../drop/store";
import { useNav } from "../lib/nav";
import { QueueScreen } from "./queue";

export default function DropAnywhereScreen() {
  const { params } = useNav();
  const kind: DemoKind = demoKinds.includes(params.kind as DemoKind) ? (params.kind as DemoKind) : "pr";

  useEffect(() => {
    openDemo(kind);
    return () => closeDemo();
  }, [kind]);

  return (
    <>
      <div className="mb-6 space-y-3">
        <DemoSwitcher current={kind} className="justify-start rounded-xl" />
        <Alert>
          <MousePointerClick />
          <AlertTitle>Try it for real</AlertTitle>
          <AlertDescription>
            <span>
              Drag a file or a link from another window onto any page, or copy a PR link and press <Kbd>⌘V</Kbd> outside a text field. The Skills page and open dialogs keep their own drop targets.
            </span>
          </AlertDescription>
        </Alert>
      </div>
      <QueueScreen />
    </>
  );
}
