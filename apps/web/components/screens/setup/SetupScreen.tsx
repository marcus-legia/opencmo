"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { PlanSheet, isPlanRequired } from "@/components/billing/PlanSheet";
import { api, jsonBody } from "@/components/clipping/api";
import { useShellAccount } from "@/components/clipping/web/WebShell";
import { Icon } from "@/components/icons";
import { DOCUMENT_KINDS } from "@/lib/cmo/documents";
import { setupSteps, type OnboardingStatus } from "@/lib/cmo/onboard-status";
import type { CmoState } from "@/lib/cmo/state";

import { ConfirmBusiness, scanSite, type Scan } from "@/components/today/ConfirmBusiness";
import type { Business } from "@/lib/cmo/business";

import { SetupQuestions } from "./SetupQuestions";
import { SetupTour, TOUR_STEPS } from "./SetupTour";
import { icon, iconSm } from "@/components/shadcn/classes";
import { SCREEN_HOST } from "@/components/today/frame";
import { cn } from "@/lib/utils";

const POLL_MS = 2_000;

/**
 * Setup (S13; hard paywall, owner 2026-11-30): the website, the five lines to confirm
 * (2026-12-22), then the tour. Confirming writes the documents and the pillars, then the sample scan and the first drafts start at once (`lib/cmo/onboard.ts`). Setup shows each step as it ends
 * (read every 2 s) and asks three optional questions meanwhile; once the documents are written it moves to the tour
 * (Business, Post, Sales) while the scan and drafts keep running. A founder without a plan goes from the tour to the
 * paywall; one with a plan comes back here with `?again=1` (Set up again). A `?site=` from the landing starts at once.
 */
