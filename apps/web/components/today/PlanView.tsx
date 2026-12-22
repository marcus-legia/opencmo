"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { useShellState } from "@/components/shell-v2/ShellState";
import { useScreen } from "@/components/screens/useScreen";
import { TEXT_PLATFORMS, connectedOnly, dayTargets, type PostingPlan } from "@/lib/cmo/posting-plan";
import type { CmoState, DocumentRow } from "@/lib/cmo/state";
import type { ScheduleScreen } from "@/lib/screens/schedule";

import { PageHeader } from "./PageHeader";
import { PostingPlanPanel } from "./PostingPlanPanel";

import { buttonVariants } from "@/components/shadcn/button";
import { fieldLabel, surface } from "@/components/shadcn/classes";
import { inputClassName } from "@/components/shadcn/input";
import { textareaClassName } from "@/components/shadcn/textarea";
import { cn } from "@/lib/utils";

const TEXT_LABEL: Record<(typeof TEXT_PLATFORMS)[number], string> = { x: "X", threads: "Threads", linkedin: "LinkedIn", facebook: "Facebook Page" };
const listOf = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** One pillar as this page edits it. Every other field of the stored pillar is left alone on save. */
type Pillar = { name: string; promise: string; evidence: string[]; quotes: string[]; sources: string[] };

/** The pillars of a Post plan document, defensively: a founder can edit this body by hand. */
function readPillars(value: unknown): Pillar[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const pillar = row as Record<string, unknown>;
    const name = text(pillar.name);
    if (!name) return [];
    const lines = (value: unknown) => (Array.isArray(value) ? value : []).map(text).filter(Boolean);
    return [{ name, promise: text(pillar.promise), evidence: lines(pillar.evidence), quotes: lines(pillar.quotes), sources: lines(pillar.sources).filter((url) => url.startsWith("https://")) }];
  });
}

/** The plan in one line, from what really runs: only platforms with an account get posts (`connectedOnly`). */
export function planSummary(plan: PostingPlan, accounts: ScheduleScreen["accounts"]): string {
  const on = TEXT_PLATFORMS.filter((id) => accounts.some((a) => a.platform === id && a.status === "connected"));
  const running = connectedOnly(plan, on);
  const n = dayTargets(running).length;
  if (!n) return "nothing is written until a platform is connected";
  const where = listOf(TEXT_PLATFORMS.filter((id) => running.text[id] > 0).map((id) => TEXT_LABEL[id]));
  return `${n} ${n === 1 ? "post" : "posts"} a day on ${where}`;
}

/**
 * The Post plan (owner, 2026-11-29; moved in with the business documents 2026-12-19). How often (the posting plan, saved
 * as it changes) and what to write about (the Post plan document's content plan). The
 * Calendar and the Feed only point here. `version`: raised when something else wrote the document, to read it again.
 */
