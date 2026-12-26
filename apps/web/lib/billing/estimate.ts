import type { WorkPrice } from "./credits";

/**
 * What a month of a given amount of work uses, for the calculator on the landing page. It takes the database's price
 * list and the app's own rules, so the page can never show a number an account would not then see. Pure.
 */

export type Network = "x" | "threads" | "linkedin" | "facebook";
export const NETWORKS: readonly Network[] = ["x", "threads", "linkedin", "facebook"];
/** The agents post by themselves this often at most, per network a day (`posting-plan.ts` `TEXT_MAX`). */
export type DailyMost = Record<Network, number>;

export const DAYS_A_MONTH = 30;
/** A business gets a first email and two follow-ups, all in the price of finding it (`outreach_draft` is 0). */
export const EMAILS_EACH = 3;

export type Work = { emails: number; posts: number; networks: readonly Network[] };
/** Units (thousandths of a credit) a month, by what they pay for. */
export type Estimate = { emails: number; posts: number; accounts: number; total: number };

/** The most posts a month these networks take. */
export const mostPosts = (networks: readonly Network[], most: DailyMost): number =>
  networks.reduce((sum, n) => sum + most[n] * DAYS_A_MONTH, 0);

/** The posts shared evenly over the networks; what one cannot take goes to the others. */
export function spreadPosts(posts: number, networks: readonly Network[], most: DailyMost): Record<Network, number> {
  const out: Record<Network, number> = { x: 0, threads: 0, linkedin: 0, facebook: 0 };
  let left = Math.min(posts, mostPosts(networks, most));
  while (left > 0) {
    const open = networks.filter((n) => out[n] < most[n] * DAYS_A_MONTH);
    const share = Math.max(1, Math.floor(left / open.length));
    for (const n of open) {
      const add = Math.min(share, left, most[n] * DAYS_A_MONTH - out[n]);
      out[n] += add;
      left -= add;
    }
  }
  return out;
}

/**
 * Null when a price is missing: the page then shows no calculator rather than a guess. `perDay` is how many businesses
 * the "full day" price covers.
 */
export function estimateMonth(work: Work, prices: readonly WorkPrice[], most: DailyMost, perDay: number): Estimate | null {
  const price = (kind: string) => prices.find((p) => p.kind === kind)?.price;
  const agentDay = price("email_agent_day");
  const mailbox = price("mailbox_day");
  const draft = price("post_draft");
  const week = price("plan_week");
  const account = price("account_day");
  if (agentDay === undefined || mailbox === undefined || draft === undefined || week === undefined || account === undefined) return null;

  const on = spreadPosts(work.posts, work.networks, most);
  // X and Threads share a post; LinkedIn and Facebook always get their own (`posting-plan.ts` `dayTargets`).
  const drafts = Math.max(on.x, on.threads) + on.linkedin + on.facebook;
  const emails = Math.ceil(work.emails / EMAILS_EACH) * (agentDay / perDay);
  const posts = drafts > 0 ? drafts * draft + (week * DAYS_A_MONTH) / 7 : 0;
  const used = NETWORKS.filter((n) => on[n] > 0).length;
  const accounts = (used * account + (work.emails > 0 ? mailbox : 0)) * DAYS_A_MONTH;
  return { emails, posts, accounts, total: emails + posts + accounts };
}

/** Whole dollars, rounded up so the page never promises less than the work uses. 1 credit is $1. */
export const dollars = (units: number): number => Math.ceil(units / 1000);
