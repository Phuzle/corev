import { useNav } from "../lib/nav";
import { QueueScreen } from "./queue";
import { bundlePrefill, noHistoryPrefill } from "../data";

/**
 * The queue with the New review dialog already open.
 * ?history=none: a group that has never run on the repo ("No history yet: rough estimate").
 * ?bundle=1: three changes reviewed together as one bundle.
 */
export default function NewReview() {
  const { params } = useNav();
  const prefill = params.bundle === "1" ? bundlePrefill : params.history === "none" ? noHistoryPrefill : undefined;
  return <QueueScreen key={params.bundle ?? params.history ?? "default"} openNewReview prefill={prefill} />;
}
