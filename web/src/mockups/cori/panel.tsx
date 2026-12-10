// Cori's header button and side panel. ⌘J / Ctrl+J toggles the panel on every
// app page. The panel is non-modal: the page stays usable beside it.
import { cn } from "cn";
import { ArrowUp, Ban, BookOpen, Cpu, GitPullRequest, History, Lock, MousePointerClick, Plug, PlugZap, PowerOff, Settings, Sparkles, SquarePen, Unplug, X } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupTextarea } from "@/components/ui/input-group";
import { Kbd } from "@/components/ui/kbd";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { modelConnectors, orgs } from "../data";
import { useNav } from "../lib/nav";
import type { RunPrefill } from "../lib/run-prefill";
import { NewReviewDialog } from "../screens/new-review-dialog";
import { MessageView } from "./messages";
import { CoriAvatar, ModelLine } from "./parts";
import { type CoriStatus, newChat, orgLock, type RunCard, send, setOpen, toggleOpen, useCori } from "./store";

const statusWord: Record<CoriStatus["kind"], string> = {
  ready: "",
  off: "off",
  "org-off": "off",
  "no-model": "no model",
  blocked: "model blocked",
  unreachable: "no connection",
};

export function CoriTrigger() {
  const { edition } = useNav();
  const { config, status, open } = useCori(edition);
  const ready = status.kind === "ready";
  const label = ready ? `Ask ${config.name}` : `${config.name}: ${statusWord[status.kind]}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} aria-expanded={open} onClick={toggleOpen} className={cn("sm:w-auto sm:px-2.5", open && "bg-muted")}>
          <Sparkles className={ready ? "text-primary" : "text-muted-foreground"} />
          <span className="hidden max-w-32 truncate sm:inline">{config.name}</span>
          {!ready && <span className="hidden text-muted-foreground sm:inline">· {statusWord[status.kind]}</span>}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label} <Kbd>⌘J</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}

const suggestions = [
  { text: "What changed since yesterday?", icon: History },
  { text: "Review acme/web#2231", icon: GitPullRequest },
  { text: "Why was #476 blocked?", icon: Ban },
  { text: "Which skills ran on #482?", icon: BookOpen },
];

export function CoriPanel() {
  const { edition, framed } = useNav();
  const { config, org, status, open, messages } = useCori(edition);
  const [run, setRun] = useState<{ open: boolean; key: number; prefill?: RunPrefill }>({ open: false, key: 0 });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const ready = status.kind === "ready";

  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "j") {
        e.preventDefault();
        toggleOpen();
      }
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);

  const openRun = (r: RunCard) => setRun((s) => ({ open: true, key: s.key + 1, prefill: r.prefill }));

  return (
    <>
      <Sheet open={open} onOpenChange={setOpen} modal={false}>
        <SheetContent
          side="right"
          showCloseButton={false}
          onInteractOutside={(e) => e.preventDefault()}
          ref={contentRef}
          onOpenAutoFocus={(e) => {
            // Focus the composer with a mouse; on touch, don't pop the keyboard up.
            e.preventDefault();
            const fine = matchMedia("(pointer: fine)").matches;
            (fine && inputRef.current ? inputRef.current : contentRef.current)?.focus();
          }}
          // z-40 and pb-20 (outside the phone preview frame): the mockups' floating bar stays usable over the panel.
          className={cn("z-40 gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md", !framed && "pb-20")}
        >
          <SheetHeader className="flex-row items-center gap-3 border-b p-3 pr-2">
            <CoriAvatar avatar={config.avatar} muted={!ready} />
            <div className="min-w-0 flex-1">
              <SheetTitle className="truncate">{config.name}</SheetTitle>
              <SheetDescription asChild className="text-xs">
                <div>{"model" in status ? <ModelLine model={status} /> : <span>{status.kind === "org-off" ? `Off for ${orgs[0].name}` : status.kind === "off" ? "Off" : "No model"}</span>}</div>
              </SheetDescription>
            </div>
            <HeaderButton label="New chat" disabled={!ready} onClick={newChat}>
              <SquarePen />
            </HeaderButton>
            <SettingsLink name={config.name} />
            <HeaderButton label="Close" kbd="⌘J" onClick={() => setOpen(false)}>
              <X />
            </HeaderButton>
          </SheetHeader>

          {ready ? (
            <>
              <Thread messages={messages} name={config.name} avatar={config.avatar} open={open} onOpenRun={openRun} />
              <Composer name={config.name} inputRef={inputRef} busy={messages.at(-1)?.kind === "thinking"} />
            </>
          ) : (
            <Unavailable status={status} name={config.name} orgConnectors={org.connectors} />
          )}
        </SheetContent>
      </Sheet>
      <NewReviewDialog key={run.key} open={run.open} onOpenChange={(v) => setRun((s) => ({ ...s, open: v }))} prefill={run.prefill} />
    </>
  );
}

function HeaderButton({ label, kbd, disabled, onClick, children }: { label: string; kbd?: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label} disabled={disabled} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label}
        {kbd && <Kbd>{kbd}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

function SettingsLink({ name }: { name: string }) {
  const { href } = useNav();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" asChild>
          <a href={href("settings", { section: "cori" })} aria-label={`${name} settings`} onClick={() => setOpen(false)}>
            <Settings />
          </a>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{name} settings</TooltipContent>
    </Tooltip>
  );
}

// ── conversation ───────────────────────────────────────────────────────────

function Thread({ messages, name, avatar, open, onOpenRun }: { messages: ReturnType<typeof useCori>["messages"]; name: string; avatar: ReturnType<typeof useCori>["config"]["avatar"]; open: boolean; onOpenRun: (r: RunCard) => void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const last = messages.at(-1);
  // Follow the conversation: scroll down when a message arrives or a reply replaces "thinking".
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: last?.kind === "thinking" || last?.from === "user" ? "smooth" : "auto" });
  }, [last?.id, last?.kind, last?.from, open]);

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <ol role="log" aria-live="polite" aria-label={`Conversation with ${name}`} className="flex flex-col gap-5 p-4">
        {messages.map((m) => (
          <MessageView key={m.id} m={m} ctx={{ name, avatar, onOpenRun, onLeave: () => setOpen(false) }} />
        ))}
      </ol>
    </div>
  );
}

function Composer({ name, inputRef, busy }: { name: string; inputRef: RefObject<HTMLTextAreaElement | null>; busy: boolean }) {
  const [draft, setDraft] = useState("");
  const submit = (text: string) => {
    if (!text.trim() || busy) return;
    send(text);
    setDraft("");
    inputRef.current?.focus();
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit(draft);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit(draft);
    }
  };

  return (
    <div className="space-y-2 border-t p-3">
      <div className="flex flex-wrap gap-1.5" aria-label="Suggestions">
        {suggestions.map((s) => (
          <Button key={s.text} variant="outline" size="xs" className="rounded-full font-normal" disabled={busy} onClick={() => submit(s.text)}>
            <s.icon /> {s.text}
          </Button>
        ))}
      </div>
      <form onSubmit={onSubmit}>
        <InputGroup>
          <InputGroupTextarea
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={`Ask ${name} about reviews, the queue or skills…`}
            aria-label={`Message ${name}`}
            rows={1}
            className="max-h-32 min-h-10"
          />
          <InputGroupAddon align="block-end">
            <InputGroupText className="hidden text-xs sm:flex">
              <Kbd>Enter</Kbd> to send · <Kbd>Shift</Kbd> <Kbd>Enter</Kbd> new line
            </InputGroupText>
            <Tooltip>
              <TooltipTrigger asChild>
                <InputGroupButton type="submit" variant="default" size="icon-xs" className="ml-auto rounded-full" aria-label="Send" disabled={!draft.trim() || busy}>
                  <ArrowUp />
                </InputGroupButton>
              </TooltipTrigger>
              <TooltipContent>Send</TooltipContent>
            </Tooltip>
          </InputGroupAddon>
        </InputGroup>
      </form>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <MousePointerClick className="mt-px size-3.5 shrink-0" />
        <span>{name} only suggests. Every action needs your click, and it can't post to PRs or change settings.</span>
      </p>
    </div>
  );
}

// ── not available ──────────────────────────────────────────────────────────

function Unavailable({ status, name, orgConnectors }: { status: CoriStatus; name: string; orgConnectors: string[] }) {
  const { href } = useNav();
  const close = () => setOpen(false);
  const allowed = modelConnectors.filter((c) => orgConnectors.includes(c.id)).map((c) => c.name);
  const settings = (label: string, icon = <Settings />) => (
    <Button asChild>
      <a href={href("settings", { section: "cori" })} onClick={close}>
        {icon} {label}
      </a>
    </Button>
  );
  const connectors = (
    <Button variant="outline" asChild>
      <a href={href("connectors")} onClick={close}>
        <Plug /> Open Connectors
      </a>
    </Button>
  );

  const view = (() => {
    switch (status.kind) {
      case "org-off":
        return {
          icon: Lock,
          title: `${name} is off for ${orgs[0].name}`,
          description: `${orgLock.by} turned it off for everyone in the org. An org owner or admin can turn it back on in Settings.`,
          actions: settings("Open Cori settings"),
        };
      case "off":
        return {
          icon: PowerOff,
          title: `${name} is off`,
          description: "Turn it on in Settings to ask about your reviews, open prefilled runs and draft skills. Nothing else changes while it's off.",
          actions: settings(`Set up ${name}`),
        };
      case "no-model":
        return {
          icon: Unplug,
          title: `${name} has no model`,
          description: "It answers with one of your model connectors. Pick a model in Settings, or add a connector first if you have none.",
          actions: (
            <>
              {settings("Choose a model", <Cpu />)}
              {connectors}
            </>
          ),
        };
      case "blocked":
        return {
          icon: Lock,
          title: `${status.model.id} isn't allowed`,
          description: `${orgs[0].name} limits ${name} to ${allowed.length ? allowed.join(", ") : "no connectors"}. Set by ${orgLock.by}. Pick another model in Settings.`,
          actions: settings("Choose another model", <Cpu />),
        };
      case "unreachable":
        return {
          icon: PlugZap,
          title: `${name} can't reach its model`,
          description: `${status.connector.name}: ${status.connector.error ?? "no response"}. Fix the connector or pick another model.`,
          actions: (
            <>
              {connectors}
              {settings("Choose another model", <Cpu />)}
            </>
          ),
        };
      default:
        return null;
    }
  })();
  if (!view) return null;

  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <view.icon />
        </EmptyMedia>
        <EmptyTitle>{view.title}</EmptyTitle>
        <EmptyDescription>{view.description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">{view.actions}</div>
      </EmptyContent>
    </Empty>
  );
}
