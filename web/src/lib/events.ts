// Live updates: one EventSource per open workspace (/api/w/:ws/events).
// The shell mounts useEventStream; pages listen with useServerEvent.
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReviewSummary, RunEvent, ServerEvent } from "@shared/api";
import { qk, wsPath } from "./client";

type Name = ServerEvent["event"];
type DataOf<N extends Name> = Extract<ServerEvent, { event: N }>["data"];

const bus = new EventTarget();

/** Calls `fn` for each server event named `name` (latest `fn`, no resubscribe). */
export function useServerEvent<N extends Name>(name: N, fn: (data: DataOf<N>) => void) {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  useEffect(() => {
    const on = (e: Event) => ref.current((e as CustomEvent<DataOf<N>>).detail);
    bus.addEventListener(name, on);
    return () => bus.removeEventListener(name, on);
  }, [name]);
}

export type StreamState = "connecting" | "open" | "retrying";

/**
 * Opens the workspace's event stream and keeps queries fresh:
 * a `review` event updates the list and that review; `limit.warning` refreshes usage.
 * EventSource reconnects on its own; on reconnect everything is refetched once,
 * since events may have been missed while it was down.
 */
export function useEventStream(ws: string): StreamState {
  const qc = useQueryClient();
  const [state, setState] = useState<StreamState>("connecting");
  useEffect(() => {
    if (!ws) return;
    const es = new EventSource(wsPath(ws, "/events"));
    let opened = false;
    const emit = (name: Name, data: unknown) => bus.dispatchEvent(new CustomEvent(name, { detail: data }));
    es.onopen = () => {
      if (opened) void qc.invalidateQueries({ queryKey: qk(ws) });
      opened = true;
      setState("open");
    };
    es.onerror = () => setState(es.readyState === EventSource.CLOSED ? "retrying" : "connecting");
    es.addEventListener("review", (e) => {
      const s = JSON.parse((e as MessageEvent).data) as ReviewSummary;
      qc.setQueryData<ReviewSummary[]>(qk(ws, "reviews"), (list) => (list ? [s, ...list.filter((r) => r.id !== s.id)].sort((a, b) => b.created - a.created) : list));
      void qc.invalidateQueries({ queryKey: qk(ws, "reviews", s.id) });
      if (s.state === "done" || s.state === "error" || s.state === "cancelled") {
        // A list fetch started before this event could land after it with the old state; fetch again.
        void qc.invalidateQueries({ queryKey: qk(ws, "reviews"), exact: true });
        void qc.invalidateQueries({ queryKey: qk(ws, "usage") });
      }
      emit("review", s);
    });
    es.addEventListener("review.run", (e) => emit("review.run", JSON.parse((e as MessageEvent).data) as RunEvent));
    es.addEventListener("description", (e) => {
      void qc.invalidateQueries({ queryKey: qk(ws, "descriptions") });
      emit("description", JSON.parse((e as MessageEvent).data));
    });
    es.addEventListener("limit.warning", (e) => {
      void qc.invalidateQueries({ queryKey: qk(ws, "usage") });
      emit("limit.warning", JSON.parse((e as MessageEvent).data));
    });
    return () => es.close();
  }, [ws, qc]);
  return state;
}