export function SetupScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const account = useShellAccount();
  const paid = account.plan === "starter" || account.plan === "creator" || (account.credits ?? 0) > 0;
  const again = params.get("again") === "1";
  // Where Setup starts is decided once, on load: the shell refreshes the account after mount, and a change then must
  // not send a founder away from the tour.
  const startedAs = useRef({ paid, again });
  const [docs, setDocs] = useState<CmoState | null>(null);
  const [status, setStatus] = useState<OnboardingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What the scan read, then what the founder confirmed: a run that fails comes back to it, corrections and all.
  const [scan, setScan] = useState<Scan | null>(null);
  // "form": the website step; "scanning" and "confirm": who they are, before anything is written; "working": a run this page started or found running; "tour": the documents exist.
  const [phase, setPhase] = useState<"loading" | "form" | "scanning" | "confirm" | "working" | "tour">("loading");
  const [tourStep, setTourStep] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [planSheet, setPlanSheet] = useState(false);
  // The run that was there before this page started one (a typo's failed run): until the new run shows up, the poll
  // must not read the old one's end as this one's.
  const previousRun = useRef<string | null>(null);
  // `?site=` from the landing starts reading once per page load, and only for an account that never onboarded: a reload
  // after a failed run shows the form instead of spending the one retry (`start_cmo_run` refuses a second running one).
  const autoStarted = useRef(false);
  // The founder confirmed on this page (not a run found running after a reload): there are lines to come back to.
  const confirmed = useRef(false);

  const read = useCallback(async () => {
    const next = await api<OnboardingStatus>("/cmo/onboarding");
    setStatus(next);
    return next;
  }, []);

  useEffect(() => {
    let alive = true;
    Promise.all([api<CmoState>("/cmo/documents"), read()])
      .then(([state, current]) => {
        if (!alive) return;
        setDocs(state);
        const started = DOCUMENT_KINDS.some((kind) => state.documents[kind]);
        if (current.run?.status === "running") setPhase("working");
        // With the documents written, a founder without a plan is on the tour (the layout keeps them here until it is
        // finished); one with a plan only when they asked to set up again.
        else if (started && (startedAs.current.again || !startedAs.current.paid)) setPhase("tour");
        else if (started) router.replace("/app");
        else setPhase("form");
      })
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : "Could not load your documents."));
    return () => {
      alive = false;
    };
  }, [read, router]);

  // While working: read the steps every 2 s, and start the tour once the documents are written.
  useEffect(() => {
    if (phase !== "working") return;
    let alive = true;
    const tick = async () => {
      try {
        const next = await read();
        if (!alive || (next.run && next.run.id === previousRun.current)) return;
        if (next.run?.status === "failed") {
          setSubmitError(next.run.error ?? "We could not build your plan. Try again in a minute.");
          setPhase(confirmed.current ? "confirm" : "form");
          return;
        }
        if (next.run?.status === "done") setPhase("tour");
      } catch {
        // A missed read is retried on the next tick.
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [phase, read]);

  const failed = (err: unknown, back: "form" | "confirm") => {
    if (isPlanRequired(err)) setPlanSheet(true);
    else setSubmitError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    setPhase(back);
  };

  async function start(site: string) {
    setSubmitError(null);
    setPhase("scanning");
    try {
      setScan(await scanSite(site));
      setPhase("confirm");
    } catch (err) {
      failed(err, "form");
    }
  }

  async function confirm(site: string, business: Business) {
    previousRun.current = status?.run?.id ?? null;
    confirmed.current = true;
    setScan({ site, business });
    setSubmitError(null);
    setPhase("working");
    try {
      // The request lasts as long as the documents take; the steps arrive meanwhile through the poll above.
      await api("/cmo/onboarding", jsonBody({ site, business }));
    } catch (err) {
      failed(err, "confirm");
    }
  }

  const steps = status ? setupSteps(status) : [];
  const site = params.get("site")?.trim().slice(0, 300) ?? "";

  useEffect(() => {
    if (phase !== "form" || !site || !status || status.run !== null || autoStarted.current) return;
    autoStarted.current = true;
    void start(site);
    // `start` is recreated each render; the ref is what keeps this to one call.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, site, status]);
  const doneCount = steps.filter((x) => x.state === "done").length;
  const scanStarted = status?.scan != null;
  const onTour = phase === "tour";
  const stepper = [
    { n: 1, label: "Website", cur: !onTour, done: onTour },
    ...TOUR_STEPS.map((step, i) => ({ n: i + 2, label: step.label, cur: onTour && tourStep === i, done: onTour && tourStep > i })),
  ];

  return (
    <>
      <header style={{ height: "56px", display: "flex", alignItems: "center", gap: "10px", padding: "0 24px", borderBottom: "1px solid var(--line)" }}>
        <span style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: "24px", height: "24px", borderRadius: "6px", background: "var(--text)", color: "var(--bg)", fontWeight: "700", fontSize: "13px" }}>F</span>
        <span style={{ fontWeight: "600" }}>Ferreto</span>
        <div style={{ flex: "1 1 auto" }}></div>
        <nav className="flex flex-wrap gap-1.5 [&>button]:inline-flex [&>button]:h-[30px] [&>button]:items-center [&>button]:gap-2 [&>button]:rounded-full [&>button]:border [&>button]:bg-card [&>button]:pr-2.5 [&>button]:pl-1.5 [&>button]:text-[13.5px] [&>button]:text-muted-foreground [&>button[aria-current=step]]:border-input [&>button[aria-current=step]]:text-foreground [&>button[aria-current=step]]:shadow-[0_0_0_1px_var(--line-2)] max-sm:flex-nowrap max-sm:[&>button:not([aria-current=step])]:gap-0 max-sm:[&>button:not([aria-current=step])]:px-1 max-sm:[&>button:not([aria-current=step])]:text-[0px]" aria-label="Setup steps">
          {stepper.map((x) => (
            <button key={x.n} type="button" aria-current={x.cur ? "step" : undefined} data-done={x.done ? "true" : "false"} tabIndex={-1}>
              <span className="inline-flex size-5 items-center justify-center rounded-full bg-muted text-xs font-semibold in-data-[done=true]:bg-success-wash in-data-[done=true]:text-success in-aria-[current=step]:bg-primary in-aria-[current=step]:text-primary-foreground">{x.done ? <Icon name="check" size={12} /> : x.n}</span>
              {x.label}
            </button>
          ))}
        </nav>
      </header>

      <div style={{ maxWidth: "1080px", margin: "0 auto", padding: "56px 24px 48px" }} data-testid="v2-setup">
        {params.get("paid") === "1" && (
          <p role="status" className="text-[12.5px] text-subtle" data-testid="setup-paid" style={{ marginBottom: "16px" }}>
            Payment received. Your plan turns on within a minute.
          </p>
        )}
        {params.get("paid") === "pending" && (
          <p role="status" className="text-[12.5px] text-subtle" data-testid="setup-paid-pending" style={{ marginBottom: "16px" }}>
            Your payment has not arrived yet. It usually takes under a minute after checkout.
          </p>
        )}
        {error ? <p className="text-[12.5px] text-subtle">{error}</p> : null}
        {phase === "loading" && !error ? <p className="text-[12.5px] text-subtle">Loading…</p> : null}
        {phase === "form" && docs ? <WebsiteStep initial={site || docs.site || docs.lastRun?.input.site || ""} error={submitError} onStart={(value) => void start(value)} /> : null}
        {phase === "scanning" ? <p role="status" className="text-[15px] text-muted-foreground" data-testid="setup-scanning">Reading your website…</p> : null}
        {phase === "confirm" && scan ? <ConfirmBusiness site={scan.site} initial={scan.business} error={submitError} onConfirm={(business) => void confirm(scan.site, business)} onCancel={() => { setSubmitError(null); setPhase("form"); }} /> : null}
        {onTour ? <SetupTour step={tourStep} onStep={setTourStep} paid={paid} /> : null}
        {phase === "working" ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "32px", alignItems: "flex-start" }}>
            <div style={{ flex: "1 1 420px", minWidth: "0" }}>
              <div className="text-[12.5px] text-subtle" style={{ marginBottom: "10px" }}>
                Step 1 of {TOUR_STEPS.length + 1}{status?.suggestedHandle ? ` · @${status.suggestedHandle}` : ""}
              </div>
              <h1>{scanStarted ? "Ferreto is drafting your first posts." : "Ferreto is planning your content."}</h1>
              <p className="mt-2 mb-0 max-w-[520px] text-[15px] leading-[1.55] text-muted-foreground">It reads what people ask in your field and plans posts that answer them. Nothing is posted: every draft waits for your approval.</p>
              {status ? (
                <div className={cn(SCREEN_HOST, "mt-6 rounded-lg border bg-card p-5")}>
                  <SetupQuestions status={status} />
                </div>
              ) : null}
            </div>
            <div className="rounded-lg border bg-card p-5" style={{ flex: "1 1 320px", maxWidth: "400px" }} data-testid="setup-progress">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "8px" }}>
                <span style={{ fontWeight: "600" }}>Your first run</span>
                <span className="text-[12.5px] text-subtle">
                  {doneCount} of {steps.length}
                </span>
              </div>
              <div aria-live="polite">
                {steps.map((step) => (
                  <div key={step.id} className="flex items-center gap-2.5 border-b py-[9px] last:border-0" data-state={step.state} data-testid="setup-step">
                    <span className={step.state === "done" ? "inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-success-wash text-success" : step.state === "running" ? "inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-wash text-primary" : "inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-subtle"}>
                      {step.state === "done" ? (
                        <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true" style={{ width: "12px", height: "12px" }}>
                          <path d="M20 6 9 17l-5-5" />
                        </svg>
                      ) : step.state === "running" ? (
                        <svg className="size-3.5 shrink-0 fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:1.75] origin-center animate-spin [animation-duration:1.2s]" viewBox="0 0 24 24" aria-hidden="true" style={{ width: "12px", height: "12px" }}>
                          <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                        </svg>
                      ) : step.state === "failed" ? (
                        "!"
                      ) : null}
                    </span>
                    <span style={{ flex: "1", color: step.state === "waiting" ? "var(--muted)" : undefined }}>{step.label}</span>
                    <span className="text-[12.5px] text-subtle">{step.state === "done" ? "done" : step.state === "running" ? (step.id === "scan" ? "looking" : "writing") : step.state === "failed" ? "did not finish" : "next"}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </div>
      <PlanSheet open={planSheet} onClose={() => setPlanSheet(false)} action="read your website again" />
    </>
  );
}

function WebsiteStep({ initial, error, onStart }: { initial: string; error: string | null; onStart: (site: string) => void }) {
  const [value, setValue] = useState(initial);

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "48px", alignItems: "flex-start" }}>
      <form
        style={{ flex: "1 1 420px", minWidth: "0" }}
        data-testid="cmo-onboarding"
        onSubmit={(event) => {
          event.preventDefault();
          if (value.trim()) onStart(value.trim());
        }}
      >
        <div className="text-[12.5px] text-subtle" style={{ marginBottom: "10px" }}>
          Step 1 of {TOUR_STEPS.length + 1}
        </div>
        <h1>Start with your website.</h1>
        <p className="mt-2 mb-0 max-w-[520px] text-[15px] leading-[1.55] text-muted-foreground">Ferreto reads it, then you check that it got you right.</p>
        <div style={{ marginTop: "28px", display: "flex", flexDirection: "column", gap: "10px", maxWidth: "520px" }}>
          <label htmlFor="setup-site" style={{ fontSize: "13.5px", fontWeight: "500" }}>
            Your website
          </label>
          <div className="flex h-12 items-center gap-2 rounded-[10px] border border-input bg-card pr-1.5 pl-3.5 [&>input]:h-11 [&>input]:min-w-0 [&>input]:flex-auto [&>input]:border-0 [&>input]:bg-transparent [&>input]:text-base [&>input]:text-foreground [&>input]:outline-none">
            <svg className={icon} viewBox="0 0 24 24" aria-hidden="true" style={{ color: "var(--subtle)" }}>
              <circle cx="12" cy="12" r="10" />
              <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
              <path d="M2 12h20" />
            </svg>
            <input id="setup-site" type="text" inputMode="url" placeholder="yourproduct.com" value={value} onChange={(e) => setValue(e.target.value)} />
            <button type="submit" className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-primary px-4 text-[14.5px] font-semibold text-primary-foreground no-underline hover:bg-[var(--accent-hover)] hover:text-primary-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-primary" disabled={!value.trim()}>
              Read my website
              <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            </button>
          </div>
          <span className="text-[12.5px] text-subtle">Public pages only.</span>
          {error ? <span className="text-[12.5px] text-subtle" role="alert" style={{ color: "var(--warn)" }}>{error}</span> : null}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "28px", color: "var(--muted)" }}>
          <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
          </svg>
          <span style={{ fontSize: "14px" }}>Nothing is posted. Every draft waits for your approval.</span>
        </div>
      </form>
      <div className="rounded-lg border bg-card p-5" style={{ flex: "1 1 340px", maxWidth: "420px" }}>
        <div style={{ fontWeight: "600", marginBottom: "12px" }}>What happens next</div>
        <div className="flex items-center gap-2.5 border-b py-[9px] last:border-0">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-subtle font-mono" style={{ fontSize: "12px" }}>1</span>
          <span style={{ flex: "1" }}>Ferreto reads the site and writes down what you sell. You check it and pick what to post.</span>
        </div>
        <div className="flex items-center gap-2.5 border-b py-[9px] last:border-0">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-subtle font-mono" style={{ fontSize: "12px" }}>2</span>
          <span style={{ flex: "1" }}>Meanwhile Sales looks for people describing the problem you solve, and Post drafts your first three posts.</span>
        </div>
        <div className="flex items-center gap-2.5 border-b py-[9px] last:border-0">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-subtle font-mono" style={{ fontSize: "12px" }}>3</span>
          <span style={{ flex: "1" }}>Then you see what it found. To open all of it, start a 3-day free trial: $0 today, cancel anytime before it ends.</span>
        </div>
      </div>
    </div>
  );
}
