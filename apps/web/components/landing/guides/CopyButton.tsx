"use client";

import { useEffect, useState } from "react";

/** Copies `text` and says so. The words are on the page too, so a blocked clipboard costs nothing. */
export function CopyButton({ text, label, what }: { text: string; label: string; what?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "blocked">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const back = setTimeout(() => setState("idle"), 1800);
    return () => clearTimeout(back);
  }, [state]);

  return (
    <button
      type="button"
      className="ln-btn ln-copy"
      data-copied={state === "copied" || undefined}
      onClick={() => navigator.clipboard.writeText(text).then(() => setState("copied"), () => setState("blocked"))}
    >
      <span aria-live="polite">{state === "copied" ? "Copied" : state === "blocked" ? "Select it to copy" : label}</span>
      {what ? <span className="ln-sr">: {what}</span> : null}
    </button>
  );
}
