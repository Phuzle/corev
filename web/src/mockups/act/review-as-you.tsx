// Reviewing, replying and resolving as the person looking, with their own git account.
// corev's agents never use any of this: only a click by that person does.
import { Check, ChevronDown, CircleCheck, CircleDot, CircleX, CornerDownRight, ExternalLink, GitCommitHorizontal, LoaderCircle, Lock, type LucideIcon, MessageSquare, Play, RefreshCw, RotateCcw, Send, TriangleAlert, UserRound } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { cn } from "cn";
import { BrandIcon } from "@/components/brand-icon";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel, FieldTitle } from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { PersonAvatar } from "../kit";
import { Hint } from "../lib/states";
import type { Thread } from "../prs/review-data";
import { me, type RuleProgress, type Verdict } from "./data";

export interface ThreadAct {
  /** Resolves or reopens, as the person. */
  onResolve: (id: string) => void;
  onReply: (id: string, text: string) => void;
  /** The thread being changed right now. */
  busy: string | null;
}

export interface Act {
  /** Next to "People": the review button, or how to get one. */
  button: ReactNode;
  /** Next to "corev": starts a run. */
  run: ReactNode;
  /** corev's own approval rules for this pull request. */
  rules: RuleProgress[];
  /** Absent when this person can't act. */
  threads?: ThreadAct;
}

const good = "text-emerald-600 dark:text-emerald-400";
const warn = "text-amber-600 dark:text-amber-400";

/** "1 of 2 from Payments", with who approved. */
export function RuleCount({ r }: { r: RuleProgress }) {
  const met = r.have >= r.need;
  const Icon = met ? CircleCheck : CircleDot;
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
      <Icon className={cn("size-4 shrink-0", met ? good : warn)} />
      <span>
        {r.have} of {r.need} approvals from {r.from}
      </span>
      <span className="flex -space-x-1.5" role="img" aria-label={`Approved by ${r.approved.map((a) => a.login).join(" and ")}`}>
        {r.approved.map((a) => (
          <PersonAvatar key={a.login} initials={a.initials} className="size-5 ring-2 ring-background [&_[data-slot=avatar-fallback]]:text-[8px]" />
        ))}
      </span>
      <Hint about={`the rule ${r.name}`} className="-ml-1">
        corev's rule "{r.name}". {r.ignored}
      </Hint>
    </li>
  );
}

// ---------------------------------------------------------------- the review dialog

const verdicts: { value: Verdict; label: string; text: string; icon: LucideIcon; tone: string; send: string }[] = [
  { value: "approve", label: "Approve", text: "This can be merged.", icon: CircleCheck, tone: good, send: "Approve" },
  { value: "changes", label: "Request changes", text: "Something has to change first.", icon: CircleX, tone: "text-destructive", send: "Request changes" },
  { value: "comment", label: "Comment", text: "Feedback without a decision.", icon: MessageSquare, tone: "text-muted-foreground", send: "Comment" },
];

