import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { createServerClient } from "@/lib/supabase/server";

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
 * The rules library (owner, 2026-12-17). No karma or account-age column since 2026-12-20: no subreddit publishes
 * a posting requirement, so every number that stood there was the model's guess about a rule nobody wrote.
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
    .select("subreddit, verdict, summary, no_ai_posts, megathread, no_dms, read_at")
    .order("read_at", { ascending: false })
    .limit(200);
  const rows = (data ?? []) as RuleRow[];

  return (
    <div data-testid="rules-library">
        <p className="meta" style={{ marginBottom: "var(--sp-4)" }}>
          {error
            ? "The library could not be read. Refresh to try again."
            : rows.length === 0
              ? "No community has been read yet. Open one in the Composer, or ask Ferreto about it in the chat, and the answer lands here for every founder."
              : `${rows.length} ${rows.length === 1 ? "community" : "communities"}, read once and shared by every founder. Ferreto reads a community again after ${FRESH_DAYS} days.`}
        </p>

        {rows.length ? (
          <div className="ag-rules-wrap">
            <table className="ag-rules">
              <thead>
                <tr>
                  <th scope="col" style={{ width: "34%" }}>
                    Community
                  </th>
                  <th scope="col" style={{ width: "26%" }}>
                    What the rules allow
                  </th>
                  <th scope="col" style={{ width: "16%" }}>
                    Also asks
                  </th>
                  <th scope="col" style={{ width: "12%" }}>
                    Read
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const ago = readAgo(row.read_at);
                  const asks = [row.megathread ? "promotion in the weekly thread" : null, row.no_dms ? "no DMs" : null, row.no_ai_posts ? "no AI-written posts" : null]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <tr key={row.subreddit}>
                      <th scope="row">
                        <span>r/{row.subreddit}</span>
                      </th>
                      <td>
                        <span>{ALLOWS[row.verdict] ?? row.verdict}</span>
                      </td>
                      <td>
                        <span>{asks || "Nothing beyond the sidebar"}</span>
                      </td>
                      <td>
                        <span className="num" data-stale={ago.stale ? "" : undefined}>
                          {ago.text}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}

        <div className="td-box" style={{ marginTop: "var(--sp-6)" }}>
          <div className="item">
            <div className="row" style={{ color: "var(--muted)" }}>
              A community that forbids AI-written posts still gets a draft, with a warning on the card: rewrite it in
              your own words before you post it. The rule is the community&apos;s to enforce, and you are the one posting.
            </div>
          </div>
        </div>
    </div>
  );
}
