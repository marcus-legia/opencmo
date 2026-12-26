"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The page's CSS 3D film (`scenes/film.ts`). The markup around it is server-rendered and never re-renders, so the script
 * may change it freely. The script (GSAP included) loads only when the film is about to be on screen, which keeps the
 * page's first load to its words and the form.
 */
export function Scene({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current!;
    let stop: (() => void) | undefined;
    let gone = false;
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        near.disconnect();
        void import("./scenes/film")
          .then(({ mount }) => { if (!gone) stop = mount(root); })
          // The film is an illustration: if its chunk does not load, the page still says everything.
          .catch(() => {});
      },
      { rootMargin: "500px" },
    );
    near.observe(root);
    return () => {
      gone = true;
      near.disconnect();
      stop?.();
    };
  }, []);

  return <div ref={ref} className={className}>{children}</div>;
}
