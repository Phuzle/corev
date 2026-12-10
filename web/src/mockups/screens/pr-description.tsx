import { ReviewScreen } from "./review";

/**
 * The review page on its Summary tab, scrolled to the PR description card.
 * ?blocked=policy or ?blocked=permission shows "Apply to PR" blocked.
 */
export default function PrDescription() {
  return <ReviewScreen initialTab="summary" focusPrDescription />;
}
