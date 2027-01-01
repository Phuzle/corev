// Reviewing, replying and resolving as the person looking, with their own GitHub account.
// corev's agents never use any of this: only a click by that person does.
import type { PanelAct, PanelThread, PrPanelResponse, PrReviewRequest, PrReviewResult, PrVerdict, PrView } from "@shared/prs";
import { Link } from "@tanstack/react-router";
import { Check, CircleCheck, CircleX, CornerDownRight, ExternalLink, GitCommitHorizontal, LoaderCircle, type LucideIcon, MessageSquare, PenLine, Plug, RotateCcw, Send, TriangleAlert } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { BrandIcon } from "@/components/brand-icon";
import { Hint } from "@/components/tips";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel, FieldTitle } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { ConnectDialog } from "@/pages/account/connect";
import { useCan } from "@/lib/can";
import { api, wsPath } from "@/lib/client";
import { prRef } from "./lib";

const good = "text-emerald-600 dark:text-emerald-400";
type Status = { status?: number };

/** What the panel's parts need to let the person act. `need` runs something once they are connected. */
export interface Acting {
  ws: string;
  pr: PrView;
  act: PanelAct;
  /** Reads the panel again after something changed on the host. */
  reload: () => Promise<PrPanelResponse | null>;
  need: (then: () => void) => void;
}

/** The person's place in the panel: their review button, and the dialogs it opens. */
export function useActing(ws: string, pr: PrView, panel: PrPanelResponse | undefined, reload: Acting["reload"]): { acting: Acting | null; button: ReactNode; dialogs: ReactNode } {
  const can = useCan(ws);
  const [dialog, setDialog] = useState<{ open: "review" } | { open: "connect"; then: () => void } | null>(null);
  const act = panel?.act;
  if (!panel || !act || act.state === "no") return { acting: null, button: null, dialogs: null };
  if (act.state === "no_app" || act.state === "old_app") {
    const button = panel.open && can("connectors.manage") && (
      <span className="inline-flex items-center gap-1">
        <Button size="xs" variant="outline" asChild>
          <Link to="/w/$ws/git-hosts" params={{ ws }}>
            <Plug /> Set up the GitHub App
          </Link>
        </Button>
        <Hint about="reviewing from corev">{act.state === "no_app" ? "You can review from here once corev uses its own GitHub App." : "You can review from here once corev's GitHub App is created again. This one is too old for it."}</Hint>
      </span>
    );
    return { acting: null, button, dialogs: null };
  }
  const need = (then: () => void) => (act.state === "ready" ? then() : setDialog({ open: "connect", then }));
  const review = () => setDialog({ open: "review" });
  return {
    acting: { ws, pr, act, reload, need },
    button: panel.open && panel.head_sha && (
      <Button size="xs" onClick={() => need(review)}>
        <PenLine /> Your review
      </Button>
    ),
    dialogs: (
      <>
        {dialog?.open === "review" && act.state === "ready" && <ReviewDialog ws={ws} pr={pr} act={act} head={panel.head_sha} reload={reload} onClose={() => setDialog(null)} />}
        {dialog?.open === "connect" && (
          <ConnectDialog
            ws={ws}
            onClose={() => setDialog(null)}
            onConnected={(login) => {
              toast.success(`Connected @${login}`);
              setDialog(null);
              dialog.then();
            }}
          />
        )}
      </>
    ),
  };
}

// ---------------------------------------------------------------- the review dialog

const verdicts: { value: PrVerdict; label: string; text: string; icon: LucideIcon; tone: string; done: string }[] = [
  { value: "approve", label: "Approve", text: "This can be merged.", icon: CircleCheck, tone: good, done: "Approved on GitHub" },
  { value: "changes", label: "Request changes", text: "Something has to change first.", icon: CircleX, tone: "text-destructive", done: "Changes requested on GitHub" },
  { value: "comment", label: "Comment", text: "Feedback without a decision.", icon: MessageSquare, tone: "text-muted-foreground", done: "Comment posted on GitHub" },
];

