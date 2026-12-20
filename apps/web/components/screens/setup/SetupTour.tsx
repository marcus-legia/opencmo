"use client";

import { useEffect, useState } from "react";

import { api, jsonBody } from "@/components/clipping/api";
import { PlanView } from "@/components/today/PlanView";
import type { CmoState } from "@/lib/cmo/state";

import { buttonVariants } from "@/components/shadcn/button";
import { fieldLabel } from "@/components/shadcn/classes";
import { textareaClassName } from "@/components/shadcn/textarea";

export const TOUR_STEPS = [
  { id: "business", label: "Business" },
  { id: "post", label: "Post" },
] as const;

/**
 * The setup tour (owner, 2026-11-30), after Ferreto has read the website: the business it learned and what to post.
 * The first drafts keep running meanwhile. The last step finishes the tour: a founder without a plan sees the paywall
 * next, one with a plan (Set up again) goes back to the app. ("Where Sales looks" was the third step until the Sales
 * scan was deleted on 2026-12-18.)
 */
export function SetupTour({ step, onStep, paid }: { step: number; onStep: (next: number) => void; paid: boolean }) {
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = step === TOUR_STEPS.length - 1;

  async function finish() {
    setFinishing(true);
    setError(null);
    try {
      await api("/setup/finish", jsonBody({}));
      // A full load: the layout decides between the app and the paywall.
      window.location.assign("/app");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not finish setup. Try again.");
      setFinishing(false);
    }
  }

  return (
    <div data-testid="setup-tour" data-step={TOUR_STEPS[step]?.id}>
      <div className="text-[12.5px] text-subtle" style={{ marginBottom: "10px" }}>
        Step {step + 2} of {TOUR_STEPS.length + 1}
      </div>
      {step === 0 ? <BusinessStep /> : <PlanView embedded />}
      {error ? (
        <p role="alert" className="text-[12.5px] text-subtle" style={{ color: "var(--warn)" }}>
          {error}
        </p>
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-2" style={{ marginTop: "24px", gap: "8px" }}>
        {step > 0 ? (
          <button type="button" className={buttonVariants({ variant: "ghost" })} onClick={() => onStep(step - 1)} data-testid="tour-back">
            Back
          </button>
        ) : null}
        <button
          type="button"
          className={buttonVariants({ variant: "default" })}
          disabled={finishing}
          onClick={() => (last ? void finish() : onStep(step + 1))}
          data-testid="tour-next"
        >
          {last ? (paid ? "Done" : finishing ? "Opening…" : "See what Ferreto found") : "Next"}
        </button>
      </div>
    </div>
  );
}

type Field = { kind: "product" | "strategy"; key: string; label: string };
const FIELDS: Field[] = [
  { kind: "product", key: "one_liner", label: "What you sell, in one line" },
  { kind: "product", key: "audience", label: "Who buys it" },
  { kind: "strategy", key: "icp", label: "Your ideal customer" },
];

/** What Ferreto learned from the website, to correct before it writes with it. Saved when a field loses focus. */
function BusinessStep() {
  const [state, setState] = useState<CmoState | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<CmoState>("/cmo/documents")
      .then((s) => {
        if (!alive) return;
        setState(s);
        const next: Record<string, string> = {};
        for (const f of FIELDS) {
          const v = s.documents[f.kind]?.body[f.key];
          next[`${f.kind}.${f.key}`] = typeof v === "string" ? v : "";
        }
        setValues(next);
      })
      .catch(() => alive && setNote("Your business could not be read. Reload to try again."));
    return () => {
      alive = false;
    };
  }, []);

  async function save(field: Field) {
    const row = state?.documents[field.kind];
    const value = (values[`${field.kind}.${field.key}`] ?? "").trim();
    if (!row || value === String(row.body[field.key] ?? "").trim()) return;
    // Every field of this document as it reads now: a save still in flight for another field must not be undone by
    // this one, which starts from the version before it.
    const fields = Object.fromEntries(FIELDS.filter((f) => f.kind === field.kind).map((f) => [f.key, (values[`${f.kind}.${f.key}`] ?? "").trim()]));
    try {
      const saved = await api<NonNullable<typeof row>>(`/cmo/documents/${field.kind}`, jsonBody({ body: { ...row.body, ...fields } }, "PUT"));
      setState((was) => (was ? { ...was, documents: { ...was.documents, [field.kind]: saved } } : was));
      setNote("Saved.");
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not save. Try again.");
    }
  }

  const name = typeof state?.documents.product?.body.name === "string" ? state.documents.product.body.name : "";
  return (
    <section data-testid="tour-business">
      <h1>{name ? `This is ${name}, as Ferreto read it.` : "Your business, as Ferreto read it."}</h1>
      <p className="mt-2 mb-0 max-w-[520px] text-[15px] leading-[1.55] text-muted-foreground">Ferreto writes with these words. Fix anything it got wrong.</p>
      <div style={{ display: "grid", gap: "14px", marginTop: "20px", maxWidth: "640px" }}>
        {FIELDS.map((f) => (
          <label key={`${f.kind}.${f.key}`} className="pl-field">
            <span className={fieldLabel}>{f.label}</span>
            <textarea
              className={textareaClassName}
              rows={f.key === "one_liner" ? 2 : 3}
              maxLength={1000}
              disabled={!state}
              value={values[`${f.kind}.${f.key}`] ?? ""}
              onChange={(e) => setValues((was) => ({ ...was, [`${f.kind}.${f.key}`]: e.target.value }))}
              onBlur={() => void save(f)}
              data-testid={`tour-${f.key}`}
            />
          </label>
        ))}
      </div>
      {note ? <p className="text-[12.5px] text-subtle" role="status">{note}</p> : null}
    </section>
  );
}

