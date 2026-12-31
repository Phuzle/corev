// Hooks shared by the skills pages.
import type { SkillItem } from "@shared/engine";
import { useState } from "react";
import { toast } from "sonner";
import { api, useWsMutation, wsPath } from "@/lib/client";
import { exportSkill, skillPath } from "./lib";

/** Turns a skill on or off for this workspace. `on` is the requested state while the request runs. A revoked skill asks first (AllowRevokedDialog). */
export function useEnable(ws: string, skill: Pick<SkillItem, "ref" | "enabled" | "enabled_because">) {
  const [asking, setAsking] = useState(false);
  const m = useWsMutation(ws, (p: { enabled: boolean; allow_revoked?: boolean }) => api(wsPath(ws, `${skillPath(skill.ref)}/enabled`), { method: "PUT", body: p }), {
    invalidate: [["skills"]],
    success: (_, p) => (p.enabled ? `${skill.ref} is on` : `${skill.ref} is off: reviews won't attach it`),
    onSuccess: () => setAsking(false),
  });
  return {
    on: m.isPending ? m.variables.enabled : skill.enabled,
    pending: m.isPending,
    set: (v: boolean) => (v && skill.enabled_because === "revoked" ? setAsking(true) : m.mutate({ enabled: v })),
    asking,
    setAsking,
    allowRevoked: () => m.mutate({ enabled: true, allow_revoked: true }),
  };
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

