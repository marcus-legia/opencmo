/**
 * Zernio's analytics for the founder's own connected accounts (P6 A1, F5). Kept apart from the publish adapter:
 * reading numbers never posts. Analytics is included in Zernio's usage-based billing (no add-on, docs read 2026-11-23);
 * a 402 means the whole Zernio team is paused for payment (`PAYMENT_REQUIRED`), which is the owner's to fix.
 *
 * Endpoints, Zernio API v2 (`zernio.com/openapi-v2.json`, 2.20261224, and the migration guide's route map, read
 * 2026-12-24):
 * - `GET /v2/metrics/posts?profileId&origin=zernio&syncStatus=synced&fromDate&toDate&limit&cursor`: posts published
 *   through Zernio with stored numbers (v1's `GET /v1/analytics?source=late`), one row per post and account.
 * - `GET /v2/metrics/accounts?accountId&granularity=day&attribution=received&fromDate&toDate`: followers and per-day
 *   sums of up to 25 accounts, engagement counted on the day it arrived (v1's follower-stats and daily-metrics).
 *
 * Selection mirrors `adapter.ts`: the fake with `OPENCMO_PUBLISH_FAKE=1`, Zernio only with `ZERNIO_API_KEY` and
 * `OPENCMO_PUBLISH_LIVE=1`, otherwise none (the public reading still measures what it can).
 */

import { createHash } from "node:crypto";

import { PublishError, type PublishPlatform } from "./types";
import { ZERNIO_BASE_URL, fromZernioSlug, zernioError, zernioPage } from "./zernio";

/** One post's lifetime numbers on one account. A null number is "not reported", never zero. */
export type ZernioPostMetric = {
  /** Every id the post is known by (Zernio's post id and the platform's own), so a slot's `external_id` matches. */
  ids: string[];
  platform: PublishPlatform;
  zernioAccountId: string;
  url: string | null;
  views: number | null;
  impressions: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  engagements: number | null;
};

export type AccountRef = { zernioAccountId: string; platform: PublishPlatform; handle: string };

/** One account on one day. */
export type ZernioAccountDay = {
  zernioAccountId: string;
  day: string;
  followers: number | null;
  impressions: number | null;
  engagements: number | null;
  videoViews: number | null;
  posts: number | null;
};

export interface PublishAnalytics {
  readonly name: "zernio" | "fake";
  /** Posts published through Zernio under the profile between two days; `ids` are the posts we know of. */
  posts(input: { zernioProfileId: string; from: string; to: string; ids: string[] }): Promise<ZernioPostMetric[]>;
  /** Followers and per-day numbers of the given accounts, oldest day first. */
  accountDays(input: { zernioProfileId: string; from: string; to: string; accounts: AccountRef[] }): Promise<ZernioAccountDay[]>;
}

