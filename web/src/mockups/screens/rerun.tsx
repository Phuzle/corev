import { useNav } from "../lib/nav";
import { ReviewScreen } from "./review";
import { rerunPrefills } from "../data";

/**
 * The review page with the run dialog open, prefilled from Run 2 with a few
 * changed options and a note. ?kind=agent|files|finding|cori shows the other
 * ways the dialog gets prefilled.
 */
export default function Rerun() {
  const { params } = useNav();
  const kind = params.kind && params.kind in rerunPrefills ? params.kind : "edits";
  return <ReviewScreen key={kind} rerun={rerunPrefills[kind]} />;
}
