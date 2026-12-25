"use client";

import gsap from "gsap";

/** GSAP for the home page's scenes. Scrolling is the browser's own: no smooth-scroll library, no scroll reveals. */
export { gsap };

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