export function publishAnalytics(env: Record<string, string | undefined> = process.env): PublishAnalytics | null {
  if (env.OPENCMO_PUBLISH_FAKE === "1") return createFakeAnalytics();
  const apiKey = env.ZERNIO_API_KEY?.trim();
  if (apiKey && env.OPENCMO_PUBLISH_LIVE === "1") return createZernioAnalytics({ apiKey });
  return null;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const sum = (...values: (number | null)[]): number | null => (values.every((v) => v === null) ? null : values.reduce<number>((a, v) => a + (v ?? 0), 0));
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Zernio's numbers for one post on one account. */
function metricOf(a: Json): Pick<ZernioPostMetric, "views" | "impressions" | "likes" | "replies" | "reposts" | "engagements"> {
  const likes = count(a.likes);
  const replies = count(a.comments);
  const reposts = count(a.reposts) ?? count(a.shares);
  return {
    views: count(a.views),
    impressions: count(a.impressions),
    likes,
    replies,
    reposts,
    engagements: sum(likes, replies, count(a.shares), count(a.saves), count(a.clicks)),
  };
}

/** `GET /v2/metrics/posts` page → one row per post and account. Exported for `analytics.check.ts`. */
export function parsePosts(body: unknown): ZernioPostMetric[] {
  const out: ZernioPostMetric[] = [];
  for (const raw of arr(obj(body).data)) {
    const t = obj(raw);
    const platform = fromZernioSlug(str(t.platform) ?? "");
    const account = str(t.accountId);
    if (!platform || !account) continue;
    const url = str(t.platformPostUrl);
    const ids = [str(t.postId), str(t.externalPostId), str(t.platformPostId)].filter((x): x is string => Boolean(x));
    out.push({
      ids: [...new Set(ids)],
      platform,
      zernioAccountId: account,
      url: url && url.startsWith("https://") && url.length <= 500 ? url : null,
      ...metricOf(obj(t.metrics)),
    });
  }
  return out;
}

type DayNumbers = Omit<ZernioAccountDay, "zernioAccountId" | "day">;

/** `GET /v2/metrics/accounts?granularity=day` page → per account, per day: followers and the day's sums. */
export function parseAccountDays(body: unknown): Map<string, Map<string, DayNumbers>> {
  const out = new Map<string, Map<string, DayNumbers>>();
  for (const raw of arr(obj(body).data)) {
    const d = obj(raw);
    const account = str(d.accountId);
    const day = str(d.date)?.slice(0, 10);
    if (!account || !day || !DAY.test(day)) continue;
    const m = obj(d.metrics);
    const days = out.get(account) ?? new Map<string, DayNumbers>();
    days.set(day, {
      followers: count(m.followers),
      impressions: count(m.impressions),
      engagements: sum(count(m.likes), count(m.comments), count(m.shares), count(m.saves), count(m.clicks)),
      videoViews: count(m.views),
      posts: count(m.postCount),
    });
    out.set(account, days);
  }
  return out;
}

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`) && out.length < 400; t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

function joinDays(account: AccountRef, from: string, to: string, days: Map<string, DayNumbers> | undefined): ZernioAccountDay[] {
  return daysBetween(from, to)
    .filter((day) => days?.has(day))
    .map((day) => ({ zernioAccountId: account.zernioAccountId, day, ...days!.get(day)! }));
}

/** At most this many pages of 100 rows a run: a founder's two weeks fit in one. */
const MAX_PAGES = 5;
/** `GET /v2/metrics/accounts` takes up to 25 account ids at once. */
const ACCOUNTS_PER_CALL = 25;
const ACCOUNT_METRICS = "followers,impressions,likes,comments,shares,saves,clicks,views,postCount";
const TIMEOUT_MS = 20_000;

export function createZernioAnalytics(options: { apiKey: string; baseUrl?: string; fetch?: typeof fetch }): PublishAnalytics {
  const base = (options.baseUrl ?? ZERNIO_BASE_URL).replace(/\/$/, "");
  const doFetch = options.fetch ?? fetch;

  async function get(path: string, query: Record<string, string>): Promise<unknown> {
    const url = `${base}${path}?${new URLSearchParams(query).toString()}`;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await doFetch(url, {
          headers: { Authorization: `Bearer ${options.apiKey}`, Accept: "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        if (attempt === 0) continue;
        throw new PublishError("unavailable", "The analytics service did not answer. The numbers update tomorrow.", true);
      }
      let body: unknown = null;
      try {
        body = JSON.parse(await res.text());
      } catch {
        body = null;
      }
      if (res.status >= 500 && attempt === 0) continue;
      if (res.ok) return body;
      if (res.status === 402) throw new PublishError("not_configured", "Account numbers are paused on our side for now.", false);
      throw zernioError(res.status, body, "reading its numbers");
    }
  }

  return {
    name: "zernio",
    async posts({ zernioProfileId, from, to }) {
      const out: ZernioPostMetric[] = [];
      let cursor: string | null = null;
      for (let page = 1; page <= MAX_PAGES; page++) {
        const body = await get("/metrics/posts", {
          profileId: zernioProfileId,
          origin: "zernio",
          syncStatus: "synced",
          fromDate: from,
          toDate: to,
          limit: "100",
          ...(cursor ? { cursor } : {}),
        });
        out.push(...parsePosts(body));
        cursor = zernioPage(body).next;
        if (!cursor) break;
      }
      return out;
    },
    async accountDays({ from, to, accounts }) {
      const out: ZernioAccountDay[] = [];
      for (let i = 0; i < accounts.length; i += ACCOUNTS_PER_CALL) {
        const group = accounts.slice(i, i + ACCOUNTS_PER_CALL);
        const days = new Map<string, Map<string, DayNumbers>>();
        let cursor: string | null = null;
        for (let page = 1; page <= MAX_PAGES; page++) {
          const body = await get("/metrics/accounts", {
            accountId: group.map((a) => a.zernioAccountId).join(","),
            fromDate: from,
            toDate: to,
            granularity: "day",
            attribution: "received",
            metrics: ACCOUNT_METRICS,
            limit: "100",
            ...(cursor ? { cursor } : {}),
          });
          for (const [account, byDay] of parseAccountDays(body)) {
            const known = days.get(account) ?? new Map<string, DayNumbers>();
            for (const [day, n] of byDay) known.set(day, n);
            days.set(account, known);
          }
          cursor = zernioPage(body).next;
          if (!cursor) break;
        }
        for (const account of group) out.push(...joinDays(account, from, to, days.get(account.zernioAccountId)));
      }
      return out;
    },
  };
}

/** A number from 0 to `max` that is the same for the same key: the fake's readings never change between runs. */
const stable = (max: number, ...key: string[]) => parseInt(createHash("sha256").update(key.join("\u0000")).digest("hex").slice(0, 8), 16) % (max + 1);

/**
 * The fake answers for the posts and accounts it is asked about, with steady numbers: views grow with the post's id
 * hash, followers climb a little each day. A post whose id ends in `0` reports no views, so Analytics' "not reported"
 * path is reached. It knows nothing about platforms or accounts: the job keys its rows by the slot it asked about.
 */
export function createFakeAnalytics(): PublishAnalytics {
  return {
    name: "fake",
    async posts({ ids }) {
      return ids.map((id) => {
        const views = id.endsWith("0") ? null : 200 + stable(4800, "views", id);
        const likes = stable(120, "likes", id);
        const replies = stable(30, "replies", id);
        const reposts = stable(20, "reposts", id);
        return {
          ids: [id],
          platform: "x" as PublishPlatform,
          zernioAccountId: "",
          url: null,
          views,
          impressions: views === null ? null : views + stable(2000, "impr", id),
          likes,
          replies,
          reposts,
          engagements: likes + replies + reposts,
        };
      });
    },
    async accountDays({ from, to, accounts }) {
      return accounts.flatMap((account) =>
        daysBetween(from, to).map((day, i) => {
          const start = 300 + stable(2000, "followers", account.zernioAccountId);
          const impressions = 400 + stable(3000, "day", account.zernioAccountId, day);
          return {
            zernioAccountId: account.zernioAccountId,
            day,
            followers: start + i * (1 + stable(4, "growth", account.zernioAccountId)),
            impressions,
            engagements: Math.round(impressions * (0.02 + stable(30, "rate", account.zernioAccountId) / 1000)),
            videoViews: account.platform === "x" || account.platform === "linkedin" || account.platform === "threads" ? null : impressions,
            posts: stable(2, "posts", account.zernioAccountId, day),
          };
        }),
      );
    },
  };
}
