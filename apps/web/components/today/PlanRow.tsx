"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

/** A card of rows on Posts: its name, then one row a thing. */
export function PlanCard({ title, note, children, "data-testid": testId }: { title: string; note?: ReactNode; children: ReactNode; "data-testid"?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-xl border bg-card px-5 pt-4 pb-1 text-card-foreground shadow-sm max-sm:px-4" data-testid={testId}>
      <h2 id={id} className="m-0 text-base font-semibold">
        {title}
      </h2>
      {note ? <p className="mt-0.5 text-muted-foreground">{note}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** What stands left, what it says, and what can be done with it. On a phone the action stays beside the name. */
export function PlanRow({ side, children, action, "data-testid": testId }: { side: ReactNode; children: ReactNode; action?: ReactNode; "data-testid"?: string }) {
  return (
    <div className="grid grid-cols-[160px_minmax(0,1fr)_auto] items-start gap-x-6 gap-y-1.5 border-t py-4 max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3" data-testid={testId}>
      <div className="flex min-w-0 flex-col items-start gap-1.5 font-medium">{side}</div>
      <div className={cn("min-w-0 [overflow-wrap:anywhere] max-sm:col-span-2 max-sm:row-start-2", !action && "sm:col-span-2")}>{children}</div>
      {action ? <div className="-my-1.5 max-sm:col-start-2 max-sm:row-start-1">{action}</div> : null}
    </div>
  );
}


/**
 * A row that is read until Edit, then changed in place with its own Save: one thing at a time, so a founder never has
 * to look for the button that keeps what they wrote. `children` draws it closed, `form` open.
 */
export function EditableRow<T>({
  side,
  name,
  value,
  onSave,
  form,
  children,
  keepOnLeave = false,
  onRemove,
  startOpen = false,
  onClose,
  addLabel,
  "data-testid": testId,
}: {
  side: ReactNode;
  /** What Edit edits, read aloud. */
  name: string;
  value: T;
  onSave: (next: T) => Promise<void>;
  form: (draft: T, set: (next: T) => void, first: (el: HTMLElement | null) => void) => ReactNode;
  children: ReactNode;
  /** Save a change still open when the page goes away: on the setup tour, Next is the button people press. */
  keepOnLeave?: boolean;
  onRemove?: () => Promise<void>;
  /** A new row, open from the start; `onClose` runs once it is saved or given up. */
  startOpen?: boolean;
  onClose?: () => void;
  addLabel?: string;
  "data-testid"?: string;
}) {
  const [draft, setDraft] = useState<{ value: T } | null>(startOpen ? { value } : null);
  const [busy, setBusy] = useState<"save" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const focused = useRef(false);
  const changed = draft !== null && JSON.stringify(draft.value) !== JSON.stringify(value);

  const leave = useRef<(() => void) | null>(null);
  leave.current = keepOnLeave && changed && !busy ? () => void onSave(draft.value).catch(() => {}) : null;
  useEffect(() => () => leave.current?.(), []);

  const close = () => {
    setDraft(null);
    setError(null);
    focused.current = false;
    onClose?.();
    // Back to where the keyboard was, once Edit is on the page again.
    requestAnimationFrame(() => edit.current?.focus());
  };
  async function run(what: "save" | "remove", work: () => Promise<void>) {
    setBusy(what);
    setError(null);
    try {
      await work();
      close();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Not saved. Please try again.");
    } finally {
      setBusy(null);
    }
  }
  const first = (el: HTMLElement | null) => {
    if (!el || focused.current) return;
    focused.current = true;
    el.focus();
  };

  if (!draft) {
    return (
      <PlanRow
        side={side}
        data-testid={testId}
        action={
          <Button ref={edit} type="button" variant="outline" size="sm" className="pointer-coarse:h-11" aria-label={`Edit ${name}`} onClick={() => setDraft({ value })}>
            Edit
          </Button>
        }
      >
        {children}
      </PlanRow>
    );
  }
  return (
    <PlanRow side={side} data-testid={testId}>
      <form
        className="flex animate-rise flex-col gap-3"
        aria-label={startOpen ? name : `Edit ${name}`}
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) void run("save", () => onSave(draft.value));
          else close();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) close();
        }}
      >
        {form(draft.value, (next) => setDraft({ value: next }), first)}
        {error ? (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex min-w-0 flex-wrap items-center gap-2 pointer-coarse:[&>button]:h-11">
          <Button type="submit" size="sm" disabled={busy !== null || (startOpen && !changed)}>
            {busy === "save" ? "Saving…" : (addLabel ?? "Save")}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={close}>
            Cancel
          </Button>
          {onRemove ? (
            <Button type="button" variant="ghost" size="sm" className="ml-auto text-destructive hover:text-destructive" disabled={busy !== null} onClick={() => void run("remove", onRemove)}>
              {busy === "remove" ? "Removing…" : "Remove"}
            </Button>
          ) : null}
        </div>
      </form>
    </PlanRow>
  );
}

/** Nothing here yet, said where the words would stand. */
export const Unset = ({ children = "Not set yet." }: { children?: ReactNode }) => <span className="text-muted-foreground">{children}</span>;
