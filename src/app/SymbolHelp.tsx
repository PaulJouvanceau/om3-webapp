import type { ReactNode } from "react";
import { HoverCard } from "../ui/components/HoverCard";

/**
 * A symbol of the state tables said on demand, as a word of OpenSVC is (`Term`): a
 * help cursor over it, what it means in a card once the pointer has stayed a moment,
 * or at once when clicked. `inert` in a row or a button: no button of its own; a
 * click of a mouse on it shows the card all the same, the help cursor over it, the
 * row's or the button's held back; a tap the row's, the card shown by a long press.
 */
export function SymbolHelp({
  meaning,
  inert = false,
  children,
}: {
  meaning: string;
  inert?: boolean;
  children: ReactNode;
}) {
  return (
    <HoverCard inert={inert} card={<span data-symbol-card="">{meaning}</span>}>
      <span className="inline-flex cursor-help">{children}</span>
    </HoverCard>
  );
}
