import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { parseRules } from "@/lib/composer/rules";
import { createServerClient } from "@/lib/supabase/server";

import { chip, fieldLabel, surface } from "@/components/shadcn/classes";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Rules" };

/** A community's rules go stale after a week, and the scan reads them again; past that the date is marked. */
const FRESH_DAYS = 7;

type RuleRow = {
  subreddit: string;
  verdict: string;
  summary: string;
  no_ai_posts: boolean;
  megathread: boolean;
  no_dms: boolean;
  read_at: string;
  rules_text: string | null;
  submit_text: string | null;
};

const ALLOWS: Record<string, string> = {
  safe: "Mentioning your own is fine",
  requires_disclosure: "Say it is yours",
  no_product_mention: "Help only, no product",
  not_verified: "Rules not read",
  skip: "Not a place to post",
};

function readAgo(readAt: string): { text: string; stale: boolean } {
  const days = Math.floor((Date.now() - Date.parse(readAt)) / 86_400_000);
  if (!Number.isFinite(days)) return { text: "unknown", stale: true };
  return { text: days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`, stale: days > FRESH_DAYS };
}

/**
 * The rules library (owner, 2026-12-17). Since 2026-12-20 it prints each community's rules in the moderators' own
 * words (`rules_text`, numbered by `parseRules`), and no karma or account-age column: no subreddit publishes a posting
 * requirement, so every number that stood there was the model's guess about a rule nobody wrote.
 *
 * The rules library (owner, 2026-12-17): what each community allows, read once and shared by every founder. The
 * table is `subreddit_rules`, which has no owner — a community's rules are the same for everybody, so one read
 * answers the question for all of them and nobody pays for it twice.
 *
 * Every line here was written by a community's moderators. It decides what the founder may post; it never decides
 * what Ferreto does next.
 */
export default async function RulesLibraryPage({ params }: { params: Promise<{ channel: string }> }) {
  const { channel } = await params;
  // Only Reddit has communities whose rules decide what may be posted, so only Reddit has this tab.
  if (channel !== "reddit") notFound();
  const supabase = await createServerClient();
  const { data, error } = await supabase
    .from("subreddit_rules")
    .select("subreddit, verdict, summary, no_ai_posts, megathread, no_dms, read_at, rules_text, submit_text")
    .order("read_at", { ascending: false })
    .limit(200);
  const rows = (data ?? []) as RuleRow[];

  return (
    <div data-testid="rules-library">
      <p className="text-[12.5px] text-subtle" style={{ marginBottom: "var(--sp-4)" }}>
        {error
          ? "The library could not be read. Refresh to try again."
          : rows.length === 0
            ? "No community has been read yet. Open one in the Composer, or ask Ferreto about it in the chat, and the answer lands here for every founder."
            : `${rows.length} ${rows.length === 1 ? "community" : "communities"}, read once and shared by every founder. Every rule below is in the moderators' own words. Ferreto reads a community again after ${FRESH_DAYS} days.`}
      </p>

      {rows.length ? (
        <div className="flex min-w-0 flex-col gap-3" data-testid="rules-list">
          {rows.map((row, index) => {
            const ago = readAgo(row.read_at);
            const rules = parseRules(row.rules_text ?? "");
            const asks = [row.megathread ? "promotion in the weekly thread" : null, row.no_dms ? "no DMs" : null].filter(Boolean).join(" · ");
            return (
              <details key={row.subreddit} className={cn(surface, "px-4 py-3 [&>summary]:flex [&>summary]:min-h-11 [&>summary]:cursor-pointer [&>summary]:flex-wrap [&>summary]:items-center [&>summary]:gap-2")} open={index === 0} data-testid="rules-sub">
                <summary>
                  <span className="font-semibold">r/{row.subreddit}</span>
                  <span className={chip}>{ALLOWS[row.verdict] ?? row.verdict}</span>
                  {row.no_ai_posts ? (
                    <span className={chip} data-tone="warn" data-testid="rules-no-ai">
                      No AI-written posts
                    </span>
                  ) : null}
                  <span className="text-[12.5px] text-subtle ml-auto [&_.num[data-stale]]:text-warning">
                    {rules.length ? `${rules.length} ${rules.length === 1 ? "rule" : "rules"} · ` : ""}
                    <span className="num" data-stale={ago.stale ? "" : undefined}>
                      read {ago.text}
                    </span>
                  </span>
                </summary>
                <div className="flex min-w-0 flex-col gap-3">
                  {rules.length ? (
                    <ol className="mt-2 mb-0 grid gap-2 pl-[1.4em] text-sm" data-testid="rules-text">
                      {rules.map((r) => (
                        <li key={r.n} value={r.n}>
                          <b>{r.title}</b>
                          {r.text ? <div className="text-[12.5px] text-subtle max-w-[76ch] whitespace-pre-line">{r.text}</div> : null}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="text-[12.5px] text-subtle">{row.summary || "This community publishes no rules."}</p>
                  )}
                  {row.submit_text ? (
                    <div>
                      <p className={fieldLabel}>What r/{row.subreddit} asks before you post</p>
                      <p className="text-[12.5px] text-subtle max-w-[76ch] whitespace-pre-line">{row.submit_text}</p>
                    </div>
                  ) : null}
                  {asks ? <p className="text-[12.5px] text-subtle">Also asks: {asks}</p> : null}
                </div>
              </details>
            );
          })}
        </div>
      ) : null}

      <div className="mb-[26px] flex flex-col gap-1.5 rounded-lg border bg-card p-2" style={{ marginTop: "var(--sp-6)" }}>
        <div className="overflow-hidden rounded-[10px] border bg-card">
          <div className="flex min-h-[46px] w-full items-center gap-2.5 border-0 bg-transparent py-1.5 pr-2 pl-2.5 text-left" style={{ color: "var(--muted)" }}>
            A community that forbids AI-written posts still gets a draft, with a warning on the card: rewrite it in
            your own words before you post it. The rule is the community&apos;s to enforce, and you are the one posting.
          </div>
        </div>
      </div>
    </div>
  );
}
