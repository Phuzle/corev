// The Check prices view in a dialog, opened from a connector's card.
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CheckPrices } from "./check-prices";
import { rowsForPreset } from "./data";

export function CheckPricesDialog({ name, preset, models, open, onOpenChange, onSaved }: { name: string; preset: string; models: string[]; open: boolean; onOpenChange: (o: boolean) => void; onSaved: (left: number) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="block max-h-[90svh] space-y-5 overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Check prices</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>
        <CheckPrices
          rows={rowsForPreset(preset, models)}
          footer={(left) => (
            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  onSaved(left);
                  onOpenChange(false);
                  toast.success("Prices saved", { description: left ? `${left} still to check` : undefined });
                }}
              >
                <Check /> Save prices
              </Button>
            </DialogFooter>
          )}
        />
      </DialogContent>
    </Dialog>
  );
}
