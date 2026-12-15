// A filter that takes several values at once, with each option's own icon, avatar and count
// (rules: Data views). The selected values usually live in the address (see filterParams).
import { Check, type LucideIcon, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";

export interface FilterOption {
  value: string;
  label: string;
  /** An icon (host mark, status icon) shown before the label. */
  icon?: ReactNode;
  /** A person: their git host avatar, or initials when there's no picture. */
  avatar?: { src?: string; initials: string };
  /** How many rows have this value, shown on the right. */
  count?: number;
  /** A second, muted line (an email, a full name, a repo's host). */
  hint?: string;
}

export interface MultiSelectFilterProps {
  label: string;
  icon?: LucideIcon;
  options: FilterOption[];
  value: string[];
  onChange: (next: string[]) => void;
  /** Shows a search box; on by default past 7 options. */
  searchable?: boolean;
  className?: string;
}

export function OptionMark({ o, className }: { o: FilterOption; className?: string }) {
  if (o.avatar)
    return (
      <Avatar className={cn("size-5", className)}>
        {o.avatar.src && <AvatarImage src={o.avatar.src} alt="" />}
        <AvatarFallback className="text-[9px]">{o.avatar.initials}</AvatarFallback>
      </Avatar>
    );
  return o.icon ? <span className={cn("inline-flex shrink-0 [&_svg]:size-4", className)}>{o.icon}</span> : null;
}

export function MultiSelectFilter({ label, icon: Icon, options, value, onChange, searchable, className }: MultiSelectFilterProps) {
  const picked = options.filter((o) => value.includes(o.value));
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className={cn("h-8 border-dashed", picked.length && "border-solid", className)}>
          {Icon && <Icon />}
          {label}
          {picked.length > 0 && (
            <>
              <Separator orientation="vertical" className="mx-0.5 h-4" />
              {picked.length > 2 ? (
                <Badge variant="secondary" className="rounded-sm px-1 font-normal">
                  {picked.length} selected
                </Badge>
              ) : (
                picked.map((o) => (
                  <Badge key={o.value} variant="secondary" className="max-w-32 gap-1 rounded-sm px-1 font-normal">
                    <OptionMark o={o} className="size-3.5 [&_svg]:size-3" />
                    <span className="truncate">{o.label}</span>
                  </Badge>
                ))
              )}
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="start">
        <Command>
          {(searchable ?? options.length > 7) && <CommandInput placeholder={label} />}
          <CommandList>
            <CommandEmpty>No match.</CommandEmpty>
            <CommandGroup>
              {options.map((o) => {
                const on = value.includes(o.value);
                return (
                  <CommandItem key={o.value} value={`${o.label} ${o.hint ?? ""}`} onSelect={() => toggle(o.value)}>
                    <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-[4px] border", on ? "border-primary bg-primary text-primary-foreground" : "opacity-60")}>
                      {on && <Check className="size-3 text-current" />}
                    </span>
                    <OptionMark o={o} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{o.label}</span>
                      {o.hint && <span className="block truncate text-xs text-muted-foreground">{o.hint}</span>}
                    </span>
                    {o.count !== undefined && <span className="font-mono text-xs text-muted-foreground tabular-nums">{o.count}</span>}
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {picked.length > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem onSelect={() => onChange([])} className="justify-center text-muted-foreground">
                    <X /> Clear {label.toLowerCase()}
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
