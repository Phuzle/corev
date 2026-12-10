// The icons Cori's avatar can use. One lucide icon each; the accent tints them.
import { Bird, Cat, Compass, Feather, Lightbulb, type LucideIcon, Rocket, Sparkles, WandSparkles } from "lucide-react";
import type { CoriAvatarId } from "./store";

export const avatarIcons: Record<CoriAvatarId, { icon: LucideIcon; label: string }> = {
  sparkles: { icon: Sparkles, label: "Sparkles" },
  wand: { icon: WandSparkles, label: "Wand" },
  lightbulb: { icon: Lightbulb, label: "Light bulb" },
  compass: { icon: Compass, label: "Compass" },
  feather: { icon: Feather, label: "Feather" },
  cat: { icon: Cat, label: "Cat" },
  bird: { icon: Bird, label: "Bird" },
  rocket: { icon: Rocket, label: "Rocket" },
};
