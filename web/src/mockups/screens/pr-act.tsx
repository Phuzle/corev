// The review panel when a person can act as themselves: review, reply, resolve, and a run only they see.
import { GitBranch, PenLine, Plug } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { me, progress, type Verdict } from "../act/data";
import { type Act, ConnectDialog, ReviewDialog, RunMenu } from "../act/review-as-you";
import { HostIcon } from "../kit";
import { useNav } from "../lib/nav";
import { Hint, StateBar, useMockParam } from "../lib/states";
import { prRef } from "../prs-data";
import { NextBadge } from "../prs/parts";
import { samplePr } from "../prs/review-data";
import { ReviewPanel } from "../prs/review-panel";

const states = [
  { value: "connected", label: "Connected" },
  { value: "connect", label: "Not connected" },
  { value: "own", label: "Your own PR" },
  { value: "own-counts", label: "Your own PR, allowed" },
  { value: "moved", label: "New commits" },
  { value: "fails", label: "GitHub refuses" },
  { value: "viewer", label: "View only" },
  { value: "noapp", label: "No GitHub App" },
] as const;
type State = (typeof states)[number]["value"];

export default function PrActScreen() {
  const state = useMockParam(states);
  return (
    <div className="space-y-6">
      <StateBar options={states} />
      <Panel key={state} state={state} />
    </div>
  );
}

function Panel({ state }: { state: State }) {
  const { go, edition } = useNav();
  const [{ pr, review }] = useState(() => samplePr("github", "normal"));
  const [linked, setLinked] = useState(state !== "connect");
  const [dialog, setDialog] = useState<"review" | "connect" | null>(null);
  const [sent, setSent] = useState<Verdict | null>(null);
  const [threads, setThreads] = useState(review.threads);
  const [busy, setBusy] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const own = state === "own" || state === "own-counts";
  const ref = prRef(pr);

  const mine = { ...me, state: sent === "approve" ? ("approved" as const) : sent === "changes" ? ("changes" as const) : sent === "comment" ? ("commented" as const) : ("requested" as const) };
  const shown = {
    ...review,
    reviewers: [...(own ? [] : [mine]), { login: "arjun", initials: "AM", state: "approved" as const }, ...review.reviewers.slice(0, 2)],
    runs: [{ ...review.runs[0]!, n: 3, when: "20 min ago", private: true }, ...review.runs],
    threads,
  };
  const act: Act = {
    rules: edition === "enterprise" ? progress(sent === "approve") : [],
    button:
      state === "viewer" ? undefined : state === "noapp" ? (
        <span className="inline-flex items-center gap-1">
          <Button size="xs" variant="outline" onClick={() => go("git-hosts")}>
            <Plug /> Set up the GitHub App
          </Button>
          <Hint about="reviewing from corev">You can review from here once corev uses its own GitHub App. It uses a token now.</Hint>
        </span>
      ) : (
        <Button size="xs" onClick={() => setDialog(linked ? "review" : "connect")}>
          <PenLine /> {sent ? "Review again" : "Your review"}
        </Button>
      ),
    run: state === "viewer" ? <span /> : <RunMenu again onRun={() => go("new-review")} />,
    threads:
      state === "viewer" || state === "noapp"
        ? undefined
        : {
            busy,
            onReply: (id, text) => {
              if (!linked) return setDialog("connect");
              setThreads((all) => all.map((t) => (t.id === id ? { ...t, replies: [...(t.replies ?? []), text] } : t)));
              toast.success("Reply posted on GitHub");
            },
            onResolve: (id) => {
              if (!linked) return setDialog("connect");
              setBusy(id);
              timer.current = setTimeout(() => {
                setBusy(null);
                setThreads((all) => all.map((t) => (t.id === id ? { ...t, resolved: !t.resolved } : t)));
              }, 700);
            },
          },
  };

  return (
    <>
      <Card className="max-w-2xl">
        <CardHeader className="border-b">
          <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <HostIcon host="github" /> <span className="truncate font-mono">{ref}</span>
          </p>
          <h1 className="text-lg leading-snug font-medium">{pr.title}</h1>
          <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
            <NextBadge step={pr.next} /> @{own ? me.login : pr.author}
            <span className="inline-flex min-w-0 items-center gap-1 font-mono">
              <GitBranch className="size-3.5" /> <span className="truncate">{pr.base}</span>
            </span>
          </p>
        </CardHeader>
        <CardContent>
          <ReviewPanel review={shown} act={act} />
        </CardContent>
      </Card>
      {dialog === "review" && (
        <ReviewDialog
          open
          onOpenChange={() => setDialog(null)}
          pr={ref}
          commit="9f3c1ab"
          own={own}
          ownCounts={state === "own-counts"}
          moved={state === "moved"}
          failing={state === "fails"}
          onSent={(v) => {
            setSent(v);
            setDialog(null);
            toast.success(v === "approve" ? (own ? "Approved for corev's rules" : "Approved on GitHub") : v === "changes" ? "Changes requested on GitHub" : "Comment posted on GitHub");
          }}
        />
      )}
      {dialog === "connect" && (
        <ConnectDialog
          open
          onOpenChange={() => setDialog(null)}
          onConnected={() => {
            setLinked(true);
            setDialog("review");
          }}
        />
      )}
    </>
  );
}
