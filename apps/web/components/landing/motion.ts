"use client";

import gsap from "gsap";

/**
 * GSAP for the landing's load animations, and the helper the nav and footer links scroll with.
 *
 * No smooth-scroll library and no scroll-driven reveals (owner, 2026-12-02: the sections "giật giật" on the way down).
 * The browser's own scrolling is what the page uses now, so a section is simply there when it comes into view.
 */
export { gsap };

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function scrollToId(id: string): void {
  const target = id === "top" ? 0 : document.getElementById(id);
  if (target === null) return;
  const top = target === 0 ? 0 : target.getBoundingClientRect().top + window.scrollY;
  window.scrollTo({ top, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

/** A click on a `#id` link scrolls instead of jumping, and the href stays for screen readers. */
export function onAnchorClick(id: string) {
  return (e: { preventDefault(): void }) => {
    e.preventDefault();
    scrollToId(id);
  };
}
