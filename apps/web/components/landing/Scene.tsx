"use client";

import { useEffect, useRef, type ReactNode } from "react";

const SCENES = {
  email: () => import("./scenes/film"),
  posts: () => import("./scenes/posts"),
};

/**
 * One of the page's CSS 3D films (`scenes/`). The markup around it is server-rendered and never re-renders, so the script
 * may change it freely. The script (GSAP included) loads only when the film is about to be on screen, which keeps the
 * page's first load to its words and the form.
 */
export function Scene({ name, className, children }: { name: keyof typeof SCENES; className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = ref.current!;
    let stop: (() => void) | undefined;
    let gone = false;
    const near = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        near.disconnect();
        void SCENES[name]()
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
  }, [name]);

  return <div ref={ref} className={className}>{children}</div>;
}
