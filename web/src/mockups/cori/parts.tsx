// Small pieces shared by Cori's panel, trigger and settings.
import { cn } from "cn";
import { Cpu, Server } from "lucide-react";
import { BrandIcon, guessBrand } from "@/components/brand-icon";
import { avatarIcons } from "./avatars";
import type { CoriAvatarId, ModelRef } from "./store";

/** Cori's avatar: the chosen lucide icon on an accent-tinted circle. */
export function CoriAvatar({ avatar, size = "default", muted, className }: { avatar: CoriAvatarId; size?: "sm" | "default" | "lg"; muted?: boolean; className?: string }) {
  const Icon = avatarIcons[avatar].icon;
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full",
        muted ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary dark:bg-primary/20",
        size === "sm" && "size-6 [&_svg]:size-3.5",
        size === "default" && "size-8 [&_svg]:size-4",
        size === "lg" && "size-10 [&_svg]:size-5",
        className,
      )}
    >
      <Icon />
    </span>
  );
}

/** "claude-haiku-5-5 via Anthropic", each with its maker's mark. */
export function ModelLine({ model: m, tone = "color", className }: { model: ModelRef; tone?: "color" | "mono"; className?: string }) {
  return (
    <span className={cn("flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5", className)}>
      <span className="flex min-w-0 items-center gap-1.5">
        <BrandIcon brand={guessBrand(m.model.id)} tone={tone} fallback={Cpu} className="size-3.5" />
        <span className="truncate font-mono">{m.model.id}</span>
      </span>
      <span className="flex min-w-0 items-center gap-1.5">
        <span>via</span>
        <BrandIcon brand={guessBrand(m.connector.preset)} tone={tone} fallback={Server} className="size-3.5" />
        <span className="truncate">{m.connector.name}</span>
      </span>
    </span>
  );
}
