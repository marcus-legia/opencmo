"use client";

import { useRef, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Button } from "@/components/ui";

import { ErrorNote } from "../parts";

/**
 * Pause CMO with a confirm step, or Resume when paused (`POST /api/v1/cmo/pause`, brain B2). Pausing asks first
 * because it stops scheduled posts; resuming does not, nothing is lost by it. On sample data the confirm
 * explains why it cannot be pressed.
 */
export function PauseButton({
  pausedAt,
  live,
  onChange,
  variant = "danger",
}: {
  pausedAt: string | null;
  /** False while the screen's `cmo` field is sample data. */
  live: boolean;
  onChange: (pausedAt: string | null) => void;
  variant?: "danger" | "on-dark";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function set(paused: boolean) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ pausedAt: string | null }>("/cmo/pause", jsonBody({ paused }));
      onChange(res.pausedAt);
      ref.current?.close();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : paused ? "Could not pause. Please try again." : "Could not resume. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (pausedAt) {
    return (
      <span>
        <Button variant={variant === "on-dark" ? "secondary" : "on-dark"} disabled={busy || !live} onClick={() => void set(false)}>
          {busy ? "Resuming…" : "Resume Ferreto"}
        </Button>
        {error && <ErrorNote>{error}</ErrorNote>}
      </span>
    );
  }

  return (
    <>
      <Button variant={variant === "on-dark" ? "secondary" : "danger"} onClick={() => ref.current?.showModal()}>
        Pause Ferreto
      </Button>
      <dialog ref={ref} className="m-auto w-[min(440px,calc(100vw-32px))] rounded-xl border bg-card p-6 text-foreground shadow-[var(--shadow-pop)] backdrop:bg-black/30 dark:backdrop:bg-black/50" aria-labelledby="scr-pause-title">
        <div className="flex flex-col gap-3">
          <h2 id="scr-pause-title" className="text-[17px] font-semibold">
            Pause Ferreto?
          </h2>
          <p>
            Pause stops every order and every scheduled post within a minute. Nothing is deleted. Resume picks up where it
            stopped; posts whose time passed ask you again.
          </p>
          {!live && <p className="text-[13px] text-muted-foreground">This page shows sample data, so there is nothing to pause yet.</p>}
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="danger" onClick={() => void set(true)} disabled={!live || busy}>
              {busy ? "Pausing…" : "Pause Ferreto"}
            </Button>
            <Button variant="quiet" onClick={() => ref.current?.close()}>
              Keep running
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
