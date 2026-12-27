"use client";

import { useEffect, useId, useState } from "react";

import { api, jsonBody } from "@/components/clipping/api";
import { Icon } from "@/components/icons";
import { ago } from "@/components/screens/format";
import { Button } from "@/components/shadcn/button";
import { Label } from "@/components/shadcn/label";
import { Textarea } from "@/components/shadcn/textarea";

type Note = { id: string; body: string; via: "app" | "claude"; at: string };

/** What the founder wants to remember about this person. Only they read it; no email is written from it. */
export function PersonNotes({ personId }: { personId: string }) {
  const field = useId();
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = `/outreach/people/${personId}/notes`;

  useEffect(() => {
    let here = true;
    api<{ notes: Note[] }>(path).then(
      (r) => here && setNotes(r.notes),
      (e: unknown) => here && setError(e instanceof Error ? e.message : "Could not read your notes."),
    );
    return () => {
      here = false;
    };
  }, [path]);

  async function change(init: RequestInit, done?: () => void) {
    setBusy(true);
    setError(null);
    try {
      setNotes((await api<{ notes: Note[] }>(path, init)).notes);
      done?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-lg bg-muted/50 px-4 py-3.5" data-testid="person-notes">
      <Label htmlFor={field} className="flex flex-wrap items-baseline gap-x-2 font-medium">
        Notes <span className="text-[13px] font-normal text-muted-foreground">Only you see these.</span>
      </Label>
      {notes?.length ? (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {notes.map((n) => (
            <li key={n.id} className="flex items-start gap-2 text-sm" data-testid="person-note">
              <span className="min-w-0 flex-auto leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                {n.body}
                <span className="ml-2 text-xs whitespace-nowrap text-muted-foreground">
                  {n.via === "claude" ? "from Claude, " : ""}
                  {ago(n.at)}
                </span>
              </span>
              <Button variant="ghost" size="icon-xs" className="text-muted-foreground" disabled={busy} aria-label="Remove note" onClick={() => void change(jsonBody({ note: n.id }, "DELETE"))}>
                <Icon name="x" size={12} />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void change(jsonBody({ body: text.trim() }), () => setText(""));
        }}
      >
        <Textarea id={field} value={text} onChange={(e) => setText(e.target.value)} rows={1} maxLength={1000} placeholder="Asked about bookings, call after March" className="min-h-9 resize-none bg-card py-1.5" />
        <Button type="submit" variant="outline" disabled={busy || !text.trim()}>
          Add
        </Button>
      </form>
      {error ? (
        <p role="alert" className="m-0 text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
