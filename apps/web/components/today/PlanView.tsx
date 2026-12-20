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
import { chip, fieldLabel, surface } from "@/components/shadcn/classes";
import { inputClassName } from "@/components/shadcn/input";
import { textareaClassName } from "@/components/shadcn/textarea";
import { cn } from "@/lib/utils";

const DAYS = [
  ["mon", "Mon"],
  ["tue", "Tue"],
  ["wed", "Wed"],
  ["thu", "Thu"],
  ["fri", "Fri"],
  ["sat", "Sat"],
  ["sun", "Sun"],
] as const;
type Day = (typeof DAYS)[number][0];

const TEXT_LABEL: Record<(typeof TEXT_PLATFORMS)[number], string> = { x: "X", threads: "Threads", linkedin: "LinkedIn", facebook: "Facebook Page" };
const listOf = (names: string[]) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const asDays = (v: unknown): Day[] => (Array.isArray(v) ? DAYS.map(([d]) => d).filter((d) => v.includes(d)) : []);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** One pillar as this page edits it. Every other field of the stored pillar is left alone on save. */
type Pillar = { name: string; promise: string; evidence: string[] };

/** The pillars of a Post plan document, defensively: a founder can edit this body by hand. */
function readPillars(value: unknown): Pillar[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const pillar = row as Record<string, unknown>;
    const name = text(pillar.name);
    if (!name) return [];
    return [{ name, promise: text(pillar.promise), evidence: (Array.isArray(pillar.evidence) ? pillar.evidence : []).map(text).filter(Boolean) }];
  });
}

/** The plan in one line, from what really runs: only platforms with an account get posts (`connectedOnly`). */
export function planSummary(plan: PostingPlan, accounts: ScheduleScreen["accounts"], days?: Day[]): string {
  const on = TEXT_PLATFORMS.filter((id) => accounts.some((a) => a.platform === id && a.status === "connected"));
  const running = connectedOnly(plan, on);
  const n = dayTargets(running).length;
  if (!n) return "nothing is written until a platform is connected";
  const where = listOf(TEXT_PLATFORMS.filter((id) => running.text[id] > 0).map((id) => TEXT_LABEL[id]));
  const posts = `${n} ${n === 1 ? "post" : "posts"} a day on ${where}`;
  if (!days) return posts;
  const news = days.length === 7 ? "news every day" : days.length ? `news on ${listOf(DAYS.filter(([d]) => days.includes(d)).map(([, l]) => l))}` : "news when it fits";
  return `${posts} · ${news}`;
}

/**
 * The Post plan (owner, 2026-11-29; moved in with the business documents 2026-12-19). How often (the posting plan, saved
 * as it changes), which days open from X News, and what to write about (the Post plan document's content plan). The
 * Calendar and the Feed only point here.
 */
export function PlanView({ embedded = false, cadence = true }: { embedded?: boolean; cadence?: boolean } = {}) {
  const [state, reload] = useScreen("schedule");
  const { toast } = useShellState();
  const data = state.status === "ready" ? state.data : null;
  const live = state.status === "ready" && state.live.postingPlan;

  const [doc, setDoc] = useState<DocumentRow | null>(null);
  // What Ferreto read from the website, shown beside the plan so the founder can see what it was written from.
  const [read, setRead] = useState<{ oneLiner: string; audience: string; icp: string }>({ oneLiner: "", audience: "", icp: "" });
  const [docFailed, setDocFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [days, setDays] = useState<Day[]>([]);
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
        setDays(asDays(row?.body.news_days));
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
  }, []);

  const savedDays = asDays(doc?.body.news_days);
  const savedPlan = typeof doc?.body.content_plan === "string" ? doc.body.content_plan : "";
  const savedPillars = readPillars(doc?.body.pillars);
  const changed =
    loaded &&
    (days.join() !== savedDays.join() || contentPlan.trim() !== savedPlan.trim() || JSON.stringify(pillars) !== JSON.stringify(savedPillars));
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
      // before them put the old pillars back. Only the four fields this page owns are ours to set.
      const latest = await api<CmoState>("/cmo/documents")
        .then((s) => s.documents.post_plan?.body ?? doc?.body ?? {})
        .catch(() => doc?.body ?? {});
      // The pillars keep every field the founder does not edit here (proof, formats, sources, the product mark).
      const edited = (Array.isArray(latest.pillars) ? latest.pillars : []) as Record<string, unknown>[];
      const body = {
        ...latest,
        news_days: days,
        content_plan: contentPlan.trim(),
        // A person looked at this plan: what stops the reminder, whether they changed anything or not.
        reviewed_at: new Date().toISOString(),
        pillars: pillars.map((pillar, i) => ({ ...(edited[i] ?? {}), name: pillar.name, promise: pillar.promise, evidence: pillar.evidence })),
      };
      const saved = await api<DocumentRow>("/cmo/documents/post_plan", jsonBody({ body }, "PUT"));
      setDoc(saved);
      setDays(asDays(saved.body.news_days));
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

  const toggle = (d: Day) => setDays((was) => DAYS.map(([x]) => x).filter((x) => (x === d ? !was.includes(d) : was.includes(x))));

  const Frame = cadence ? "main" : "div";
  return (
    <div className="flex min-h-full max-[1000px]:flex-wrap text-sm leading-normal text-foreground [&_:is(h1,h2,h3)]:[font-family:inherit] [&_p]:m-0 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text [&_:is(p,li,span)>a:where(:not([class]))]:underline-offset-2 flex min-h-full max-[1000px]:flex-wrap text-sm leading-normal text-foreground [&_:is(h1,h2,h3)]:[font-family:inherit] [&_p]:m-0 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text [&_:is(p,li,span)>a:where(:not([class]))]:underline-offset-2" data-testid="v2-plan">
      <Frame className="flex min-w-0 flex-auto flex-col gap-4 px-6 pt-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8 max-w-[760px]">
        <PageHeader
          title={cadence ? "Plan" : "What to write"}
          level={cadence ? "h1" : "h2"}
          status={data ? <span data-testid="plan-summary">{cap(planSummary(data.postingPlan, data.accounts, savedDays))}</span> : state.status === "loading" ? "Loading your plan…" : null}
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
              <div role="group" aria-labelledby="plan-news-label" className="flex flex-col gap-1.5 [&>span]:m-0 [&>span]:text-foreground [&>div]:mt-1 [&>div]:gap-1.5 [&_button]:min-w-[46px] [&_button]:justify-center">
                <span id="plan-news-label" className={fieldLabel}>
                  News days
                </span>
                <div className="flex min-w-0 flex-wrap items-center gap-2" data-testid="plan-news-days">
                  {DAYS.map(([d, label]) => (
                    <button key={d} type="button" className={chip} aria-pressed={days.includes(d)} onClick={() => toggle(d)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>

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
                  Each post takes one of these lines and teaches it. Correct anything that is wrong, and add what only you know: a post can state
                  these as fact.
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
                    </div>
                  ))
                ) : (
                  <p className="text-sm leading-normal text-muted-foreground">No subjects yet. Read your website on the Business page and Ferreto writes them.</p>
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