export function PlanView({ embedded = false, cadence = true, version = 0 }: { embedded?: boolean; cadence?: boolean; version?: number } = {}) {
  const [state, reload] = useScreen("schedule");
  const { toast } = useShellState();
  const data = state.status === "ready" ? state.data : null;
  const live = state.status === "ready" && state.live.postingPlan;

  const [doc, setDoc] = useState<DocumentRow | null>(null);
  // What Ferreto read from the website, shown beside the plan so the founder can see what it was written from.
  const [read, setRead] = useState<{ oneLiner: string; audience: string; icp: string }>({ oneLiner: "", audience: "", icp: "" });
  const [docFailed, setDocFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [contentPlan, setContentPlan] = useState("");
  // The two questions only the founder can answer (owner, 2026-12-11). They live here, not in onboarding: a founder
  // can come back to them any time, and the reminder in the shell points at this page.
  // The pillars as the founder is editing them: the subject, what the reader gets, and the lines a post may state.
  const [pillars, setPillars] = useState<Pillar[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<CmoState>("/cmo/documents")
      .then((s) => {
        if (!alive) return;
        const row = s.documents.post_plan ?? null;
        setDoc(row);
        setContentPlan(typeof row?.body.content_plan === "string" ? row.body.content_plan : "");
        setPillars(readPillars(row?.body.pillars));
        setRead({
          oneLiner: text(s.documents.product?.body.one_liner),
          audience: text(s.documents.product?.body.audience),
          icp: text(s.documents.strategy?.body.icp),
        });
        setLoaded(true);
      })
      .catch(() => alive && setDocFailed(true));
    return () => {
      alive = false;
    };
  }, [version]);

  const savedPlan = typeof doc?.body.content_plan === "string" ? doc.body.content_plan : "";
  const savedPillars = readPillars(doc?.body.pillars);
  const changed =
    loaded &&
    (contentPlan.trim() !== savedPlan.trim() || JSON.stringify(pillars) !== JSON.stringify(savedPillars));
  // Ferreto wrote this plan from the website and nobody has said whether it is right yet. The mark is this page's
  // own: `created_by` reads as the founder's on every account, because onboarding's last step writes the document
  // through their session (production, 2026-12-13).
  const unreviewed = loaded && pillars.length > 0 && !text(doc?.body.reviewed_at);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      // The whole document is one version, so a save writes every field back. Read it again first: onboarding and the
      // pillar research rewrite this document while the page is open, and on 2026-12-12 a save from a page loaded
      // before them put the old pillars back. Only the three fields this page owns are ours to set.
      const latest = await api<CmoState>("/cmo/documents")
        .then((s) => s.documents.post_plan?.body ?? doc?.body ?? {})
        .catch(() => doc?.body ?? {});
      // The pillars keep every field the founder does not edit here (proof, formats, sources, the product mark).
      // By the name they were loaded with, never by position: a plan written meanwhile holds other pillars.
      const stored = (Array.isArray(latest.pillars) ? latest.pillars : []) as Record<string, unknown>[];
      const storedAs = (i: number) => stored.find((row) => text(row?.name) === savedPillars[i]?.name) ?? { quotes: pillars[i]!.quotes, sources: pillars[i]!.sources };
      const body = {
        ...latest,
        content_plan: contentPlan.trim(),
        // A person looked at this plan: what stops the reminder, whether they changed anything or not.
        reviewed_at: new Date().toISOString(),
        pillars: pillars.map((pillar, i) => ({ ...storedAs(i), name: pillar.name, promise: pillar.promise, evidence: pillar.evidence })),
      };
      const saved = await api<DocumentRow>("/cmo/documents/post_plan", jsonBody({ body }, "PUT"));
      setDoc(saved);
      setContentPlan(typeof saved.body.content_plan === "string" ? saved.body.content_plan : "");
      setPillars(readPillars(saved.body.pillars));
      toast(unreviewed ? "Thanks. Your posts follow this plan." : "Plan saved. The next drafts follow it.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save your plan. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  // On the setup tour (owner, 2026-11-30) the tour's Next leaves the page: a change not saved yet is saved on the way out.
  const pending = useRef<(() => void) | null>(null);
  pending.current = embedded && changed && !saving ? () => void save() : null;
  useEffect(() => () => pending.current?.(), []);

  const Frame = cadence ? "main" : "div";
  return (
    <div className="flex min-h-full max-[1000px]:flex-wrap text-sm leading-normal text-foreground [&_:is(h1,h2,h3)]:[font-family:inherit] [&_p]:m-0 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text [&_:is(p,li,span)>a:where(:not([class]))]:underline-offset-2 flex min-h-full max-[1000px]:flex-wrap text-sm leading-normal text-foreground [&_:is(h1,h2,h3)]:[font-family:inherit] [&_p]:m-0 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text [&_:is(p,li,span)>a:where(:not([class]))]:underline-offset-2" data-testid="v2-plan">
      <Frame className="flex min-w-0 flex-auto flex-col gap-4 px-6 pt-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8 max-w-[760px]">
        <PageHeader
          title={cadence ? "Plan" : "What to write"}
          level={cadence ? "h1" : "h2"}
          status={data ? <span data-testid="plan-summary">{cap(planSummary(data.postingPlan, data.accounts))}</span> : state.status === "loading" ? "Loading your plan…" : null}
        />

        {cadence && data ? (
          <PostingPlanPanel initial={data.postingPlan} accounts={data.accounts} live={live} onSaved={reload} />
        ) : cadence && state.status === "error" ? (
          <p role="alert">Your posting plan could not be read. Reload the page to try again.</p>
        ) : null}

        <section aria-labelledby="plan-write" className={cn(surface, "m-0 flex flex-col gap-4")} data-testid="plan-write">
          <div className="flex flex-wrap items-start justify-between gap-3 [&_h2]:m-0 [&_h2]:text-[15.5px] [&_h2]:font-semibold [&_p]:mt-0.5 [&_p]:text-sm [&_p]:text-muted-foreground">
            <div>
              <h2 id="plan-write">What to write</h2>
            </div>
          </div>

          {docFailed ? (
            <p role="alert">Your plan could not be read. Reload the page to try again.</p>
          ) : !loaded ? (
            <p className="text-sm leading-normal text-muted-foreground">Loading…</p>
          ) : (
            <>
              <section aria-labelledby="plan-yours" className="flex flex-col gap-3 rounded-md border bg-muted p-4 [&>h3]:m-0 [&>h3]:text-foreground [&>p]:m-0" data-testid="plan-yours">
                <h3 id="plan-yours" className={fieldLabel}>
                  What Ferreto read from your site
                </h3>
                {read.oneLiner || read.audience || read.icp ? (
                  <ul className="m-0 flex flex-col gap-0.5 pl-[18px] text-foreground">
                    {read.oneLiner ? <li>{read.oneLiner}</li> : null}
                    {read.audience ? <li>Who buys it: {read.audience}</li> : null}
                    {read.icp ? <li>Who to write for: {read.icp}</li> : null}
                  </ul>
                ) : (
                  <p className="text-sm leading-normal text-muted-foreground">Nothing read from your site yet.</p>
                )}
                <p className="text-sm leading-normal text-muted-foreground">
                  Change any of this on your <Link href="/app/business">Business</Link> page.
                </p>

                <h3 className={fieldLabel}>What it would write about</h3>
                <p className="text-sm leading-normal text-muted-foreground">
                  Each post teaches one line. Fix what is wrong and add what you know: posts state these as fact.
                </p>
                {pillars.length ? (
                  pillars.map((pillar, i) => (
                    <div key={i} className="flex flex-col gap-2 rounded-sm border bg-card p-3" data-testid="plan-pillar">
                      <label className="flex flex-col gap-1.5 [&>span]:m-0 [&>span]:text-foreground [&_textarea]:mt-1 [&_textarea]:resize-y">
                        <span className={fieldLabel}>Subject</span>
                        <input
                          className={inputClassName}
                          type="text"
                          maxLength={200}
                          value={pillar.name}
                          onChange={(e) => setPillars((was) => was.map((p, at) => (at === i ? { ...p, name: e.target.value } : p)))}
                        />
                      </label>
                      <label className="flex flex-col gap-1.5 [&>span]:m-0 [&>span]:text-foreground [&_textarea]:mt-1 [&_textarea]:resize-y">
                        <span className={fieldLabel}>What the reader gets</span>
                        <input
                          className={inputClassName}
                          type="text"
                          maxLength={200}
                          value={pillar.promise}
                          onChange={(e) => setPillars((was) => was.map((p, at) => (at === i ? { ...p, promise: e.target.value } : p)))}
                        />
                      </label>
                      <label className="flex flex-col gap-1.5 [&>span]:m-0 [&>span]:text-foreground [&_textarea]:mt-1 [&_textarea]:resize-y">
                        <span className={fieldLabel}>What a post may say, one per line</span>
                        <textarea
                          className={textareaClassName}
                          rows={Math.min(6, Math.max(2, pillar.evidence.length + 1))}
                          value={pillar.evidence.join("\n")}
                          onChange={(e) =>
                            setPillars((was) => was.map((p, at) => (at === i ? { ...p, evidence: e.target.value.split("\n") } : p)))
                          }
                        />
                      </label>
                      {pillar.quotes.length || pillar.sources.length ? (
                        <details className="text-sm text-muted-foreground" data-testid="plan-pillar-sources">
                          <summary className="cursor-pointer">Where this comes from</summary>
                          <ul className="m-0 mt-1.5 flex flex-col gap-1 pl-[18px] [overflow-wrap:anywhere]">
                            {pillar.quotes.map((quote) => (
                              <li key={quote}>{quote}</li>
                            ))}
                            {pillar.sources.map((url) => (
                              <li key={url}>
                                <a href={url} target="_blank" rel="noopener noreferrer nofollow">
                                  {url.split("/")[2]?.replace(/^www\./, "")}
                                </a>
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                    </div>
                  ))
                ) : (
                  <p className="text-sm leading-normal text-muted-foreground">Nothing to teach yet. Read your website again on the Business page, or write the content plan below.</p>
                )}
              </section>

              <label className="flex flex-col gap-1.5 [&>span]:m-0 [&>span]:text-foreground [&_textarea]:mt-1 [&_textarea]:resize-y">
                <span className={fieldLabel}>Content plan</span>
                <textarea
                  className={textareaClassName}
                  rows={6}
                  maxLength={4000}
                  value={contentPlan}
                  onChange={(e) => setContentPlan(e.target.value)}
                  placeholder="Week 1: why invoices get paid late. Week 2: our new reminder flow. Every Friday: one lesson from a customer call."
                  data-testid="plan-content"
                />
              </label>

              {error ? (
                <p role="alert" className="text-[13px] text-destructive">
                  {error}
                </p>
              ) : null}
              <div className="flex min-w-0 flex-wrap items-center gap-2 items-center gap-3">
                <button
                  type="button"
                  className={buttonVariants({ variant: "default" })}
                  disabled={(!changed && !unreviewed) || saving}
                  onClick={() => void save()}
                  data-testid="plan-save"
                >
                  {saving ? "Saving…" : unreviewed && !changed ? "Looks right" : "Save"}
                </button>
                {changed ? <span className="text-sm leading-normal text-muted-foreground">Not saved yet</span> : null}
                {unreviewed && !changed ? <span className="text-sm leading-normal text-muted-foreground">Ferreto wrote this from your site. Nobody has checked it yet.</span> : null}
              </div>
            </>
          )}
        </section>
      </Frame>
    </div>
  );
}
