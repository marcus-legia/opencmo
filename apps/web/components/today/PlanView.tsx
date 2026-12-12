"use client";

import { useEffect, useRef, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { useShellState } from "@/components/shell-v2/ShellState";
import { useScreen } from "@/components/screens/useScreen";
import { TEXT_PLATFORMS, connectedOnly, dayTargets, type PostingPlan } from "@/lib/cmo/posting-plan";
import type { CmoState, DocumentRow } from "@/lib/cmo/state";
import type { ScheduleScreen } from "@/lib/screens/schedule";

import { PageHeader } from "./PageHeader";
import { PostTabs } from "./PostTabs";
import { PostingPlanPanel } from "./PostingPlanPanel";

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
 * Post › Plan (owner, 2026-11-29): the one place that decides what Ferreto writes. How often (the posting plan, saved
 * as it changes), which days open from X News, and what to write about (the Post plan document's content plan). The
 * Calendar and the Feed only point here.
 */
export function PlanView({ embedded = false }: { embedded?: boolean } = {}) {
  const [state, reload] = useScreen("schedule");
  const { toast } = useShellState();
  const data = state.status === "ready" ? state.data : null;
  const live = state.status === "ready" && state.live.postingPlan;

  const [doc, setDoc] = useState<DocumentRow | null>(null);
  const [docFailed, setDocFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [days, setDays] = useState<Day[]>([]);
  const [contentPlan, setContentPlan] = useState("");
  // The two questions only the founder can answer (owner, 2026-12-11). They live here, not in onboarding: a founder
  // can come back to them any time, and the reminder in the shell points at this page.
  const [knows, setKnows] = useState("");
  const [number, setNumber] = useState("");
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
        setKnows(text(row?.body.founder_knows));
        setNumber(text(row?.body.founder_number));
        setLoaded(true);
      })
      .catch(() => alive && setDocFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  const savedDays = asDays(doc?.body.news_days);
  const savedPlan = typeof doc?.body.content_plan === "string" ? doc.body.content_plan : "";
  const changed =
    loaded &&
    (days.join() !== savedDays.join() ||
      contentPlan.trim() !== savedPlan.trim() ||
      knows.trim() !== text(doc?.body.founder_knows) ||
      number.trim() !== text(doc?.body.founder_number));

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
      const body = { ...latest, news_days: days, content_plan: contentPlan.trim(), founder_knows: knows.trim(), founder_number: number.trim() };
      const saved = await api<DocumentRow>("/cmo/documents/post_plan", jsonBody({ body }, "PUT"));
      setDoc(saved);
      setDays(asDays(saved.body.news_days));
      setContentPlan(typeof saved.body.content_plan === "string" ? saved.body.content_plan : "");
      setKnows(text(saved.body.founder_knows));
      setNumber(text(saved.body.founder_number));
      toast("Plan saved. The next drafts follow it.");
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

  return (
    <div className="ui-post pc pl-plan" data-testid="v2-plan">
      <main className="pc-main">
        {embedded ? null : <PostTabs current="plan" />}
        <PageHeader
          title="Plan"
          status={data ? <span data-testid="plan-summary">{cap(planSummary(data.postingPlan, data.accounts, savedDays))}</span> : state.status === "loading" ? "Loading your plan…" : null}
        />

        {data ? (
          <PostingPlanPanel initial={data.postingPlan} accounts={data.accounts} live={live} onSaved={reload} />
        ) : state.status === "error" ? (
          <p role="alert">Your posting plan could not be read. Reload the page to try again.</p>
        ) : null}

        <section aria-labelledby="plan-write" className="ui-card pp" data-testid="plan-write">
          <div className="pp-head">
            <div>
              <h2 id="plan-write">What to write</h2>
            </div>
          </div>

          {docFailed ? (
            <p role="alert">Your plan could not be read. Reload the page to try again.</p>
          ) : !loaded ? (
            <p className="ui-t-sm ui-muted">Loading…</p>
          ) : (
            <>
              <div role="group" aria-labelledby="plan-news-label" className="pl-days">
                <span id="plan-news-label" className="ui-label">
                  News days
                </span>
                <div className="ui-row" data-testid="plan-news-days">
                  {DAYS.map(([d, label]) => (
                    <button key={d} type="button" className="ui-chip" aria-pressed={days.includes(d)} onClick={() => toggle(d)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <section aria-labelledby="plan-yours" className="pl-yours" data-testid="plan-yours">
                <h3 id="plan-yours" className="ui-label">
                  What only you know
                </h3>
                <p className="ui-t-sm ui-muted">
                  Your website says what you sell. These say what you know, and they are what lets a post teach something instead of describing the
                  product. Until you answer the second one, no post states a number as yours.
                </p>
                <label className="pl-field">
                  <span className="ui-label">What do your customers usually get wrong?</span>
                  <textarea
                    className="ui-input"
                    rows={3}
                    maxLength={400}
                    value={knows}
                    onChange={(e) => setKnows(e.target.value)}
                    placeholder="They buy a list of 5,000 names and send the same email to all of them, then blame the copy."
                    data-testid="plan-knows"
                  />
                </label>
                <label className="pl-field">
                  <span className="ui-label">Is there a number you have measured yourself?</span>
                  <textarea
                    className="ui-input"
                    rows={2}
                    maxLength={200}
                    value={number}
                    onChange={(e) => setNumber(e.target.value)}
                    placeholder="About 1 in 12 of our cold emails gets a reply."
                    data-testid="plan-number"
                  />
                </label>
              </section>

              <label className="pl-field">
                <span className="ui-label">Content plan</span>
                <textarea
                  className="ui-input"
                  rows={6}
                  maxLength={4000}
                  value={contentPlan}
                  onChange={(e) => setContentPlan(e.target.value)}
                  placeholder="Week 1: why invoices get paid late. Week 2: our new reminder flow. Every Friday: one lesson from a customer call."
                  data-testid="plan-content"
                />
              </label>

              {error ? (
                <p role="alert" className="pp-error">
                  {error}
                </p>
              ) : null}
              <div className="ui-row pl-save">
                <button type="button" className="ui-btn ui-btn--primary" disabled={!changed || saving} onClick={() => void save()} data-testid="plan-save">
                  {saving ? "Saving…" : "Save"}
                </button>
                {changed ? <span className="ui-t-sm ui-muted">Not saved yet</span> : null}
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