/** new commits: the PR moved on to `to` while the person was reading `seen`. */
type Sending = { at: "idle" } | { at: "sending" } | { at: "failed"; why: string } | { at: "moved"; to: string };

function ReviewDialog({ ws, pr, act, head, reload, onClose }: { ws: string; pr: PrView; act: PanelAct; head: string; reload: Acting["reload"]; onClose: () => void }) {
  const id = useId();
  const [verdict, setVerdict] = useState<PrVerdict>(act.own ? "comment" : "approve");
  const [text, setText] = useState("");
  const [asked, setAsked] = useState(false);
  // The commit the person read: the panel may load a newer one behind this dialog.
  const [seen, setSeen] = useState(head);
  const [state, setState] = useState<Sending>({ at: "idle" });
  const needsText = verdict !== "approve";
  const missing = needsText && !text.trim();
  const picked = verdicts.find((v) => v.value === verdict)!;
  const sending = state.at === "sending";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setAsked(true);
    if (missing || sending || state.at === "moved") return;
    setState({ at: "sending" });
    try {
      const body: PrReviewRequest = { ref: pr.ref, verdict, body: text, head_sha: seen };
      const r = await api<PrReviewResult>(wsPath(ws, "/prs/pr/review"), { body });
      toast.success(r.corev_only ? "Approved in corev" : picked.done, r.url ? { action: { label: "Open", onClick: () => window.open(r.url!, "_blank", "noopener") } } : undefined);
      onClose();
      void reload();
    } catch (err) {
      if ((err as Status).status !== 412) return setState({ at: "failed", why: (err as Error).message });
      const now = await reload();
      setState(now?.head_sha && now.head_sha !== seen ? { at: "moved", to: now.head_sha } : { at: "failed", why: (err as Error).message });
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !sending && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <form onSubmit={(e) => void submit(e)} className="space-y-5">
          <DialogHeader>
            <DialogTitle>Your review</DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <BrandIcon brand="github" tone="mono" className="size-3.5" /> Posted as @{act.login}
              </span>
              <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-xs">
                <GitCommitHorizontal className="size-3.5 shrink-0" />
                <span className="min-w-0 break-all">
                  {prRef(pr)} at {seen.slice(0, 7)}
                </span>
              </span>
            </DialogDescription>
          </DialogHeader>

          {state.at === "moved" && (
            <Alert>
              <TriangleAlert />
              <AlertTitle>New commits since you opened this</AlertTitle>
              <AlertDescription>
                <p>Nothing was posted. Your review goes on the commit you read, so look at the new ones first.</p>
                <Button size="xs" variant="outline" className="mt-2 text-foreground" asChild>
                  <a
                    href={`${pr.url}/files/${seen}..${state.to}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => {
                      setSeen(state.to);
                      setState({ at: "idle" });
                    }}
                  >
                    Show them <ExternalLink data-icon="inline-end" />
                  </a>
                </Button>
              </AlertDescription>
            </Alert>
          )}

          <RadioGroup value={verdict} onValueChange={(v) => setVerdict(v as PrVerdict)} aria-label="Your decision" disabled={sending}>
            {verdicts.map((v) => {
              const corevOnly = act.own && act.own_counts && v.value === "approve";
              const off = act.own && v.value !== "comment" && !corevOnly;
              return (
                <FieldLabel key={v.value} htmlFor={`${id}-${v.value}`}>
                  <Field orientation="horizontal" data-disabled={off || undefined}>
                    <v.icon className={cn("mt-0.5 size-4 shrink-0", off ? "text-muted-foreground" : v.tone)} />
                    <FieldContent>
                      <FieldTitle>{v.label}</FieldTitle>
                      <FieldDescription>{off ? "GitHub doesn't allow this on your own pull request." : corevOnly ? "Counts for corev's rules only. GitHub doesn't take your own approval." : v.text}</FieldDescription>
                    </FieldContent>
                    <RadioGroupItem id={`${id}-${v.value}`} value={v.value} disabled={off} />
                  </Field>
                </FieldLabel>
              );
            })}
          </RadioGroup>

          <Field data-invalid={(asked && missing) || undefined}>
            <FieldLabel htmlFor={`${id}-text`}>{needsText ? "Comment" : "Comment (optional)"}</FieldLabel>
            <Textarea id={`${id}-text`} rows={4} value={text} disabled={sending} onChange={(e) => setText(e.target.value)} aria-invalid={asked && missing} aria-describedby={asked && missing ? `${id}-error` : undefined} />
            {asked && missing && <FieldError id={`${id}-error`}>GitHub needs a comment with this.</FieldError>}
          </Field>

          {state.at === "failed" && (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertTitle>That didn't work</AlertTitle>
              <AlertDescription className="break-words">{state.why}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={sending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={sending || state.at === "moved"}>
              {sending ? <LoaderCircle className="animate-spin" /> : <picked.icon />} {picked.label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- threads

export function ThreadActions({ t, acting }: { t: PanelThread; acting: Acting }) {
  const { ws, pr, act, reload, need } = acting;
  const id = useId();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState("");
  // Replies sent from here: the panel lists only what started each thread.
  const [sent, setSent] = useState<string[]>([]);
  const [busy, setBusy] = useState<"reply" | "resolve" | null>(null);
  const resolved = t.state === "resolved";

  const run = async (what: "reply" | "resolve", body: Record<string, unknown>, then: () => void) => {
    setBusy(what);
    try {
      await api(wsPath(ws, `/prs/pr/threads/${what}`), { body: { ref: pr.ref, thread: t.id, ...body } });
      then();
      if (what === "resolve") await reload();
    } catch (e) {
      toast.error(what === "reply" ? "Your reply wasn't posted" : "The thread didn't change", { description: (e as Error).message });
      if ((e as Status).status === 409 || (e as Status).status === 410) void reload();
    } finally {
      setBusy(null);
    }
  };
  const reply = (e: FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    void run("reply", { body }, () => {
      setSent((s) => [...s, body]);
      setText("");
      setWriting(false);
      toast.success("Reply posted on GitHub");
    });
  };

  return (
    <div className="space-y-2 pt-1">
      {sent.map((r, i) => (
        <p key={i} className="flex items-start gap-2 text-sm">
          <CornerDownRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 break-words whitespace-pre-wrap">
            <span className="text-muted-foreground">@{act.login}</span> {r}
          </span>
        </p>
      ))}
      {writing ? (
        <form className="space-y-2" onSubmit={reply}>
          <label htmlFor={id} className="sr-only">
            Reply as @{act.login}
          </label>
          <Textarea id={id} rows={2} autoFocus placeholder={`Reply as @${act.login}`} value={text} disabled={busy === "reply"} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2">
            <Button type="submit" size="xs" disabled={!text.trim() || busy !== null}>
              {busy === "reply" ? <LoaderCircle className="animate-spin" /> : <Send />} Reply
            </Button>
            <Button type="button" size="xs" variant="ghost" disabled={busy === "reply"} onClick={() => setWriting(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="-ml-2 flex gap-1">
          <Button size="xs" variant="ghost" onClick={() => need(() => setWriting(true))}>
            <CornerDownRight /> Reply
          </Button>
          {t.state !== "unknown" && (
            <Button size="xs" variant="ghost" disabled={busy !== null} onClick={() => need(() => void run("resolve", { resolved: !resolved }, () => {}))}>
              {busy === "resolve" ? <LoaderCircle className="animate-spin" /> : resolved ? <RotateCcw /> : <Check />} {resolved ? "Reopen" : "Resolve"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