export function ReviewDialog({
  open,
  onOpenChange,
  pr,
  commit,
  own,
  ownCounts,
  moved,
  failing,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pr: string;
  commit: string;
  /** The person wrote this pull request. */
  own: boolean;
  /** An approval rule lets the author's own approval count, in corev only. */
  ownCounts: boolean;
  /** New commits came after the panel was opened. */
  moved: boolean;
  /** Mockup: GitHub refuses. */
  failing: boolean;
  onSent: (v: Verdict) => void;
}) {
  const id = useId();
  const [verdict, setVerdict] = useState<Verdict>(own ? "comment" : "approve");
  const [text, setText] = useState("");
  const [asked, setAsked] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "failed">("idle");
  const [seen, setSeen] = useState(!moved);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const needsText = verdict !== "approve";
  const missing = needsText && !text.trim();
  const picked = verdicts.find((v) => v.value === verdict)!;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAsked(true);
    if (missing || !seen) return;
    setState("sending");
    timer.current = setTimeout(() => {
      if (failing) return setState("failed");
      setState("idle");
      onSent(verdict);
    }, 900);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => state !== "sending" && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="space-y-5">
          <DialogHeader>
            <DialogTitle>Your review</DialogTitle>
            <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5">
                <BrandIcon brand="github" tone="mono" className="size-3.5" /> Posted as @{me.login}
              </span>
              <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-xs">
                <GitCommitHorizontal className="size-3.5" /> {pr} at {seen && moved ? "c20e5d4" : commit}
              </span>
            </DialogDescription>
          </DialogHeader>

          {!seen && (
            <Alert>
              <TriangleAlert />
              <AlertTitle>2 new commits since you opened this</AlertTitle>
              <AlertDescription>Your review goes on the commit you read. Look at the new ones first.</AlertDescription>
              <AlertAction>
                <Button type="button" size="xs" variant="outline" onClick={() => setSeen(true)}>
                  <RefreshCw /> Show them
                </Button>
              </AlertAction>
            </Alert>
          )}

          <RadioGroup value={verdict} onValueChange={(v) => setVerdict(v as Verdict)} aria-label="Your decision">
            {verdicts.map((v) => {
              const corevOnly = own && ownCounts && v.value === "approve";
              const off = own && v.value !== "comment" && !corevOnly;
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
            <Textarea id={`${id}-text`} rows={4} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={asked && missing} aria-describedby={asked && missing ? `${id}-error` : undefined} />
            {asked && missing && <FieldError id={`${id}-error`}>GitHub needs a comment with this.</FieldError>}
          </Field>

          {state === "failed" && (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertTitle>GitHub didn't accept it</AlertTitle>
              <AlertDescription>@{me.login} can't write to this repository. Nothing was posted, and your text is still here.</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={state === "sending"}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={state === "sending" || !seen}>
              {state === "sending" ? <LoaderCircle className="animate-spin" /> : <picked.icon />} {picked.send}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- connecting an account

/** Shown the first time a person acts. GitHub asks for their consent, then sends them back. */
export function ConnectDialog({ open, onOpenChange, onConnected }: { open: boolean; onOpenChange: (open: boolean) => void; onConnected: () => void }) {
  const [waiting, setWaiting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Connect your GitHub account</DialogTitle>
          <DialogDescription>So your reviews and replies come from you, not from corev.</DialogDescription>
        </DialogHeader>
        <ul className="space-y-3 text-sm">
          {["corev uses it only when you click. Its agents never do.", "It works only in repositories where corev is installed and you have access.", "Nobody else can use it, admins included. Disconnect any time."].map((t) => (
            <li key={t} className="flex items-start gap-2.5">
              <Check className={cn("mt-0.5 size-4 shrink-0", good)} /> {t}
            </li>
          ))}
        </ul>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Not now</Button>
          </DialogClose>
          <Button
            disabled={waiting}
            onClick={() => {
              setWaiting(true);
              timer.current = setTimeout(() => {
                setWaiting(false);
                onConnected();
              }, 1200);
            }}
          >
            {waiting ? <LoaderCircle className="animate-spin" /> : <BrandIcon brand="github" tone="mono" />} Continue on GitHub <ExternalLink data-icon="inline-end" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- threads and runs

export function ThreadActions({ t, act }: { t: Thread; act: ThreadAct }) {
  const id = useId();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState("");
  const busy = act.busy === t.id;
  const close = () => {
    setWriting(false);
    setText("");
  };
  return (
    <div className="space-y-2 pt-1">
      {t.replies?.map((r, i) => (
        <p key={i} className="flex items-start gap-2 text-sm">
          <CornerDownRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 break-words">
            <span className="text-muted-foreground">@{me.login}</span> {r}
          </span>
        </p>
      ))}
      {writing ? (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            act.onReply(t.id, text.trim());
            close();
          }}
        >
          <label htmlFor={id} className="sr-only">
            Reply as @{me.login}
          </label>
          <Textarea id={id} rows={2} autoFocus placeholder={`Reply as @${me.login}`} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex gap-2">
            <Button type="submit" size="xs" disabled={!text.trim()}>
              <Send /> Reply
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={close}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="-ml-2 flex gap-1">
          <Button size="xs" variant="ghost" onClick={() => setWriting(true)}>
            <CornerDownRight /> Reply
          </Button>
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => act.onResolve(t.id)}>
            {busy ? <LoaderCircle className="animate-spin" /> : t.resolved ? <RotateCcw /> : <Check />} {t.resolved ? "Reopen" : "Resolve"}
          </Button>
        </div>
      )}
    </div>
  );
}

/** A run for everyone, or one only this person sees until they post it. */
export function RunMenu({ again, onRun }: { again: boolean; onRun: (mine: boolean) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="xs" variant="outline">
          <Play /> {again ? "Review again" : "Review"} <ChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem className="items-start" onSelect={() => onRun(false)}>
          <UserRound className="mt-0.5" />
          <span>
            For everyone
            <span className="block text-xs text-muted-foreground">Shows here for the whole team</span>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem className="items-start" onSelect={() => onRun(true)}>
          <Lock className="mt-0.5" />
          <span>
            Only for me
            <span className="block text-xs text-muted-foreground">Your agents, skills and notes. You can post it as yourself</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
