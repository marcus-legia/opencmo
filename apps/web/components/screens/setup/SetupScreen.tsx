"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { api, jsonBody } from "@/components/clipping/api";
import { useShellState } from "@/components/shell-v2/ShellState";
import { SiteBoard } from "@/components/outreach/WorkScene";
import { ConfirmBusiness, scanSite, type Scan } from "@/components/today/ConfirmBusiness";
import { Icon } from "@/components/icons";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { BUSINESS_FIELDS, siteHost, type Business } from "@/lib/cmo/business";
import { DOCUMENT_KINDS } from "@/lib/cmo/documents";
import type { OnboardingStatus } from "@/lib/cmo/onboard-status";
import type { CmoState } from "@/lib/cmo/state";
import { isPlanRequired } from "@/lib/plan-required";

const START_POLL_MS = 800;

type Phase = "loading" | "form" | "scanning" | "confirm" | "starting";

/**
 * Setup (owner, 2026-12-22): the website, then the five lines Ferreto read in it, then the Feed. No questions and no
 * tour: the moment the founder confirms, the run starts and the Feed opens, where its results arrive one by one
 * (`SetupProgress`). A `?site=` from the landing is read at once.
 */
export function SetupScreen() {
  const router = useRouter();
  const site = useSearchParams().get("site")?.trim().slice(0, 300) ?? "";
  const { addCredits } = useShellState();
  const [phase, setPhase] = useState<Phase>("loading");
  const [value, setValue] = useState(site);
  const [error, setError] = useState<string | null>(null);
  // What the scan read, then what the founder confirmed: a run that fails comes back to it, corrections and all.
  const [scan, setScan] = useState<Scan | null>(null);
  const previousRun = useRef<string | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    // Once: a second read would spend a second scan of the `?site=` website.
    if (loaded.current) return;
    loaded.current = true;
    Promise.all([api<CmoState>("/cmo/documents"), api<OnboardingStatus>("/cmo/onboarding")])
      .then(([state, { run }]) => {
        previousRun.current = run?.id ?? null;
        if (run?.status === "running" || DOCUMENT_KINDS.some((kind) => state.documents[kind])) return router.replace("/app");
        setValue(site || state.site || state.lastRun?.input.site || "");
        // Only for an account that never set up: a reload after a failed run shows why it failed, not a new attempt.
        if (site && !run) return void read(site);
        if (run?.status === "failed") setError(run.error);
        setPhase("form");
      })
      .catch((err: unknown) => {
        setError(message(err));
        setPhase("form");
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function failed(err: unknown, back: "form" | "confirm") {
    if (isPlanRequired(err)) addCredits("read another website");
    else setError(message(err));
    setPhase(back);
  }

  async function read(from: string) {
    setValue(from);
    setError(null);
    setPhase("scanning");
    try {
      setScan(await scanSite(from));
      setPhase("confirm");
    } catch (err) {
      failed(err, "form");
    }
  }

  async function confirm(from: string, business: Business) {
    setScan({ site: from, business });
    setError(null);
    setPhase("starting");
    // The request lasts as long as the documents take, so it is not waited for: the Feed opens as soon as the run
    // exists, and shows the rest.
    let refused: unknown = null;
    void api("/cmo/onboarding", jsonBody({ site: from, business })).catch((err: unknown) => (refused = err ?? new Error()));
    for (;;) {
      await new Promise((done) => setTimeout(done, START_POLL_MS));
      const run = await api<OnboardingStatus>("/cmo/onboarding").then((s) => s.run, () => null);
      if (run && run.id !== previousRun.current) {
        if (run.status !== "failed") return router.push("/app");
        previousRun.current = run.id;
        return failed(new Error(run.error ?? ""), "confirm");
      }
      if (refused) return failed(refused, "confirm");
    }
  }

  const host = siteHost(scan?.site ?? value);
  return (
    <div className="flex min-h-dvh flex-col bg-background" data-testid="v2-setup">
      <header className="flex h-14 flex-none items-center gap-2.5 px-6 max-sm:px-4">
        <span className="inline-flex size-6 items-center justify-center rounded-md bg-foreground text-[13px] font-bold text-background" aria-hidden="true">
          F
        </span>
        <span className="font-semibold">Ferreto</span>
      </header>
      <main className="flex flex-auto flex-col items-center px-6 pt-[14vh] pb-16 max-sm:px-4 max-sm:pt-10">
        <div className="w-full max-w-[560px]">
          {phase === "form" ? (
            <form
              className="flex flex-col gap-7"
              data-testid="cmo-onboarding"
              onSubmit={(event) => {
                event.preventDefault();
                if (value.trim()) void read(value.trim());
              }}
            >
              <div className="flex flex-col gap-3">
                <h1 className="m-0 text-4xl leading-[1.1] font-semibold tracking-tight text-balance max-sm:text-[32px]">Start with your website.</h1>
                <p className="m-0 text-base leading-relaxed text-muted-foreground">Ferreto reads it, you check that it got you right, and your first people and posts follow.</p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="setup-site">Your website</Label>
                <div className="flex gap-2 max-sm:flex-col">
                  <Input id="setup-site" type="text" inputMode="url" autoComplete="url" placeholder="yourbusiness.com" className="h-12 bg-card px-4 text-base md:text-base" value={value} onChange={(event) => setValue(event.target.value)} autoFocus />
                  <Button type="submit" size="lg" className="h-12 px-6 text-base" disabled={!value.trim()}>
                    Read my website
                  </Button>
                </div>
                {error ? (
                  <p role="alert" className="m-0 text-sm text-destructive">
                    {error}
                  </p>
                ) : null}
              </div>
              <p className="m-0 flex items-center gap-2 text-sm text-muted-foreground">
                <Icon name="check" size={14} /> Public pages only. Nothing is sent or posted without you.
              </p>
            </form>
          ) : null}
          {phase === "scanning" ? <Reading host={host} /> : null}
          {phase === "confirm" && scan ? (
            <ConfirmBusiness
              site={scan.site}
              initial={scan.business}
              error={error}
              onConfirm={(business) => void confirm(scan.site, business)}
              onCancel={() => {
                setError(null);
                setPhase("form");
              }}
            />
          ) : null}
          {phase === "starting" ? (
            <p role="status" className="m-0 text-center text-base text-muted-foreground">
              Opening your feed…
            </p>
          ) : null}
        </div>
      </main>
    </div>
  );
}

const message = (err: unknown): string => (err instanceof Error && err.message ? err.message : "Something went wrong. Please try again.");

/** The confirm card before its lines are known, so the page does not jump when they arrive. */
function Reading({ host }: { host: string }) {
  return (
    <Card className="gap-4 p-5" data-testid="setup-scanning">
      <div role="status">
        <p className="m-0 text-lg font-semibold">Reading your website…</p>
        <p className="m-0 mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{host}</p>
      </div>
      {/* One request with no steps of its own, so the picture claims none: the website, being read. */}
      <div className="h-56 [perspective:1000px] max-sm:h-48" aria-hidden="true">
        <div className="h-full animate-board-in">
          <div className="h-full animate-board-sway overflow-hidden rounded-lg border bg-card shadow-lg">
            <SiteBoard host={host} busy />
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-1" aria-hidden="true">
        {BUSINESS_FIELDS.map((f, i) => (
          <div key={f.key} className="grid grid-cols-[108px_minmax(0,1fr)] items-center gap-2 max-sm:grid-cols-1 max-sm:gap-0.5">
            <span className="text-sm font-medium text-muted-foreground">{f.label}</span>
            <span className="h-10 animate-pulse rounded-md bg-muted motion-reduce:animate-none" style={{ animationDelay: `${i * 120}ms` }} />
          </div>
        ))}
      </div>
    </Card>
  );
}
