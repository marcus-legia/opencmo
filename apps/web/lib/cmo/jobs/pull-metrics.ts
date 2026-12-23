/**
 * Numbers of published posts and connected accounts (W6-lite, P6 A1). Two sources (`metrics-source.ts`):
 * - `zernio`, every day: posts a slot published through a connected account, and each connected account's followers and
 *   daily numbers, through Zernio's analytics (`lib/departments/publish/analytics.ts`). No model.
 * - `public`, on Saturday (`xReadsDue`): every X post Zernio gave no reach for, read publicly by its link (the slot's,
 *   or the one pasted at "Mark as posted"), else by matching the text against the handle's ~100 top posts. Zernio
 *   keeps X numbers switched off per account by default and bills each read, in v1 and v2 of its API (read 2026-12-23).
 * A post is measured once per channel: a post shared on X and Threads has two readings.
 */

import { publishAnalytics, type PublishAnalytics } from "@/lib/departments/publish/analytics";
import { PublishError, type PublishPlatform } from "@/lib/departments/publish/types";

import { profileIdOf } from "../platforms";
import { xTopPosts, xTweet } from "../social/research";
import { METRICS_DAY } from "../loops";
import { ScBudget, SocialReadError, socialReaderReady, type SocialPost } from "../social/scrapecreators";
import { LlmError } from "./llm-error";
import type { AccountMetricRow } from "./metrics-source";
import type { JobContext, JobOutput } from "./runner";
import type { ConnectedAccountRow, ItemRow, MetricRow, ZernioPostRow } from "./types";

/** X posts read in one run: a week of the most posts a day (`MAX_POSTS_A_DAY`), one credit each. */
const MAX_POSTS = 70;
const READS_AT_ONCE = 5;
const WINDOW_DAYS = 14;
/** Account days read each run: Analytics shows up to 90, so a run refreshes the last 30 and older days stay. */
const ACCOUNT_DAYS = 30;

const norm = (s: string) => s.toLowerCase().replace(/https?:\/\/\S+/g, "").replace(/[^a-z0-9]+/g, " ").trim().slice(0, 80);
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** X's public reading runs the day before the weekly review; a run somebody asked for reads whatever the day. */
export function xReadsDue(input: Record<string, unknown>, today: string): boolean {
  return input.source !== "schedule" || new Date(`${today}T00:00:00Z`).getUTCDay() === METRICS_DAY;
}

/** Matches published posts with posts read: by the id in the link, then by the opening words. */
export function matchPosts(items: ItemRow[], posts: SocialPost[]): { item: ItemRow; post: SocialPost }[] {
  const out: { item: ItemRow; post: SocialPost }[] = [];
  for (const item of items) {
    const id = /status\/(\d+)/.exec(item.external_url ?? "")?.[1];
    const text = norm(item.final_text ?? String(item.body.text ?? ""));
    const post =
      (id && posts.find((p) => p.url.endsWith(`/status/${id}`))) ||
      (text.length >= 20 ? posts.find((p) => norm(p.text).startsWith(text.slice(0, 40))) : undefined);
    if (post) out.push({ item, post });
  }
  return out;
}

/**
 * Zernio's readings for the slots it published → one row per calendar item and channel (the newest slot wins). An X post
 * with no reach is left out: with X numbers off, Zernio answers zeros or blanks, and the public reading takes it.
 */
