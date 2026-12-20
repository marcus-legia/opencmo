"use client";

import { useEffect, useState } from "react";

import { api, jsonBody } from "@/components/clipping/api";
import { REDDIT_SUBS_MAX, redditSubs, subredditName, type PostingPlan } from "@/lib/cmo/posting-plan";
import { createClient } from "@/lib/supabase/client";

import { buttonVariants } from "@/components/shadcn/button";
import { chip } from "@/components/shadcn/classes";
import { inputClassName } from "@/components/shadcn/input";

/**
 * The communities the Reddit agent writes for (owner, 2026-12-20: "5 subreddit mà chúng ta chọn cho user"). Until the
 * founder saves a list, it is the first five subreddits of the strategy's "Where they ask", and that is what shows.
 * Saved into the posting plan (`reddit.subs`), so the weekly run reads the same list.
 */
export function RedditSubs() {
  const [plan, setPlan] = useState<PostingPlan | null>(null);
  const [subs, setSubs] = useState<string[]>([]);
  const [saved, setSaved] = useState(true);
  const [input, setInput] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [{ plan: p }, strategy] = await Promise.all([
          api<{ plan: PostingPlan }>("/cmo/posting-plan"),
          createClient().from("marketing_documents_latest").select("body").eq("kind", "strategy").limit(1).maybeSingle(),
        ]);
        if (!live) return;
        setPlan(p);
        setSubs(redditSubs(p, (strategy.data as { body?: { where_they_ask?: unknown } } | null)?.body?.where_they_ask));
      } catch {
        if (live) setNote("Could not read your communities. Reload to try again.");
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  function add() {
    const name = subredditName(input);
    if (!name) return setNote("A community name is letters, numbers and _, like SaaS.");
    if (subs.includes(name)) return setNote(`r/${name} is already on the list.`);
    if (subs.length >= REDDIT_SUBS_MAX) return setNote(`Up to ${REDDIT_SUBS_MAX} communities. Remove one first.`);
    setSubs([...subs, name]);
    setInput("");
    setNote(null);
    setSaved(false);
  }

  async function save() {
    if (!plan) return;
    setBusy(true);
    setNote(null);
    try {
      // Read again first: the count beside this list saves the same plan, and the copy read on load would undo it.
      const { plan: fresh } = await api<{ plan: PostingPlan }>("/cmo/posting-plan");
      const next: PostingPlan = { ...fresh, reddit: { perWeekPerSub: fresh.reddit?.perWeekPerSub ?? 0, subs } };
      const out = await api<{ plan: PostingPlan }>("/cmo/posting-plan", jsonBody(next, "PUT"));
      setPlan(out.plan);
      setSaved(true);
      setNote("Saved. The next drafts are for these communities.");
    } catch (err) {
      setNote(err instanceof Error ? err.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="overflow-hidden rounded-[10px] border bg-card" data-testid="reddit-subs">
      <b>Communities</b>
      <span className="text-[12.5px] text-subtle" style={{ display: "block" }}>
        Up to {REDDIT_SUBS_MAX}. The agent drafts your posts a week in each one (Monday, then Wednesday, then Friday), after reading its rules and its top posts.
      </span>
      <div className="flex min-h-[46px] w-full items-center gap-2.5 border-0 bg-transparent py-1.5 pr-2 pl-2.5 text-left" style={{ flexWrap: "wrap", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
        {subs.length ? (
          subs.map((s) => (
            <span key={s} className={chip} data-testid="reddit-sub">
              r/{s}
              <button
                type="button"
                className={buttonVariants({ variant: "ghost", size: "sm" })}
                aria-label={`Remove r/${s}`}
                onClick={() => {
                  setSubs(subs.filter((x) => x !== s));
                  setSaved(false);
                }}
              >
                ×
              </button>
            </span>
          ))
        ) : (
          <span className="text-[12.5px] text-subtle">No communities yet. Add one below.</span>
        )}
      </div>
      <div className="flex min-h-[46px] w-full items-center gap-2.5 border-0 bg-transparent py-1.5 pr-2 pl-2.5 text-left" style={{ flexWrap: "wrap", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
        <label className="inline-flex min-h-8 min-w-0 items-center gap-0.5 rounded-md border border-input bg-background px-2.5 text-sm text-muted-foreground focus-within:border-primary focus-within:shadow-[0_0_0_1px_var(--accent)] pointer-coarse:min-h-11 [&_input]:w-[130px] [&_input]:min-w-0 [&_input]:border-0 [&_input]:bg-transparent [&_input]:text-foreground [&_input]:outline-0">
          <span aria-hidden="true">r/</span>
          <input
            type="text"
            className={inputClassName}
            value={input}
            maxLength={24}
            placeholder="SaaS"
            aria-label="Add a community"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            data-testid="reddit-sub-input"
          />
        </label>
        <button type="button" className={buttonVariants({ variant: "outline" })} onClick={add} disabled={!input.trim() || subs.length >= REDDIT_SUBS_MAX}>
          Add
        </button>
        <button type="button" className={buttonVariants({ variant: "default" })} onClick={() => void save()} disabled={busy || saved || !plan} data-testid="reddit-subs-save">
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
      {note ? (
        <p className="text-xs leading-snug text-muted-foreground" role="status">
          {note}
        </p>
      ) : null}
    </div>
  );
}
