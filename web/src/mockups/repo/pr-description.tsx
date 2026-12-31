// Repo setting: corev writes the PR description with a skill. Off, after approval, or automatic.
import { BookOpen, Check, CircleCheck, CircleDollarSign, FilePen, GitCommitHorizontal, GitPullRequestArrow, Library, Lock, type LucideIcon, MessageSquare, Power, Tag, UserCheck, Zap } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { BrandIcon } from "@/components/brand-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useNav } from "../lib/nav";
import { Hint, IconTip } from "../lib/states";
import { LockNote } from "./parts";

export type DescribeMode = "off" | "approval" | "auto";

const modes: { value: DescribeMode; label: string; icon: LucideIcon; text: string }[] = [
  { value: "off", label: "Off", icon: Power, text: "corev never touches descriptions." },
  { value: "approval", label: "After approval", icon: UserCheck, text: "corev drafts it. Someone applies it." },
  { value: "auto", label: "Automatic", icon: Zap, text: "corev writes its part by itself." },
];

const triggers: { value: string; label: string; icon: LucideIcon }[] = [
  { value: "open", label: "PR opens", icon: GitPullRequestArrow },
  { value: "push", label: "New commits", icon: GitCommitHorizontal },
  { value: "comment", label: "@corev describe", icon: MessageSquare },
  { value: "label", label: "corev:describe", icon: Tag },
];

const repoSkills = ["pr-walkthrough", "release-notes"];
const librarySkills = ["pr-summary", "change-story"];

export function PrDescriptionCard({ initial = "off", autoLocked, readOnly, noSkills }: { initial?: DescribeMode; /** A policy keeps Automatic off. */ autoLocked?: boolean; readOnly?: boolean; noSkills?: boolean }) {
  const { edition, go } = useNav();
  const [mode, setMode] = useState<DescribeMode>(initial);
  const [skill, setSkill] = useState(noSkills ? "" : "repo/pr-walkthrough");
  const [when, setWhen] = useState(["open", "push"]);
  const [cap, setCap] = useState("0.50");
  const [saved, setSaved] = useState(false);
  const lock = edition === "enterprise" ? { layer: "org Acme Inc.", by: "Maya Chen" } : { layer: "workspace Personal", by: "you" };
  const current = modes.find((m) => m.value === mode)!;
  const change = (fn: () => void) => {
    fn();
    setSaved(true);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FilePen className="size-4 text-muted-foreground" /> PR description
          <Hint about="what corev writes" className="-ml-1.5">
            corev adds its own part to the description and only ever changes that part. The author's text stays as it is.
          </Hint>
          <span className="ml-auto inline-flex min-h-6 items-center gap-1.5 text-xs font-normal text-muted-foreground" role="status">
            {readOnly ? (
              <IconTip label="View only. Changing this needs repos.manage.">
                <Lock className="size-4" />
              </IconTip>
            ) : (
              saved && (
                <>
                  <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" /> Saved
                </>
              )
            )}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          <ToggleGroup type="single" variant="outline" spacing={1} value={mode} disabled={readOnly} onValueChange={(v) => v && change(() => setMode(v as DescribeMode))} className="flex-wrap" aria-label="When corev writes the description">
            {modes.map((m) => (
              <ToggleGroupItem key={m.value} value={m.value} disabled={m.value === "auto" && autoLocked} className="px-3">
                {m.value === "auto" && autoLocked ? <Lock /> : <m.icon />} {m.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <p className="text-sm text-muted-foreground">{current.text}</p>
          {autoLocked && <LockNote lock={lock}>Automatic is off.</LockNote>}
        </div>

        {mode !== "off" &&
          (noSkills ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-4">
              <BookOpen className="size-5 text-muted-foreground" />
              <p className="mr-auto text-sm">No skill to write with yet.</p>
              <Button size="sm" variant="outline" onClick={() => go("skills")}>
                <Library /> Pick from Skills
              </Button>
            </div>
          ) : (
            <>
              <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_9rem]">
                <div className="min-w-0 space-y-2">
                  <div className="flex h-6 items-center">
                    <Label htmlFor="describe-skill">Skill</Label>
                    <Hint about="which version of the skill runs">Read from main, the base branch. A PR that changes the skill doesn't use it on itself.</Hint>
                  </div>
                  <Select value={skill} disabled={readOnly} onValueChange={(v) => change(() => setSkill(v))}>
                    <SelectTrigger id="describe-skill" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectLabel>In this repo</SelectLabel>
                        {repoSkills.map((s) => (
                          <SelectItem key={s} value={`repo/${s}`}>
                            <BookOpen /> {s}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                      <SelectGroup>
                        <SelectLabel>Your library</SelectLabel>
                        {librarySkills.map((s) => (
                          <SelectItem key={s} value={`library/${s}`}>
                            <Library /> {s}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <div className="flex h-6 items-center">
                    <Label htmlFor="describe-cap">Limit per PR</Label>
                    <Hint about="the limit">Counts every rewrite of one PR. At the limit corev stops and leaves the last version.</Hint>
                  </div>
                  <InputGroup className="h-8">
                    <InputGroupAddon>
                      <CircleDollarSign />
                    </InputGroupAddon>
                    <InputGroupInput id="describe-cap" type="number" min={0} step="any" inputMode="decimal" value={cap} disabled={readOnly} onChange={(e) => change(() => setCap(e.target.value))} className="tabular-nums" />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText className="text-xs">USD</InputGroupText>
                    </InputGroupAddon>
                  </InputGroup>
                </div>
              </div>

              <div className="space-y-2">
                <p className="flex h-6 items-center text-sm font-medium" id="describe-when">
                  Write it when
                  <Hint about="the comment and the label">A comment or label with these words asks for it by hand, on any PR.</Hint>
                </p>
                <ToggleGroup type="multiple" variant="outline" size="sm" spacing={1} value={when} disabled={readOnly} onValueChange={(v) => change(() => setWhen(v))} className="flex-wrap" aria-labelledby="describe-when">
                  {triggers.map((t) => (
                    <ToggleGroupItem key={t.value} value={t.value} className={cn("px-2.5", when.includes(t.value) && "border-primary/40")}>
                      {when.includes(t.value) ? <Check className="text-primary" /> : <t.icon className="text-muted-foreground" />} {t.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                {when.length === 0 && <p className="text-xs text-amber-700 dark:text-amber-400">Pick at least one, or nothing starts it.</p>}
              </div>

              {mode === "approval" && (
                <div className="space-y-2">
                  <p className="flex h-6 items-center text-sm font-medium">
                    Apply it from
                    <Hint about="who can apply it">Anyone whose role has review.edit_description.</Hint>
                  </p>
                  <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
                    <li className="inline-flex items-center gap-2">
                      <UserCheck className="size-4" /> corev
                    </li>
                    <li className="inline-flex items-center gap-2">
                      <BrandIcon brand="slack" /> Slack
                    </li>
                    <li className="inline-flex items-center gap-2">
                      <MessageSquare className="size-4" /> <span className="font-mono text-xs">@corev apply</span>
                    </li>
                  </ul>
                </div>
              )}
            </>
          ))}
      </CardContent>
    </Card>
  );
}
