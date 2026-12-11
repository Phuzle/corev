import type { NewReviewPrefill } from "@/app/new-review";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Placeholder until the reviews area wires the real dialog (mockup: new-review). */
export default function NewReviewDialog({ open, onOpenChange }: { ws: string; open: boolean; onOpenChange: (o: boolean) => void; prefill: NewReviewPrefill }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New review</DialogTitle>
          <DialogDescription>Not wired yet.</DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  );
}
