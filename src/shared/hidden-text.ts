// Characters a model reads and a person doesn't see: zero-width and bidi controls, fillers,
// variation selectors, and tag characters, which can spell a whole sentence. The install review
// flags them, and the review screens spell them out.

// Everything Unicode says to draw as nothing (tag characters and variation selectors included),
// controls other than tabs and line breaks, annotation marks and the blank braille pattern.
const HIDDEN = String.raw`(?:\p{Default_Ignorable_Code_Point}|(?![\t\n\f\r])\p{Cc}|[\uFFF9-\uFFFB\u2800])`;

// Emoji use some of them. Only whole sequences pass: the flags of England, Scotland and Wales
// (the only ones made with tags), keycaps, and pictographs with a style, a skin tone or joiners between them.
const tags = (s: string) => [...s].map((c) => `\\u{${(0xe0000 + c.charCodeAt(0)).toString(16)}}`).join("");
const FLAGS = String.raw`\u{1F3F4}(?:${["gbeng", "gbsct", "gbwls"].map(tags).join("|")})\u{E007F}`;
const PICTURE = String.raw`\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\uFE0E\uFE0F])?`;
const EMOJI = String.raw`${FLAGS}|[0-9#*]\uFE0F\u20E3|${PICTURE}(?:\u200D${PICTURE})*`;

const ANY = new RegExp(HIDDEN, "u");
const TOKENS = new RegExp(`(?:${EMOJI})|(${HIDDEN}+)`, "gu");

export interface TextPart {
  text: string;
  hidden: boolean;
}

/** The text in order, each run of hidden characters on its own. */
export function splitHidden(text: string): TextPart[] {
  if (!ANY.test(text)) return text ? [{ text, hidden: false }] : [];
  const parts: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(TOKENS)) {
    if (m[1] === undefined) continue; // an emoji
    if (m.index > at) parts.push({ text: text.slice(at, m.index), hidden: false });
    parts.push({ text: m[1], hidden: true });
    at = m.index + m[1].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hidden: false });
  return parts;
}

export const hasHidden = (text: string): boolean => splitHidden(text).some((p) => p.hidden);

/** The ASCII character a tag character stands for, or null for any other character. */
function tagged(c: string): string | null {
  const n = c.codePointAt(0)! - 0xe0000;
  return n >= 0x20 && n <= 0x7e ? String.fromCharCode(n) : null;
}

const SPELLED_MAX = 24;

/** A run of hidden characters for a person to read: what its tag characters spell, and the others by code point. */
export function spellHidden(run: string): string {
  const out: string[] = [];
  let words = "";
  let left = 0;
  const flush = () => {
    if (words) out.push(`hidden text "${words}"`);
    words = "";
  };
  for (const c of run) {
    const t = tagged(c);
    if (t !== null) {
      words += t;
      continue;
    }
    flush();
    if (out.length < SPELLED_MAX) out.push(`U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`);
    else left++;
  }
  flush();
  return out.join(" ") + (left ? ` and ${left} more` : "");
}

/** One line of text with its hidden characters spelled out, for places that take only a string: labels, tooltips. */
export const spelledOut = (text: string): string => splitHidden(text).map((p) => (p.hidden ? `[${spellHidden(p.text)}]` : p.text)).join("");

/**
 * The ways a model may read text with hidden characters in it, for checks that look for phrases:
 * tag characters as the letters they stand for, and hidden characters as nothing or as a space.
 */
export function readings(text: string): string[] {
  const parts = splitHidden(text);
  if (!parts.some((p) => p.hidden)) return [text];
  const as = (hidden: (run: string) => string) => parts.map((p) => (p.hidden ? hidden(p.text) : p.text)).join("").replace(/ {2,}/g, " ");
  const letters = (run: string) => [...run].map((c) => tagged(c) ?? "").join("");
  return [as((r) => ` ${letters(r)} `), as(letters), as(() => ""), as(() => " ")];
}
