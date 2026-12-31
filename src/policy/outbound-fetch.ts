import { inWorker, policyLayers } from "../worker/context";
import { guardedFetch, OUTBOUND_DEFAULTS, type OutboundPolicy } from "./outbound";
import { type Layer, resolve } from "./resolve";

// The instance's outbound URL policy as a worker sees it, and a fetch that applies it. Git
// hosts, chat servers and anything else whose address a tenant sets go out through
// instanceFetch, so a host of 127.0.0.1 or 169.254.169.254 is refused unless the instance
// allows private addresses (Personal does by default, Enterprise doesn't).

/** The instance's outbound URL policy; the edition's defaults outside a worker. */
export async function outboundPolicy(): Promise<OutboundPolicy> {
  if (!inWorker()) return OUTBOUND_DEFAULTS;
  return outboundFrom(await policyLayers());
}

/** The same from given policy layers (main reads the instance's own). */
export function outboundFrom(layers: Layer[]): OutboundPolicy {
  const value = <T>(key: string) => resolve<T>(layers, key).value;
  const ranges = value<string[] | undefined>("guardrails.outbound_private_ranges") ?? [];
  return {
    allowPrivate: value<boolean>("guardrails.outbound_allow_private") === true ? true : ranges.length ? ranges : false,
    allowHttp: value<boolean>("guardrails.outbound_allow_http") === true,
  };
}

/** fetch under the instance's outbound policy (read when each request starts), checked again on every redirect. */
export const instanceFetch: typeof fetch = Object.assign(
  async (input: string | URL | Request, init?: RequestInit) => guardedFetch((i, o) => fetch(i, o), await outboundPolicy())(input, init),
  { preconnect: () => {} },
);
