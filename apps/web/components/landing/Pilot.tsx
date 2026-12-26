"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { prefersReducedMotion } from "./motion";

/**
 * The cursor that works a section by itself: it goes to a real control, presses it, and the section answers as it would
 * to a visitor. It plays once when the section comes into view and lets go the moment the visitor touches anything.
 * It never scrolls the page: a control that is off the screen is waited for. Without motion it does not run at all.
 */
export type Step = {
  /** The control, looked up inside the section when its turn comes. */
  on: string;
  /** Drag a range input to this value; without it, the control is clicked. */
  drag?: { to: number; set: (value: number) => void };
  /** Milliseconds to stay afterwards, for reading. */
  rest?: number;
};

const TRAVEL = 750;
const DRAG = 1500;
/** The radius of the range's thumb, `.ln-range` in landing-home.css. */
const THUMB = 13;

class Stopped extends Error {}

export function usePilot(root: RefObject<HTMLElement | null>, steps: Step[], reset: () => void) {
  const arrow = useRef<HTMLSpanElement>(null);
  const [running, setRunning] = useState(false);
  const [canRun, setCanRun] = useState(false);
  const run = useRef(0);
  const latest = useRef({ steps, reset });
  useEffect(() => {
    latest.current = { steps, reset };
  });

  const stop = useCallback(() => {
    run.current++;
    setRunning(false);
  }, []);

  const start = useCallback(async () => {
    const mine = ++run.current;
    const wait = (ms: number) =>
      new Promise<void>((done, fail) => setTimeout(() => (run.current === mine ? done() : fail(new Stopped())), ms));
    const put = (x: number, y: number, ms: number) => {
      const el = arrow.current;
      if (!el) return;
      el.style.transitionDuration = `${ms}ms`;
      el.style.transform = `translate(${x}px,${y}px)`;
    };
    const press = async () => {
      arrow.current?.classList.remove("ln-press");
      // Read the layout, so the same animation can start again.
      void arrow.current?.offsetWidth;
      arrow.current?.classList.add("ln-press");
      await wait(140);
    };
    const spot = (el: HTMLElement) => {
      const box = root.current!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height, seen: r.top >= 0 && r.bottom <= window.innerHeight };
    };

    setRunning(true);
    latest.current.reset();
    try {
      await wait(500);
      for (const step of latest.current.steps) {
        let el = root.current?.querySelector<HTMLElement>(step.on);
        while (!el || !spot(el).seen) {
          await wait(400);
          el = root.current?.querySelector<HTMLElement>(step.on);
        }
        const at = spot(el);
        if (step.drag && el instanceof HTMLInputElement) {
          const min = Number(el.min);
          const max = Number(el.max);
          const x = (value: number) => at.left + THUMB + ((at.width - THUMB * 2) * (value - min)) / (max - min || 1);
          const from = Number(el.value);
          put(x(from), at.top + at.height / 2, TRAVEL);
          await wait(TRAVEL);
          await press();
          const began = performance.now();
          for (let k = 0; k < 1; ) {
            await wait(16);
            k = Math.min(1, (performance.now() - began) / DRAG);
            const value = from + (step.drag.to - from) * (k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2);
            step.drag.set(value);
            put(x(value), at.top + at.height / 2, 0);
          }
        } else {
          put(at.left + Math.min(at.width * 0.62, at.width - 14), at.top + at.height * 0.58, TRAVEL);
          await wait(TRAVEL);
          await press();
          el.click();
        }
        await wait(step.rest ?? 700);
      }
      setRunning(false);
    } catch (e) {
      if (!(e instanceof Stopped)) throw e;
    }
  }, [root]);

  useEffect(() => {
    const el = root.current;
    if (!el || prefersReducedMotion()) return;
    setCanRun(true);
    let touched = false;
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      seen.disconnect();
      if (!touched) void start();
    }, { rootMargin: "-25% 0px -25% 0px" });
    seen.observe(el);
    const take = (e: Event) => {
      if ((e.target as Element).closest?.("[data-pilot]")) return;
      touched = true;
      stop();
    };
    el.addEventListener("pointerdown", take);
    el.addEventListener("keydown", take);
    return () => {
      seen.disconnect();
      el.removeEventListener("pointerdown", take);
      el.removeEventListener("keydown", take);
      run.current++;
    };
  }, [root, start, stop]);

  const cursor = (
    <span ref={arrow} className="ln-pilot" data-on={running || undefined} aria-hidden="true">
      <i />
      <svg viewBox="0 0 24 24"><path d="M5 2l14 11-6.5 1.2L16 21l-3 1.4-3.4-7L5 19z" /></svg>
    </span>
  );
  const control = canRun ? (
    <button type="button" className="ln-watch" data-pilot="" onClick={running ? stop : () => void start()}>{running ? "Stop the demo" : "Play the demo"}</button>
  ) : null;
  return { cursor, control, running, stop };
}
