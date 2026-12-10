// Logo-mark options, drawn like lucide icons: 24×24, 2px stroke, round caps
// and joins, currentColor (D can take a second colour). The wordmark is Geist.
import { cn } from "cn";
import type { SVGProps } from "react";

export type LogoId = "fork" | "lens" | "bubble" | "converge";

export const logoOptions: { id: LogoId; name: string; idea: string }[] = [
  { id: "fork", name: "D · Comment fork (B + C)", idea: "B's comment-bubble c with C's fork mirrored in place of the dot: one comment, many agents fanning out through its mouth." },
  { id: "lens", name: "A · Lens", idea: "A magnifier over a code chevron pair: corev inspects code. Reads well down to 16 px." },
  { id: "bubble", name: "B · Comment c", idea: "A lowercase c drawn as a comment bubble: corev only ever comments. Doubles as the letter." },
  { id: "converge", name: "C · Converge", idea: "Three agent paths merging into one review: the agent-group flow, as a mark." },
];

type MarkProps = Omit<SVGProps<SVGSVGElement>, "children"> & {
  id: LogoId;
  size?: number;
  title?: string;
  /** Simplified drawing for 16 px (favicons). Only D has one. */
  small?: boolean;
  /** Bubble colour (D) or whole-mark colour. Defaults to currentColor. */
  color?: string;
  /** Fork colour, D only. Defaults to `color`. */
  accent?: string;
  /** "brand" reads --brand-icon / --brand-accent, set by the applied palette. */
  tone?: "brand";
};

export function LogoMark({ id, size = 24, strokeWidth = 2, title, small, color, accent, tone, className, ...rest }: MarkProps) {
  const ink = color ?? (tone === "brand" ? "var(--brand-icon, currentColor)" : "currentColor");
  const fork = accent ?? (tone === "brand" ? "var(--brand-accent, var(--brand-icon, currentColor))" : ink);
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
      {id === "fork" ? (
        <>
          {forkBubble}
          <g style={{ stroke: fork }}>{small ? forkSmall : forkProngs}</g>
        </>
      ) : (
        paths[id]
      )}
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

const paths: Record<Exclude<LogoId, "fork">, React.ReactNode> = {
  lens: (
    <>
      <circle cx="10.5" cy="10.5" r="7.5" />
      <path d="m21 21-5.2-5.2" />
      <path d="m8.5 8-2.5 2.5L8.5 13" />
      <path d="m12.5 8 2.5 2.5-2.5 2.5" />
    </>
  ),
  bubble: (
    <>
      <path d="M19.4 6.8A9 9 0 0 0 4 16.1L2.5 21.5 7.9 20A9 9 0 0 0 19.4 17.2" />
      <path d="M13 12h.01" />
    </>
  ),
  converge: (
    <>
      <path d="M3 5c4.5 0 7 7 13 7" />
      <path d="M3 12h13" />
      <path d="M3 19c4.5 0 7-7 13-7" />
      <circle cx="18.5" cy="12" r="2.5" />
    </>
  ),
};

/** Mark + Geist wordmark. `size` is the mark size; the text scales with it. */
export function Lockup({
  id,
  size = 24,
  className,
  ...colors
}: { id: LogoId; size?: number; className?: string } & Pick<MarkProps, "color" | "accent" | "tone">) {
  return (
    <span className={cn("inline-flex items-center", className)} style={{ gap: size * 0.32 }}>
      <LogoMark id={id} size={size} {...colors} />
      <span className="font-sans font-semibold tracking-tight" style={{ fontSize: size * 0.92, lineHeight: 1, letterSpacing: "-0.03em" }}>
        corev
      </span>
    </span>
  );
}

/** The current pick, used by the app shell and the site. Change once a logo is chosen. */
export const currentLogo: LogoId = "fork";
