"use client";

import { useEffect, useRef, useState } from "react";

import { gsap, prefersReducedMotion } from "./motion";

/** Counts to `value`, or jumps there without motion. */
export function useCount(value: number): number {
  const [shown, setShown] = useState(value);
  const at = useRef({ n: value });
  useEffect(() => {
    if (prefersReducedMotion()) {
      at.current.n = value;
      setShown(value);
      return;
    }
    const tween = gsap.to(at.current, { n: value, duration: 0.45, ease: "power2.out", onUpdate: () => setShown(Math.round(at.current.n)) });
    return () => { tween.kill(); };
  }, [value]);
  return shown;
}
