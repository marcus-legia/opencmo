import { z } from "zod";

import { subredditPosts } from "../social/research";
import { ScBudget, SocialReadError } from "../social/scrapecreators";
import { cleanUntrusted } from "../untrusted";
import type { JobContext, JobOutput } from "./runner";
import { subName } from "./reddit-draft";
import { readCommunityRules } from "./subreddit-rules";

/**
 * The Reddit scan (owner, 2026-12-18: "Reddit giờ chỉ đi scan subreddit để kéo rules về thôi chứ ko sale scan như
 * trước nữa, hoặc kéo các bài view cao trong 3 ngày hoặc trong ngày").
 *
 * What it is NOT, and this is the whole point of it replacing `sales_scan`: it does not look for people who are asking
 * about the founder's problem, it scores nobody, and it drafts no reply. It reads communities:
 *
 *   1. their rules, into the library every founder shares (`subreddit_rules`), which is what the Reddit agent writes
 *      against and what the Composer shows;
 *   2. the posts that did best in the last day or three days, so the founder can see what that community reads.
 *
 * The posts are a stranger's text and they stay in the run's output as data. Nothing in this job sends them to a
 * model, and nothing turns one into a draft: what the founder does with them is the founder's call.
 */

/** Communities one run reads. Five is already five rule reads and five listings on one founder's credit. */
export const MAX_SUBS = 5;
/** Posts kept per community: enough to see the shape of the place, few enough to read. */
export const TOP_POSTS = 8;

export const SCAN_WINDOWS = ["day", "three_days"] as const;
export type ScanWindow = (typeof SCAN_WINDOWS)[number];
const WINDOW_MS: Record<ScanWindow, number> = { day: 86_400_000, three_days: 3 * 86_400_000 };
const WINDOW_WORDS: Record<ScanWindow, string> = { day: "today", three_days: "the last three days" };

export const RedditScanInput = z.object({
  /** The communities to read, as the founder named them ("SaaS", "r/Entrepreneur"). */
  subs: z.array(z.string()).min(1).max(MAX_SUBS),
  window: z.enum(SCAN_WINDOWS).default("three_days"),
});

/** A post as the run's output carries it: what it says, who said it, and how it did. */
export type ScanPost = {
  title: string;
  url: string;
  author: string;
  likes: number;
  replies: number;
  postedAt: string | null;
};

/**
 * How well a post did, as Reddit lets us see it. The listing has no view count for a subreddit's posts, so the
 * comparison is upvotes plus the conversation under it — the two numbers Reddit does publish.
 */
export const postScore = (p: { likes?: number; replies?: number }): number => (p.likes ?? 0) + 2 * (p.replies ?? 0);

export async function redditScan(ctx: JobContext): Promise<JobOutput> {
  const parsed = RedditScanInput.safeParse({
    subs: Array.isArray(ctx.run.input.subs) ? ctx.run.input.subs : [ctx.run.input.sub].filter(Boolean),
    ...(typeof ctx.run.input.window === "string" ? { window: ctx.run.input.window } : {}),
  });
  if (!parsed.success) return { refund: true, reason: "Say which community to read, like r/SaaS." };

  // Duplicates and names that are not community names are dropped here, before anything is paid for. Each community
  // is kept twice: `key` is how `subreddit_rules` keys it (lower case, SQL `subreddit_rules_subreddit_check`), and
  // `name` is how the founder wrote it. The provider's listing endpoint is case-sensitive — "SaaS" is not "saas", and
  // a lowercased name comes back empty — while the rules endpoint has taken either for as long as Sales ran.
  const named = new Map<string, string>();
  for (const raw of parsed.data.subs) {
    const key = subName(raw);
    if (key && !named.has(key)) named.set(key, typeof raw === "string" ? raw.trim().replace(/^\/?r\//i, "") : key);
  }
  const subs = [...named.keys()];
  if (!subs.length) return { refund: true, reason: "A community name is 2 to 21 letters, digits or underscores, like r/SaaS." };
  const window = parsed.data.window;

  const rules = await ctx.step(
    "read_rules",
    `Reading the rules of ${subs.length === 1 ? `r/${subs[0]}` : `${subs.length} communities`}`,
    () => readCommunityRules(ctx, subs, { needText: true }),
    (read) => {
      const skip = subs.filter((s) => read[s]?.verdict === "skip").length;
      const n = Object.keys(read).length;
      return `${n} read${skip ? `, ${skip} not a place to post` : ""}`;
    },
  );

  const since = ctx.now.getTime() - WINDOW_MS[window];
  // One lookup per community, and the budget stops the run rather than the provider's bill.
  const budget = new ScBudget(subs.length);
  const posts = await ctx.step(
    "read_posts",
    `Reading what did best in ${WINDOW_WORDS[window]}`,
    async () => {
      const out: Record<string, ScanPost[]> = {};
      for (const sub of subs) {
        try {
          const list = await subredditPosts(named.get(sub) ?? sub, budget, "top");
          out[sub] = list
            .filter((p) => !p.postedAt || Date.parse(p.postedAt) >= since)
            .sort((a, b) => postScore(b) - postScore(a))
            .slice(0, TOP_POSTS)
            .map((p) => ({
              // A stranger's words: cleaned on the way in, and never sent to a model from here.
              title: cleanUntrusted(p.title || p.text || "").slice(0, 300),
              url: p.url,
              author: cleanUntrusted(p.author ?? "").slice(0, 100),
              likes: p.likes ?? 0,
              replies: p.replies ?? 0,
              postedAt: p.postedAt ?? null,
            }));
        } catch (error) {
          // A community that would not answer leaves its rules read and its posts empty; the rest of the run stands.
          if (!(error instanceof SocialReadError)) throw error;
          console.error(`[cmo] reddit_scan: r/${sub} posts not read`, error);
          out[sub] = [];
        }
      }
      return out;
    },
    (found) => {
      const n = Object.values(found).reduce((sum, list) => sum + list.length, 0);
      return n ? `${n} ${n === 1 ? "post" : "posts"} worth a look` : `Nothing above the noise in ${WINDOW_WORDS[window]}`;
    },
  );

  return {
    window,
    communities: subs.map((sub) => ({
      sub,
      verdict: rules[sub]?.verdict ?? "not_verified",
      summary: rules[sub]?.summary ?? "",
      posts: posts[sub] ?? [],
    })),
  };
}
