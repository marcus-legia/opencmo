"use client";

import { useEffect, useState } from "react";

import { OfferCard } from "@/components/billing/OfferCard";
import { api, jsonBody } from "@/components/clipping/api";
import { DeleteAccount } from "@/components/screens/settings/DeleteAccount";
import { createClient } from "@/lib/supabase/client";
import type { PaywallData } from "@/lib/paywall";
import type { PlanOffer } from "@/lib/plan-offer";
import { SUPPORT_EMAIL } from "@/lib/site";

const POLL_MS = 3_000;
const TRIAL_DAYS = 3;

const PLATFORM: Record<string, string> = { reddit: "Reddit", hn: "Hacker News", facebook: "Facebook group", threads: "Threads", x: "X", linkedin: "LinkedIn" };

/**
 * The hard paywall (owner, 2026-11-30): after the setup tour, a founder without a plan sees what Ferreto found for
 * them, most of it locked, and starts a 3-day trial to open it. Every page of the app shows this until the plan is
 * on (the layout decides). Back from Creem (`?paid=1`), it waits for the webhook and reloads into the app.
 */
export function PaywallScreen({ email }: { email: string | null }) {
  const [data, setData] = useState<PaywallData | null>(null);
  const [plans, setPlans] = useState<PlanOffer[] | null>(null);
  const [failed, setFailed] = useState(false);
  // Bumped to read the paywall again (after "Look again" starts a scan).
  const [version, setVersion] = useState(0);
  const [retry, setRetry] = useState<"idle" | "busy" | "refused">("idle");
  // Read after mount: the server render cannot see the query, and a different first render would not hydrate.
  const [paying, setPaying] = useState(false);
  useEffect(() => {
    setPaying(new URLSearchParams(window.location.search).get("paid") === "1");
  }, []);

  // The scan may still run when the tour ends: read again until it is done.
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const read = () =>
      api<PaywallData>("/paywall")
        .then((next) => {
          if (!alive) return;
          setData(next);
          if (next.scan === "running") timer = window.setTimeout(read, POLL_MS);
        })
        .catch(() => alive && setFailed(true));
    void read();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [version]);

  useEffect(() => {
    let alive = true;
    api<{ plans: PlanOffer[] }>("/billing/plans")
      .then((r) => alive && setPlans(r.plans))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  // The sample scan found no one: one more look, free, the way the scan allows it.
  async function lookAgain() {
    setRetry("busy");
    try {
      await api("/cmo/runs", jsonBody({ kind: "sales_scan" }));
      setRetry("idle");
      setVersion((v) => v + 1);
    } catch {
      setRetry("refused");
    }
  }

  // Back from checkout: the plan turns on when Creem's webhook lands, usually within a minute.
  useEffect(() => {
    if (!paying) return;
    const supabase = createClient();
    const timer = window.setInterval(() => {
      void supabase
        .from("profiles")
        .select("plan, credit_balance")
        .maybeSingle<{ plan: string; credit_balance: number }>()
        .then(({ data: row }) => {
          if (row && (row.plan === "starter" || row.plan === "creator" || row.credit_balance > 0)) window.location.assign("/app?connect=1");
        });
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [paying]);

  const monthly = plans?.find((p) => p.interval === "month");
  const annual = plans?.find((p) => p.interval !== "month");
  const ends = new Date(Date.now() + TRIAL_DAYS * 86_400_000).toLocaleDateString("en-US", { month: "long", day: "numeric" });
  const people = data?.people;
  const locked = people ? Math.max(0, people.total - people.shown.length) : 0;

  return (
    <div className="k pwl" data-testid="paywall">
      <header className="pwl-head">
        <span className="pwl-logo" aria-hidden="true">F</span>
        <span style={{ fontWeight: 600 }}>Ferreto</span>
        <div style={{ flex: "1 1 auto" }} />
        <form action="/auth/signout" method="post">
          <button type="submit" className="ui-btn ui-btn--ghost ui-btn--sm">Sign out</button>
        </form>
      </header>

      <main className="pwl-main">
        {paying ? (
          <p role="status" className="pwl-paying" data-testid="paywall-paying">
            Starting your trial. This takes under a minute.
          </p>
        ) : null}

        <section className="pwl-found" aria-labelledby="pw-title">
          <h1 id="pw-title" className="pwl-title">
            {!data
              ? "Loading what Ferreto found…"
              : data.scan === "running"
                ? "Ferreto is still looking for people…"
                : people && people.total > 0
                  ? `We found ${people.total} ${people.total === 1 ? "person" : "people"} asking for what you built.`
                  : "Your first posts are ready."}
          </h1>

          {data?.retry && !locked && !people?.shown.length ? (
            <div className="ui-card pwl-person" data-testid="paywall-retry">
              <p>No one asked in the last 30 days in the places Ferreto read. It can look once more.</p>
              {retry === "refused" ? (
                <p className="ui-t-sm ui-muted" role="status">It could not look again now. Start the trial to keep looking.</p>
              ) : (
                <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" disabled={retry === "busy"} onClick={() => void lookAgain()}>
                  {retry === "busy" ? "Starting…" : "Look again"}
                </button>
              )}
            </div>
          ) : null}
          {people?.shown.map((p, i) => (
            <article key={i} className="ui-card pwl-person" data-testid="paywall-person">
              <p className="ui-t-sm ui-muted">
                {PLATFORM[p.platform] ?? p.platform}
                {p.community ? ` · ${p.community}` : ""}
              </p>
              <p>{p.summary}</p>
              {p.quote ? <blockquote>“{p.quote}”</blockquote> : null}
            </article>
          ))}
          {locked > 0 ? (
            <article className="ui-card pwl-person pwl-locked" data-testid="paywall-locked-people" aria-label={`${locked} more people, locked`}>
              <p>
                {locked} more {locked === 1 ? "person" : "people"}, with a reply drafted for each.
              </p>
            </article>
          ) : null}

          {data?.posts.length ? <h2 className="pwl-sub">Your first posts</h2> : null}
          {data?.posts.map((post, i) => (
            <article key={i} className={`ui-card pwl-post${post.locked ? " pwl-locked" : ""}`} data-testid={post.locked ? "paywall-post-locked" : "paywall-post"}>
              <p className="ui-t-sm ui-muted">{PLATFORM[post.platform.toLowerCase()] ?? post.platform}</p>
              <p style={{ whiteSpace: "pre-wrap" }}>{post.text}</p>
            </article>
          ))}
        </section>

        <aside className="pwl-offer">
          {monthly || annual ? (
            <OfferCard
              monthly={monthly}
              prepaid={annual}
              label={`Start ${TRIAL_DAYS}-day free trial`}
              testId={(slug) => `paywall-${slug}`}
              fineprint={(plan) =>
                `$0 today. On ${ends} you pay $${plan.billedPrice} ${plan.interval === "quarter" ? "for 3 months" : plan.interval === "year" ? "for the year" : "for the month"}; cancel before then and you pay nothing. Nothing is ever posted for you.`
              }
            />
          ) : failed || plans?.length === 0 ? (
            <p role="alert">
              The plans could not be loaded. Reload the page, or write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
            </p>
          ) : (
            <p className="meta">Loading plans…</p>
          )}
          <details className="pwl-delete">
            <summary>Delete my account</summary>
            <DeleteAccount email={email} paid={false} />
          </details>
        </aside>
      </main>
    </div>
  );
}
