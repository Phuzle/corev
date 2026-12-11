// Hooks shared by the skills pages.
import type { SkillItem } from "@shared/engine";
import { useState } from "react";
import { toast } from "sonner";
import { api, useWsMutation, wsPath } from "@/lib/client";
import { exportSkill, skillPath } from "./lib";

/** Turns a skill on or off for this workspace. `on` is the requested state while the request runs. */
export function useEnable(ws: string, skill: Pick<SkillItem, "name" | "enabled">) {
  const m = useWsMutation(ws, (enabled: boolean) => api(wsPath(ws, `${skillPath(skill.name)}/enabled`), { method: "PUT", body: { enabled } }), {
    invalidate: [["skills"]],
    success: (_, on) => (on ? `${skill.name} is on` : `${skill.name} is off: reviews won't attach it`),
  });
  return { on: m.isPending ? m.variables : skill.enabled, pending: m.isPending, set: (v: boolean) => m.mutate(v) };
}

/** Downloads a skill's SKILL.md; `busy` is the name being fetched. */
export function useExport(ws: string) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (name: string, text?: string) => {
    setBusy(name);
    try {
      await exportSkill(ws, name, text);
    } catch (e) {
      toast.error(`Couldn't export ${name}`, { description: (e as Error).message });
    } finally {
      setBusy(null);
    }
  };
  return { run, busy };
}