export function zernioRows(slots: ZernioPostRow[], read: Awaited<ReturnType<PublishAnalytics["posts"]>>): MetricRow[] {
  const out = new Map<string, MetricRow>();
  for (const slot of slots) {
    const key = `${slot.item_id}:${slot.platform}`;
    if (!slot.item_id || out.has(key)) continue;
    // One Zernio post can go to several accounts: this slot's account first.
    const mine = read.filter((r) => r.ids.includes(slot.external_id));
    const m = mine.find((r) => r.zernioAccountId && r.zernioAccountId === slot.zernio_account_id) ?? mine.find((r) => r.platform === slot.platform) ?? mine[0];
    if (!m || (slot.platform === "x" && !m.views && !m.impressions)) continue;
    out.set(key, {
      item_id: slot.item_id,
      platform: slot.platform,
      url: m.url ?? slot.external_url ?? "",
      views: m.views ?? null,
      likes: m.likes ?? null,
      replies: m.replies ?? null,
      reposts: m.reposts ?? null,
      source: "zernio",
      impressions: m.impressions,
      engagements: m.engagements,
    });
  }
  return [...out.values()];
}

/** Zernio's account days → rows keyed by our `social_accounts.id`; an account Zernio no longer names is skipped. */
export function accountRows(accounts: ConnectedAccountRow[], read: Awaited<ReturnType<PublishAnalytics["accountDays"]>>): AccountMetricRow[] {
  const byZernio = new Map(accounts.map((a) => [a.zernio_account_id, a]));
  return read.flatMap((d) => {
    const a = byZernio.get(d.zernioAccountId);
    return a
      ? [{ social_account_id: a.id, platform: a.platform, handle: a.handle, day: d.day, followers: d.followers, impressions: d.impressions, engagements: d.engagements, video_views: d.videoViews, posts: d.posts }]
      : [];
  });
}

/** New numbers can move the founder's best hours (A2); schedule cards proposed from now on use them. */
async function bestHours(ctx: JobContext, measured: number): Promise<{ best_hours?: number }> {
  if (!measured) return {};
  const hours = await ctx.step("best_hours", "Updating your best times", () => ctx.store.refreshBestSlots(ctx.run.user_id), (n) => (n ? `${n} best hours` : "Not enough posts yet"));
  return { best_hours: hours };
}

