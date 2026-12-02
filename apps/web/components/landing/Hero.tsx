"use client";

import { useEffect, useRef } from "react";

import { BRAND } from "./data";
import { HeroFrame, HeroSources } from "./Frames";
import { gsap, prefersReducedMotion } from "./motion";

/**
 * Centred hero (eyebrow, headline, one line on what it does, website form, the four platforms), then the product in a
 * frame, as Postiz opens (2026-12-01). The H1 and the form are in the HTML from the start (SEO, and starting needs no
 * JavaScript).
 *
 * The eyebrow carries the keyword with the most searches for this page, "all-in-one sales and marketing platform for
 * B2B SaaS" (DataForSEO, 2026-12-02); the H1 is the brand promise and is the owner's own line, kept word for word.
 */
export function Hero({ action }: { action: string }) {
  const heroRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      gsap.from("[data-intro-line]", { yPercent: 110, duration: 1.5, ease: "expo.out", stagger: 0.1, delay: 0.2 });
      gsap.from("[data-intro]", { y: 24, opacity: 0, duration: 1.2, ease: "expo.out", stagger: 0.08, delay: 0.5 });
    }, heroRef.current!);
    return () => ctx.revert();
  }, []);

  return (
    <>
      <section id="top" ref={heroRef} className="lv-hero">
        <p data-intro="1" className="lv-eyebrow">All-in-one sales and marketing platform for B2B SaaS</p>
        <h1 className="lv-hero-title is-long">
          <span className="lv-mask"><span data-intro-line="1">Automate 50% of</span></span>
          <span className="lv-mask"><span data-intro-line="1" className="lv-key">sales and marketing</span></span>
          <span className="lv-mask"><span data-intro-line="1">for B2B SaaS<span aria-hidden="true" className="lv-dot" /></span></span>
        </h1>
        <p data-intro="1" className="lv-hero-sub">
          {BRAND} does the slow half of the work, and you approve the rest. It finds people describing the problem you
          solve across social networks and communities, finds how to reach them by reply, DM or email, and plans a week
          of posts for X, LinkedIn and Threads. You reach more of the right customers in fewer hours, and check
          everything as a boss. It&rsquo;s time to be a businessman, not just a developer.
        </p>
        {/* `site` travels through login (LoginForm → auth/callback) into the app. */}
        <form data-intro="1" action={action} className="lv-pill-form">
          <label htmlFor="hero-site" className="sr-only">Your website</label>
          <input id="hero-site" name="site" type="text" inputMode="url" autoComplete="url" required placeholder="yourcompany.com" />
          <button type="submit" className="lv-btn-terra">Start with your website</button>
        </form>
        <p data-intro="1" className="lv-hero-note">Drop your site. {BRAND} reads it and sets everything up in a few minutes.</p>
        <HeroSources />
        <HeroFrame />
      </section>
    </>
  );
}
