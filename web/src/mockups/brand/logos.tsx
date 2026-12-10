// The corev mark (logo D, "comment fork"), drawn like a lucide icon: 24×24,
// 2px stroke, round caps and joins. Always Ember: graphite or warm-white
// bubble with an ember fork, whatever UI accent the user picks. Wordmark: Geist.
import { cn } from "cn";
import type { SVGProps } from "react";

/** corev has one mark: logo D, the comment fork. Kept as a type so call sites read clearly. */
export type LogoId = "fork";

/** Ember, the only brand colouring. Same values as --logo-ink / --logo-fork in index.css. */
export const ember = {
  light: { ink: "#1C1917", fork: "#EA580C" },
  dark: { ink: "#FAFAF9", fork: "#FB923C" },
  /** App icon / favicon: graphite tile, warm white bubble, light ember fork. */
  tile: { bg: "#1C1917", ink: "#FAFAF9", fork: "#FB923C" },
} as const;

type MarkProps = Omit<SVGProps<SVGSVGElement>, "children"> & {
  id?: LogoId;
  size?: number;
  title?: string;
  /** Simplified drawing for 16 px (favicons). Only D has one. */
  small?: boolean;
  /** Bubble colour (D) or whole-mark colour. Defaults to currentColor. */
  color?: string;
  /** Fork colour, D only. Defaults to `color`. */
  accent?: string;
  /** "brand" (default) is Ember from --logo-ink / --logo-fork; "current" draws the whole mark in currentColor. */
  tone?: "brand" | "current";
};

export function LogoMark({ id = "fork", size = 24, strokeWidth = 2, title, small, color, accent, tone, className, ...rest }: MarkProps) {
  const ink = color ?? (tone === "current" ? "currentColor" : "var(--logo-ink, currentColor)");
  const fork = accent ?? (color && tone !== "brand" ? color : tone === "current" ? "currentColor" : "var(--logo-fork, currentColor)");
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      style={{ stroke: ink }}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      className={cn("shrink-0", className)}
      {...rest}
    >
      {title && <title>{title}</title>}
      <g data-logo={id}>
        {forkBubble}
        <g style={{ stroke: fork }}>{small ? forkSmall : forkProngs}</g>
      </g>
    </svg>
  );
}

// D: B's bubble with a wider mouth (±48°) so the prongs have room, and C's
// fork mirrored: the ring sits where B's dot was, prongs fan out to the right.
// Bubble and fork are separate so they can take two colours.
const forkBubble = <path d="M18 5.3A9 9 0 0 0 4 16.1L2.5 21.5 7.9 20A9 9 0 0 0 18 18.7" />;
const forkProngs = (
  <>
    <circle cx="8.5" cy="12" r="2" />
    <path d="M10.5 12H17" />
    <path d="M10.5 12c3 0 4-3.5 6.5-3.5" />
    <path d="M10.5 12c3 0 4 3.5 6.5 3.5" />
  </>
);

// 16 px cut of D: no ring (it fills in at that size), and the three prongs
// start from one point and spread wider so the gaps stay open.
const forkSmall = (
  <>
    <path d="M8.5 12h8" />
    <path d="M8.5 12c3.5 0 4-4 8-4" />
    <path d="M8.5 12c3.5 0 4 4 8 4" />
  </>
);

/** Mark + Geist wordmark. `size` is the mark size; the text scales with it. */
export function Lockup({
  id = "fork",
  size = 24,
  className,
  ...colors
}: { id?: LogoId; size?: number; className?: string } & Pick<MarkProps, "color" | "accent" | "tone">) {
  return (
    <span className={cn("inline-flex items-center", className)} style={{ gap: size * 0.32 }}>
      <LogoMark id={id} size={size} {...colors} />
      <span className="font-sans font-semibold tracking-tight" style={{ fontSize: size * 0.92, lineHeight: 1, letterSpacing: "-0.03em" }}>
        corev
      </span>
    </span>
  );
}

/** The chosen mark (D), used by the app shell and the site. */
export const currentLogo: LogoId = "fork";

/** Favicon / app-icon SVG: Ember tile with the 16 px cut of the mark. */
export const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5.5" fill="${ember.tile.bg}"/><g fill="none" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" transform="translate(3 3) scale(.75)"><path stroke="${ember.tile.ink}" d="M18 5.3A9 9 0 0 0 4 16.1L2.5 21.5 7.9 20A9 9 0 0 0 18 18.7"/><g stroke="${ember.tile.fork}"><path d="M8.5 12h8"/><path d="M8.5 12c3.5 0 4-4 8-4"/><path d="M8.5 12c3.5 0 4 4 8 4"/></g></g></svg>`;
