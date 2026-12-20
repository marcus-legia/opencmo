"use client";

/**
 * "New" (P5 C1): a New video (an empty edit) or a New slideshow (an edit made of slides, opened in the Slides view).
 * A disclosure, not a menu role: two buttons a keyboard and a screen reader already know.
 */

import { useEffect, useRef, useState } from "react";

import { slidesHref } from "@/components/cards/slides";
import { Button } from "@/components/ui";

import { createBlankEdit } from "../ClipPicker";

export function NewMenu({ label = "New", onOpen, onError }: { label?: string; onOpen: (href: string) => void; onError: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const start = (kind: "video" | "slideshow") => {
    setBusy(true);
    void createBlankEdit("9:16", kind).then(
      (id) => onOpen(kind === "slideshow" ? slidesHref(id) : `/app/editor/${id}`),
      (err: unknown) => {
        setBusy(false);
        onError(err instanceof Error ? err.message : "Could not start a new edit.");
      },
    );
  };

  return (
    <div className="relative" ref={root}>
      <Button variant="primary" data-testid="studio-new" aria-expanded={open} aria-controls="v2-new-choices" disabled={busy} onClick={() => setOpen((was) => !was)}>
        {label} <span aria-hidden="true">▾</span>
      </Button>
      {open ? (
        <div id="v2-new-choices" className="absolute top-[calc(100%+6px)] right-0 z-20 flex w-[min(320px,calc(100vw-32px))] flex-col overflow-hidden rounded-[10px] border bg-background text-foreground shadow-[var(--shadow-pop)] [&>button]:flex [&>button]:min-h-9 [&>button]:cursor-pointer [&>button]:flex-col [&>button]:gap-0.5 [&>button]:border-0 [&>button]:bg-transparent [&>button]:px-3.5 [&>button]:py-2.5 [&>button]:text-left [&>button]:text-sm [&>button]:text-foreground [&>button:hover]:bg-card [&>button:focus-visible]:bg-card [&>button:focus-visible]:shadow-[inset_0_0_0_2px_var(--text)] [&>button:focus-visible]:outline-none [&>button+button]:border-t [&>button_span]:text-[12px] [&>button_span]:text-muted-foreground pointer-coarse:[&>button]:min-h-11">
          <button type="button" data-testid="new-video" onClick={() => start("video")}>
            <b>New video</b>
            <span>An empty edit: bring your media, or ask the Assistant.</span>
          </button>
          <button type="button" data-testid="new-slideshow" onClick={() => start("slideshow")}>
            <b>New slideshow</b>
            <span>Slides with text and images, exported as an MP4 and a PNG set.</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
