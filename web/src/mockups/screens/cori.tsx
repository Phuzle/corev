// `cori`: the Queue with Cori's panel open on a demo conversation.
// `cori-off`: the Queue with the panel showing why Cori can't answer.
//   ?state=off (default) · no-model · unreachable · org-off and blocked (Enterprise).
// Both force the state for this screen only; what's saved in Settings is untouched.
import { useEffect } from "react";
import { type CoriOverride, DEFAULT_MODEL, ORG_DEFAULT_CONNECTORS, seedDemo, setOpen, setOverride } from "../cori/store";
import type { Edition } from "../data";
import { useNav } from "../lib/nav";
import Queue from "./queue";

const on = { allowed: true, connectors: ORG_DEFAULT_CONNECTORS };

function overrideFor(screen: string, state: string | undefined, edition: Edition): CoriOverride {
  if (screen === "cori") return { config: { enabled: true, model: DEFAULT_MODEL }, org: on };
  const enterprise = edition === "enterprise";
  switch (state) {
    case "no-model":
      return { config: { enabled: true, model: null }, org: on };
    case "unreachable":
      return { config: { enabled: true, model: "openai/gpt-5.1" }, org: { allowed: true, connectors: [...ORG_DEFAULT_CONNECTORS, "openai"] } };
    case "org-off":
      if (enterprise) return { config: { enabled: true, model: DEFAULT_MODEL }, org: { allowed: false } };
      break;
    case "blocked":
      if (enterprise) return { config: { enabled: true, model: "openrouter/google/gemini-3-pro" }, org: on };
      break;
  }
  return { config: { enabled: false }, org: on };
}

export default function Screen() {
  const { screen, params, edition } = useNav();
  const state = params.state;

  useEffect(() => {
    setOpen(true);
    return () => setOpen(false);
  }, []);

  useEffect(() => {
    if (screen === "cori") seedDemo();
  }, [screen]);

  useEffect(() => {
    setOverride(overrideFor(screen, state, edition));
    return () => setOverride(null);
  }, [screen, state, edition]);

  return <Queue />;
}
