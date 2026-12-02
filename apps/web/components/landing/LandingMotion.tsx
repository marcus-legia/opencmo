"use client";

import { useEffect, useRef } from "react";

import { gsap, prefersReducedMotion } from "./motion";
import { startPixelField } from "./pixel-field";

/** The pixel-field background. Scrolling is the browser's own: no smooth-scroll library, no scroll reveals. */
export function LandingMotion() {
  const fieldRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = fieldRef.current!;
    const reduced = prefersReducedMotion();
    const stopField = startPixelField(canvas, reduced);
    const intro = reduced ? null : gsap.from(canvas, { opacity: 0, duration: 1.2, ease: "expo.out", delay: 0.2 });
    return () => {
      intro?.kill();
      stopField();
    };
  }, []);

  return <canvas ref={fieldRef} aria-hidden="true" className="lv-field" />;
}
