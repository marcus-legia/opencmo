"use client";

import { useEffect, useState } from "react";

import { Icon } from "@/components/icons";
import { OfferCard } from "@/components/billing/OfferCard";
import { api, jsonBody } from "@/components/clipping/api";
import { DeleteAccount } from "@/components/screens/settings/DeleteAccount";
import { createClient } from "@/lib/supabase/client";
import type { PaywallData, PaywallEmail } from "@/lib/paywall";
import type { PlanOffer } from "@/lib/plan-offer";
import { SUPPORT_EMAIL } from "@/lib/site";

import { buttonVariants } from "@/components/shadcn/button";
import { surface } from "@/components/shadcn/classes";
import { cn } from "@/lib/utils";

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
          if (next.scan === "running" || next.email?.running) timer = window.setTimeout(read, POLL_MS);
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
    <div className="k min-h-screen bg-background text-foreground" data-testid="paywall">
      <header className="flex h-14 items-center gap-2.5 border-b px-6">
        <span className="inline-flex size-6 items-center justify-center rounded-md bg-foreground text-[13px] font-bold text-background" aria-hidden="true">F</span>
        <span style={{ fontWeight: 600 }}>Ferreto</span>
        <div style={{ flex: "1 1 auto" }} />
        <form action="/auth/signout" method="post">
          <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>Sign out</button>
        </form>
      </header>

      <main className="mx-auto flex max-w-[1080px] flex-wrap items-start gap-8 px-6 pt-10 pb-12 max-sm:px-4 max-sm:pt-6 max-sm:pb-10">
        {paying ? (
          <p role="status" className="m-0 flex-[1_1_100%]" data-testid="paywall-paying">
            Starting your trial. This takes under a minute.
          </p>
        ) : null}

        <section className="grid min-w-0 flex-[1_1_420px] gap-3" aria-labelledby="pw-title">
          <h1 id="pw-title" className="m-0 mb-1 text-2xl leading-tight font-semibold tracking-[-0.01em]">
            {!data
              ? "Loading what Ferreto found…"
              : data.scan === "running"
                ? "Ferreto is still looking for people…"
                : people && people.total > 0
                  ? `We found ${people.total} ${people.total === 1 ? "person" : "people"} asking for what you built.`
                  : data.email?.shown
                    ? "Your first email is ready."
                    : "Your first posts are ready."}
          </h1>

          {data?.email ? <EmailLook email={data.email} /> : null}

          {data?.email && people?.shown.length ? <h2 className="m-0 mt-4 text-base font-semibold">Asking for what you built</h2> : null}
          {people?.shown.map((p, i) => (
            <article key={i} className={cn(surface, "grid gap-1.5 px-4 py-3.5 [&_p]:m-0 [&_blockquote]:m-0 [&_blockquote]:border-l-2 [&_blockquote]:pl-2.5 [&_blockquote]:text-muted-foreground")} data-testid="paywall-person">
              <p className="text-sm leading-normal text-muted-foreground">
                {PLATFORM[p.platform] ?? p.platform}
                {p.community ? ` · ${p.community}` : ""}
              </p>
              <p>{p.summary}</p>
              {p.quote ? <blockquote>“{p.quote}”</blockquote> : null}
            </article>
          ))}
          {locked > 0 ? (
            <article className={cn(surface, "grid gap-1.5 px-4 py-3.5 [&_p]:m-0 [&_blockquote]:m-0 [&_blockquote]:border-l-2 [&_blockquote]:pl-2.5 [&_blockquote]:text-muted-foreground border-dashed text-muted-foreground before:justify-self-start before:text-[11px] before:font-semibold before:tracking-[0.04em] before:text-muted-foreground before:uppercase before:content-['Locked']")} data-testid="paywall-locked-people" aria-label={`${locked} more people, locked`}>
              <p>
                {locked} more {locked === 1 ? "person" : "people"}, with a reply drafted for each.
              </p>
            </article>
          ) : null}

          {data?.posts.length ? <h2 className="m-0 mt-4 text-base font-semibold">Your first posts</h2> : null}
          {data?.posts.map((post, i) => (
            <article key={i} className={cn(surface, "grid gap-1.5 px-4 py-3.5 [&_p]:m-0", post.locked && "border-dashed text-muted-foreground before:justify-self-start before:text-[11px] before:font-semibold before:tracking-[0.04em] before:text-muted-foreground before:uppercase before:content-['Locked']")} data-testid={post.locked ? "paywall-post-locked" : "paywall-post"}>
              <p className="text-sm leading-normal text-muted-foreground">{PLATFORM[post.platform.toLowerCase()] ?? post.platform}</p>
              <p style={{ whiteSpace: "pre-wrap" }}>{post.text}</p>
            </article>
          ))}
        </section>

        <aside className="grid max-w-[420px] flex-[1_1_340px] gap-4 max-sm:max-w-none">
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
            <p className="text-[12.5px] text-subtle">Loading plans…</p>
          )}
          <details className="[&_summary]:cursor-pointer [&_summary]:text-[13px] [&_summary]:text-muted-foreground">
            <summary>Delete my account</summary>
            <DeleteAccount email={email} paid={false} />
          </details>
        </aside>
      </main>
    </div>
  );
}

/**
 * The Email agent's free look: one business worth writing to, why, and the whole email Ferreto wrote for it; one line
 * about each of the others. How it was found is never said, and the address opens with the plan.
 */
function EmailLook({ email }: { email: PaywallEmail }) {
  const { shown, locked } = email;
  if (!shown)
    return (
      <article className={cn(surface, "flex items-center gap-2.5 px-4 py-3.5 text-sm text-muted-foreground")} role="status" data-testid="paywall-email-running">
        <Icon name="loader" size={16} className="shrink-0 animate-spin motion-reduce:animate-none" />
        Ferreto is finding a business to email and writing to them. It takes a few minutes.
      </article>
    );
  return (
    <>
      <h2 className="m-0 text-base font-semibold">{email.total > 1 ? "Your first emails" : "Your first email"}</h2>
      <article className={cn(surface, "overflow-hidden p-0")} data-testid="paywall-email">
        <div className="grid gap-1 border-b px-4 py-3.5">
          <p className="m-0 text-sm font-semibold">{shown.name}</p>
          {shown.about ? <p className="m-0 text-sm text-muted-foreground">{shown.about}</p> : null}
          {shown.why ? (
            <p className="m-0 text-sm">
              <span className="text-muted-foreground">Why them: </span>
              {shown.why}
            </p>
          ) : null}
        </div>
        <div className="grid gap-2.5 bg-muted/40 px-4 py-4">
          <p className="m-0 text-sm font-medium">{shown.subject}</p>
          <p className="m-0 text-sm leading-relaxed whitespace-pre-wrap">{shown.body}</p>
        </div>
      </article>
      {locked.map((about, i) => (
        <article key={i} className={cn(surface, "flex items-start gap-2.5 border-dashed px-4 py-3.5 text-sm text-muted-foreground")} data-testid="paywall-email-locked">
          <Icon name="lock" size={16} label="Locked" className="mt-0.5 shrink-0" />
          <span>{/[.!?…]$/.test(about) ? about : `${about}.`} Their email is written.</span>
        </article>
      ))}
    </>
  );
}
