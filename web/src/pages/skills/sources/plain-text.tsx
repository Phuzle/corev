// Text a publisher wrote, as text: no Markdown, HTML, images or links.
import { spellHidden, splitHidden } from "@shared/hidden-text";

/** Text with hidden characters spelled out, so what's read here is what an agent gets. */
export function PlainText({ text }: { text: string }) {
  return splitHidden(text).map((part, i) =>
    part.hidden ? (
      <mark key={i} className="rounded-sm bg-destructive/15 px-0.5 text-destructive">
        {spellHidden(part.text)}
      </mark>
    ) : (
      part.text
    ),
  );
}