export async function pullMetrics(ctx: JobContext): Promise<JobOutput> {
  const { store, run } = ctx;
  const now = Date.now();
  const since = new Date(now - WINDOW_DAYS * 86_400_000).toISOString();
  const analytics = ctx.analytics !== undefined ? ctx.analytics : publishAnalytics();
  const output: JobOutput = { measured: 0 };

  // What the founder's replies got, and the follow-ups for the ones with no answer, went with the Sales scan
  // (2026-12-18): nothing creates the conversations they read. The Email agent brings its own follow-ups.

  // Zernio: the founder's connected accounts and what went out through them.
  const measuredByZernio = new Set<string>();
  /** X posts that went out through Zernio, with the link to read them by. */
  const xSlots = new Map<string, string>();
  const connected = analytics ? await store.connectedAccounts(run.user_id) : { zernioProfileId: null, accounts: [] };
  if (analytics && connected.zernioProfileId && connected.accounts.length) {
    const profileId = connected.zernioProfileId;
    try {
      const saved = await ctx.step("read_accounts", "Reading your accounts' numbers", async () => {
        const slots = await store.zernioPosts(run.user_id, since);
        for (const s of slots) if (s.item_id && s.platform === "x" && s.external_url && !xSlots.has(s.item_id)) xSlots.set(s.item_id, s.external_url);
        const posts = slots.length
          ? zernioRows(slots, await analytics.posts({ zernioProfileId: profileId, from: day(now - WINDOW_DAYS * 86_400_000), to: day(now), ids: slots.map((s) => s.external_id) }))
          : [];
        const days = accountRows(
          connected.accounts,
          await analytics.accountDays({
            zernioProfileId: profileId,
            from: day(now - ACCOUNT_DAYS * 86_400_000),
            to: day(now),
            accounts: connected.accounts.map((a) => ({ zernioAccountId: a.zernio_account_id, platform: a.platform as PublishPlatform, handle: a.handle })),
          }),
        );
        const postsSaved = posts.length ? await store.saveMetrics(run.user_id, posts) : 0;
        const daysSaved = days.length ? await store.saveAccountMetrics(run.user_id, days) : 0;
        return { postsSaved, daysSaved, items: posts.filter((p) => p.platform === "x").map((p) => p.item_id) };
      }, (r) => `${r.postsSaved} posts and ${r.daysSaved} account days`);
      for (const id of saved.items) measuredByZernio.add(id);
      output.measured = saved.postsSaved;
      output.account_days = saved.daysSaved;
    } catch (error) {
      // Zernio down or the analytics add-on missing: the public reading still runs; tomorrow's run tries again.
      if (!(error instanceof PublishError)) throw error;
      output.zernio = error.message;
    }
  }

  if (!socialReaderReady() || !xReadsDue(run.input, ctx.today)) return { ...output, ...(await bestHours(ctx, Number(output.measured ?? 0))) };
  const { docs, published } = await ctx.step("find_posts", "Finding posts you published", async () => ({
    docs: await store.documents(run.user_id),
    // Only X posts: the numbers are read on X, and a Threads or LinkedIn post sharing an idea must not take an X post's.
    published: (await store.items(run.user_id, { statuses: ["published"], department: "post", limit: 300 }))
      .filter((i) => (i.published_at ?? "") >= since && !measuredByZernio.has(i.id) && (xSlots.has(i.id) || (profileIdOf(i.platform) ?? "x") === "x"))
      .map((i) => (xSlots.has(i.id) ? { ...i, external_url: xSlots.get(i.id)! } : i))
      .sort((a, b) => (a.published_at ?? "").localeCompare(b.published_at ?? ""))
      .slice(-MAX_POSTS),
  }), (r) => `${r.published.length} posts in the last ${WINDOW_DAYS} days`);
  if (!published.length) return { ...output, ...(await bestHours(ctx, Number(output.measured ?? 0))) };

  const budget = new ScBudget(MAX_POSTS + 1);
  const posts = await ctx.step("read_numbers", "Reading the numbers on X", async () => {
    const found: SocialPost[] = [];
    const linked = published.filter((i) => i.external_url);
    for (let at = 0; at < linked.length; at += READS_AT_ONCE) {
      const read = await Promise.all(linked.slice(at, at + READS_AT_ONCE).map((item) => xTweet(item.external_url!, budget).catch((error) => {
        if (!(error instanceof SocialReadError)) throw error;
        return null;
      })));
      found.push(...read.filter((post): post is SocialPost => post !== null));
    }
    const handle = typeof docs.product?.x_handle === "string" ? docs.product.x_handle : "";
    if (handle && published.some((i) => !i.external_url)) {
      try {
        found.push(...(await xTopPosts(handle, budget)));
      } catch (error) {
        if (!(error instanceof SocialReadError)) throw error;
      }
    }
    return found;
  }, (found) => `${found.length} posts read`);

  const rows: MetricRow[] = matchPosts(published, posts).map(({ item, post }) => ({ item_id: item.id, platform: "x", url: post.url, views: post.views || null, likes: post.likes, replies: post.replies, reposts: post.reposts, source: "public" }));
  if (!rows.length && !published.some((i) => i.external_url) && !connected.accounts.length) {
    // With the handle already set, the posts were simply not among its top posts: asking to add it again is wrong.
    const hasHandle = typeof docs.product?.x_handle === "string" && docs.product.x_handle.trim() !== "";
    throw new LlmError(
      hasHandle
        ? "Your posts were not among your X account's top posts, so I could not match them. Paste the post link when you mark it as posted."
        : "Add your X handle to Product Information, or paste the post link when you mark it as posted, so I can read the numbers.",
    );
  }
  const saved = await ctx.step("save_metrics", "Saving the numbers", () => store.saveMetrics(run.user_id, rows), (n) => `${n} posts measured`);
  const measured = Number(output.measured ?? 0) + saved;
  return { ...output, measured, lookups: budget.used, ...(await bestHours(ctx, measured)) };
}
