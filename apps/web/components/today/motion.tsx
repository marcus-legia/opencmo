"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * The app's few movements, each one saying what just changed: a list whose rows glide to where they now belong, the
 * lit tab that slides to the one pressed, a number that turns over. No library: the browser's own animations, off for
 * anyone who asked their system for less motion.
 */

const EASE = "cubic-bezier(.22,.8,.24,1)";
const calm = () => typeof window === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Before paint in the browser; the server has no layout to read. */
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

type Place = { el: HTMLElement; x: number; y: number; w: number; h: number };

/** Where an element sits inside `box`, without the movement it may be in the middle of. Null when it is not drawn. */
function placeOf(el: HTMLElement, box: HTMLElement): Place | null {
  if (!el.offsetWidth) return null;
  let x = 0;
  let y = 0;
  for (let at: HTMLElement | null = el; at && at !== box; at = at.offsetParent as HTMLElement | null) {
    x += at.offsetLeft;
    y += at.offsetTop;
    if (!box.contains(at.offsetParent)) return null;
  }
  return { el, x, y, w: el.offsetWidth, h: el.offsetHeight };
}

/** What a row that left leaves behind while it fades: a picture of it, that no reader, test or finger can find. */
function fadeAway(was: Place, box: HTMLElement): void {
  const ghost = was.el.cloneNode(true) as HTMLElement;
  for (const el of [ghost, ...ghost.querySelectorAll<HTMLElement>("*")]) {
    for (const name of ["id", "data-testid", "data-motion", "data-slot-id", "for", "name", "aria-label"]) el.removeAttribute(name);
  }
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  Object.assign(ghost.style, { position: "absolute", left: `${was.x}px`, top: `${was.y}px`, width: `${was.w}px`, height: `${was.h}px`, margin: "0", pointerEvents: "none" });
  box.append(ghost);
  const done = () => ghost.remove();
  const run = ghost.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(.97)" }], { duration: 180, easing: "ease-out", fill: "forwards" });
  run.onfinish = done;
  run.oncancel = done;
}

/**
 * Puts movement on the elements marked `data-motion="<id>"` inside the returned box (which must be positioned): one
 * that changed place glides there, a new one fades in, one that left fades out. The first draw, and another `scope`
 * (another week, another tab), show at once: nothing there "moved". `glow` rings what arrived on its own.
 */
export function useListMotion<T extends HTMLElement>({ scope = "", glow = false }: { scope?: string; glow?: boolean } = {}): RefObject<T | null> {
  const root = useRef<T>(null);
  const last = useRef<{ scope: string; width: number; known: Set<string>; places: Map<string, Place> } | null>(null);

  // Every commit: whatever changed the list (a decision, a realtime read, a drop), the rows are compared the same way.
  useBeforePaint(() => {
    const box = root.current;
    if (!box) {
      last.current = null;
      return;
    }
    const places = new Map<string, Place>();
    const known = new Set<string>();
    for (const el of box.querySelectorAll<HTMLElement>("[data-motion]")) {
      known.add(el.dataset.motion!);
      const place = placeOf(el, box);
      if (place) places.set(el.dataset.motion!, place);
    }
    const was = last.current;
    last.current = { scope, width: box.offsetWidth, known, places };
    // An empty list that fills is the first answer arriving, not news.
    if (!was || was.scope !== scope || was.width !== box.offsetWidth || !was.places.size || calm()) return;

    const origin = box.getBoundingClientRect();
    for (const [id, now] of places) {
      const before = was.places.get(id);
      if (!before) {
        // Folded away until now, not new.
        if (was.known.has(id)) continue;
        now.el.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: EASE });
        if (glow) now.el.animate([{ outline: "3px solid color-mix(in srgb, var(--accent) 45%, transparent)" }, { outline: "3px solid transparent" }], { duration: 1400, easing: "ease-out" });
        continue;
      }
      if (before.x === now.x && before.y === now.y) continue;
      // Caught mid-glide: it goes on from where the eye sees it.
      const seen = now.el.getBoundingClientRect();
      const dx = before.x - now.x + (seen.left - origin.left + box.scrollLeft - box.clientLeft - now.x);
      const dy = before.y - now.y + (seen.top - origin.top + box.scrollTop - box.clientTop - now.y);
      now.el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 320, easing: EASE });
    }
    for (const [id, gone] of was.places) if (!places.has(id) && !gone.el.isConnected) fadeAway(gone, box);
  });
  return root;
}

/**
 * The lit option of a row of tabs, sliding to the one just chosen. Goes first inside the row, which must be `relative`
 * and `group/pill`; until it has measured, the option's own background shows. Also brings a cut-off tab into view.
 */
export function Pill({ current }: { current: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useBeforePaint(() => {
    const pill = ref.current;
    const row = pill?.parentElement;
    if (!pill || !row) return;
    const place = () => {
      const on = row.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"]');
      if (!on) return;
      Object.assign(pill.style, { transform: `translateX(${on.offsetLeft}px)`, width: `${on.offsetWidth}px` });
      if (on.offsetLeft < row.scrollLeft || on.offsetLeft + on.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = on.offsetLeft - 24;
    };
    place();
    row.dataset.pill = "";
    // The font arriving, or the column being resized, moves the tabs under it.
    const watch = new ResizeObserver(place);
    for (const child of row.children) if (child !== pill) watch.observe(child);
    return () => watch.disconnect();
  }, [current]);
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-[3px] left-0 hidden !h-auto !min-w-0 rounded-md bg-background !p-0 shadow-sm transition-[transform,width] duration-300 ease-[cubic-bezier(.22,.8,.24,1)] group-data-[pill]/pill:block"
    />
  );
}

/** A number that turns over when it changes. */
export function Count({ value, className }: { value: number; className?: string }) {
  const [first] = useState(value);
  const moved = useRef(false);
  if (value !== first) moved.current = true;
  return (
    <span key={value} className={`inline-block tabular-nums ${moved.current ? "animate-tick" : ""} ${className ?? ""}`}>
      {value}
    </span>
  );
}
