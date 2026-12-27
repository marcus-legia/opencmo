"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { api, jsonBody } from "@/components/clipping/api";
import type { WatchView } from "@/lib/watch/view";

export type WatchAction =
  | { action: "check"; competitor: string }
  | { action: "add"; customer: string }
  | { action: "hide"; customer: string }
  | { action: "hide_idea"; site: string };

const keyOf = (body: WatchAction): string => ("competitor" in body ? body.competitor : "customer" in body ? body.customer : body.site);

/** The watched pages of the founder's competitors. Every action answers with the whole view, so the page never guesses. */
export function useWatch(on: boolean) {
  const [view, setView] = useState<WatchView | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** What is running, by the id it is about: checking one competitor leaves the rest of the page free. */
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const turn = useRef(0);

  const load = useCallback(async (init?: RequestInit): Promise<void> => {
    const mine = ++turn.current;
    const next = await api<WatchView>("/research/watch", init);
    if (mine === turn.current) return setView(next);
    // Something newer was asked meanwhile, maybe answered before this action was done: read once more. An older read is
    // simply dropped.
    if (init) {
      const last = ++turn.current;
      const fresh = await api<WatchView>("/research/watch");
      if (last === turn.current) setView(fresh);
    }
  }, []);

  const reload = useCallback(() => {
    if (!on) return;
    setError(null);
    load().catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not read your competitors."));
  }, [on, load]);
  useEffect(reload, [reload]);

  /** Null when it worked, else the sentence to show. */
  const act = useCallback(
    async (body: WatchAction): Promise<string | null> => {
      const key = keyOf(body);
      setBusy((now) => new Set(now).add(key));
      try {
        await load(jsonBody(body));
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : "Something went wrong. Please try again.";
      } finally {
        setBusy((now) => {
          const next = new Set(now);
          next.delete(key);
          return next;
        });
      }
    },
    [load],
  );

  return { view, error, busy, act, reload };
}
