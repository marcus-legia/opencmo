"use client";

import { useEffect, useState } from "react";

import { api, jsonBody } from "@/components/clipping/api";
import { PlanView } from "@/components/today/PlanView";
import { PLATFORM_LABEL, SALES_PLATFORMS, type SalesPlatform } from "@/lib/cmo/social/conversations";
import type { CmoState } from "@/lib/cmo/state";

export const TOUR_STEPS = [
  { id: "business", label: "Business" },
  { id: "post", label: "Post" },
  { id: "sales", label: "Sales" },
] as const;

/**
 * The setup tour (owner, 2026-11-30), after Ferreto has read the website: the business it learned, what to post, and
 * where Sales looks. The sample scan and the first drafts keep running meanwhile. The last step finishes the tour: a
 * founder without a plan sees the paywall next, one with a plan (Set up again) goes back to the app.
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
      <div className="meta" style={{ marginBottom: "10px" }}>
        Step {step + 2} of {TOUR_STEPS.length + 1}
      </div>
      {step === 0 ? <BusinessStep /> : step === 1 ? <PlanView embedded /> : <SalesStep />}
      {error ? (
        <p role="alert" className="meta" style={{ color: "var(--warn)" }}>
          {error}
        </p>
      ) : null}
      <div className="ui-row" style={{ marginTop: "24px", gap: "8px" }}>
        {step > 0 ? (
          <button type="button" className="ui-btn ui-btn--quiet" onClick={() => onStep(step - 1)} data-testid="tour-back">
            Back
          </button>
        ) : null}
        <button
          type="button"
          className="ui-btn ui-btn--primary"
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

/** What Ferreto learned from the website, to correct before Sales searches with it. Saved when a field loses focus. */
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
      <p className="lead">Sales searches with these words. Fix anything it got wrong.</p>
      <div style={{ display: "grid", gap: "14px", marginTop: "20px", maxWidth: "640px" }}>
        {FIELDS.map((f) => (
          <label key={`${f.kind}.${f.key}`} className="pl-field">
            <span className="ui-label">{f.label}</span>
            <textarea
              className="ui-input"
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
      {note ? <p className="meta" role="status">{note}</p> : null}
    </section>
  );
}

/** Where Sales looks; at least one place. */
function SalesStep() {
  const [platforms, setPlatforms] = useState<SalesPlatform[] | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ platforms: SalesPlatform[] }>("/sales/settings")
      .then((r) => alive && setPlatforms(r.platforms))
      .catch(() => alive && setNote("Your Sales settings could not be read. Reload to try again."));
    return () => {
      alive = false;
    };
  }, []);

  async function toggle(p: SalesPlatform) {
    if (!platforms) return;
    const next = platforms.includes(p) ? platforms.filter((x) => x !== p) : [...platforms, p];
    if (!next.length) {
      setNote("Sales needs at least one place to look.");
      return;
    }
    const was = platforms;
    setPlatforms(next);
    try {
      const saved = await api<{ platforms: SalesPlatform[] }>("/sales/settings", jsonBody({ platforms: next }));
      setPlatforms(saved.platforms);
      setNote(null);
    } catch (err) {
      setPlatforms(was);
      setNote(err instanceof Error ? err.message : "Could not save. Try again.");
    }
  }

  return (
    <section data-testid="tour-sales">
      <h1>Where Sales looks for people.</h1>
      <p className="lead">Pick the places your customers write about the problem you solve.</p>
      <div role="group" aria-label="Where Sales looks" className="ui-row" style={{ marginTop: "20px", gap: "8px", flexWrap: "wrap" }}>
        {SALES_PLATFORMS.map((p) => (
          <button key={p} type="button" className="ui-chip" aria-pressed={platforms?.includes(p) ?? false} disabled={!platforms} onClick={() => void toggle(p)} data-testid={`tour-platform-${p}`}>
            {PLATFORM_LABEL[p]}
          </button>
        ))}
      </div>
      {note ? <p className="meta" role="status">{note}</p> : null}
    </section>
  );
}
