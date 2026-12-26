"use client";

import { useEffect, useRef, useState } from "react";

import { api } from "@/components/clipping/api";
import { isWorking, landedKey, type RadarWork } from "@/lib/outreach/work";

const POLL_MS = 2_500;
/** One job hands over to the next (searched, now writing): keep asking a little after the last one ended. */
const AFTER_MS = 30_000;

/**
 * What the Email agent does right now, asked while `live` and shortly after. Null: nothing is running. `landed` is
 * called when a person or an email came in or a job ended, so the page reads its lists only then.
 */
export function useWork(live: boolean, landed: () => void): RadarWork | null {
  const [work, setWork] = useState<RadarWork | null>(null);
  const tell = useRef(landed);
  tell.current = landed;
  const liveNow = useRef(live);
  liveNow.current = live;
  const asking = useRef(false);

  useEffect(() => {
    if (!live || asking.current) return;
    asking.current = true;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: string | null = null;
    let busyAt = Date.now();
    const again = () => {
      timer = setTimeout(() => void ask(), POLL_MS);
    };
    const ask = async () => {
      // Nobody is looking at this tab.
      if (document.hidden) return again();
      const next = await api<RadarWork>("/outreach/work").catch(() => null);
      if (gone) return;
      if (next) {
        const busy = isWorking(next);
        if (busy) busyAt = Date.now();
        const key = landedKey(next);
        if (last !== null && key !== last) tell.current();
        last = key;
        setWork(busy ? next : null);
      }
      if (liveNow.current || Date.now() - busyAt < AFTER_MS) return again();
      asking.current = false;
      setWork(null);
    };
    void ask();
    stop.current = () => {
      gone = true;
      asking.current = false;
      if (timer) clearTimeout(timer);
    };
  }, [live]);
  // Only leaving the page stops it: `live` turning off is when the hand-over is watched.
  const stop = useRef(() => {});
  useEffect(() => () => stop.current(), []);
  return work;
}
