import { ChevronDown, Lock, Play, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** Starts a corev review of a PR. In an organization it can be for everyone or for the person alone. */
export function RunMenu({ again, choose, disabled, onRun }: { again: boolean; choose: boolean; disabled: boolean; onRun: (mine: boolean) => void }) {
  const label = again ? "Review again" : "Review";
  if (!choose || disabled)
    return (
      <Button size="xs" variant="outline" disabled={disabled} onClick={() => onRun(false)}>
        <Play /> {label}
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="xs" variant="outline">
          <Play /> {label} <ChevronDown data-icon="inline-end" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem className="items-start" onSelect={() => onRun(false)}>
          <UsersRound className="mt-0.5" />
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
