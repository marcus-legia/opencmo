"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const Composer = dynamic(() => import("./Composer").then((m) => m.Composer), { loading: () => <p className="ui-t-sm ui-muted">Loading…</p> });

/** The composer in a modal sheet: Escape or Close shuts it, the draft stays saved in the browser. */
function ComposerSheet({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog ref={ref} className="pw-compose-sheet" aria-label="Post composer" onClose={onClose} data-testid="writer-composer-sheet">
      <Composer onClose={() => ref.current?.close()} startPlatform="x" />
    </dialog>
  );
}

/**
 * Post's three pages under one row of tabs (owner, 2026-11-29): the drafts, the calendar, and the plan that decides
 * what both of them get. Before, the plan lived in three places (the bottom of the Calendar, a Feed icon and Your
 * business) and the calendar hid behind a "List / Week / Month" switch the founder did not read as a page. The
 * composer sits on the same bar (owner, 2026-11-29), so writing a post by hand is one click from any of the three.
 */
export function PostTabs({ current }: { current: "drafts" | "calendar" | "plan" }) {
  const [composing, setComposing] = useState(false);
  const tab = (id: typeof current, label: string, href: string) => (
    <Link href={href} aria-current={current === id ? "page" : undefined} scroll={false}>
      {label}
    </Link>
  );
  return (
    <div className="pt-bar">
      <nav aria-label="Post" className="ui-tabs pt-tabs" data-testid="post-tabs">
        {tab("drafts", "Drafts", "/app/writer")}
        {tab("calendar", "Calendar", "/app/schedule")}
        {tab("plan", "Plan", "/app/plan")}
      </nav>
      <button
        type="button"
        className="ui-btn ui-btn--ghost ui-btn--sm pt-compose"
        onClick={() => setComposing(true)}
        title="Write a post yourself: Ferreto checks each line against the platform’s rules and for lines that read as AI."
        data-testid="post-compose"
      >
        <svg className="i s" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 20h9" />
          <path d="M16.4 3.6a2 2 0 0 1 2.9 2.9L7 18.8l-4 1 1-4Z" />
        </svg>
        Composer
      </button>
      {composing ? <ComposerSheet onClose={() => setComposing(false)} /> : null}
    </div>
  );
}
