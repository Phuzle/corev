// What a source says about a skill, as small marks shared by Browse and the skill's page. All of it is the
// publisher's word: shown as text, hidden characters spelled out, and never called verified.
import { spelledOut } from "@shared/hidden-text";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { BookText, Check, CircleArrowUp, Container, CreditCard, Database, Languages, Layers, type LucideIcon, Shield, ShieldAlert, ShieldQuestionMark, Tag, TestTubeDiagonal, UserCheck } from "lucide-react";
import { createElement } from "react";
import { PersonAvatar } from "@/components/kit";
import { languageName } from "../lib";
import { LangIcon } from "../parts";
import { initials } from "../sources/marks";
import { IconTip } from "@/components/tips";

/** One icon per corev-skills category; anything else a source writes gets a plain tag. */
const categoryIcons = new Map<string, LucideIcon>([
  ["Frameworks", Layers],
  ["Languages", Languages],
  ["Security", Shield],
  ["Infra", Container],
  ["Data", Database],
  ["Payments", CreditCard],
  ["Testing", TestTubeDiagonal],
  ["Docs", BookText],
]);

export function CategoryIcon({ category, className }: { category: string; className?: string }) {
  return createElement(categoryIcons.get(category) ?? Tag, { className });
}

/** Who published a skill, as its source says. corev can't check that, so it always says so. */
export function Publisher({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <PersonAvatar initials={initials(name)} className="size-5 [&>*]:text-[9px]" />
      <span className="min-w-0 truncate">{spelledOut(name)}</span>
      <IconTip label="Unverified. The source names this publisher; corev can't check it." className="relative z-10 -ml-1 text-amber-600 dark:text-amber-400">
        <ShieldQuestionMark className="size-3.5" />
      </IconTip>
    </span>
  );
}

export function LanguageMarks({ languages, max = 24 }: { languages: string[]; max?: number }) {
  return (
    <span className="inline-flex flex-wrap items-center">
      {languages.slice(0, max).map((l) => (
        <IconTip key={l} label={languageName(l)} className="relative z-10 text-muted-foreground">
          <LangIcon id={l} className="size-4" />
        </IconTip>
      ))}
      {languages.length > max && (
        <IconTip label={languages.slice(max).map(languageName).join(", ")} className="relative z-10 text-xs text-muted-foreground">
          +{languages.length - max}
        </IconTip>
      )}
    </span>
  );
}

const good = "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";

/** An installed skill's state in this workspace. */
export function InstallBadge({ state, version }: { state: "installed" | "update" | "approval" | "revoked"; version?: number }) {
  if (state === "revoked")
    return (
      <Badge variant="destructive">
        <ShieldAlert /> Revoked
      </Badge>
    );
  if (state === "approval")
    return (
      <Badge variant="outline" className="text-amber-700 dark:text-amber-400">
        <UserCheck /> Needs approval
      </Badge>
    );
  if (state === "update")
    return (
      <Badge className="bg-sky-500/15 text-sky-700 dark:text-sky-400">
        <CircleArrowUp /> Update available
      </Badge>
    );
  return (
    <Badge className={good}>
      <Check /> Installed{version !== undefined ? ` v${version}` : ""}
    </Badge>
  );
}
