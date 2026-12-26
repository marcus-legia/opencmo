/**
 * Pay as you go (owner, 2026-12-23): 1 credit is $1, and the database counts in thousandths of a credit so a price like
 * 0.209 stays a whole number. This file is the one place that turns those units into what a person reads, and the one
 * shape of `my_credits()` the top bar, Billing and the Add credits sheet share. No price lives here: they come from
 * `work_prices` through that function.
 */

/** Thousandths of a credit in one credit. SQL counts the same. */
export const UNITS_PER_CREDIT = 1000;

/** "7.42": credits with two decimals, more only where a history line needs them. Never rounds a balance up. */
export function creditsText(units: number, digits = 2): string {
  const scale = 10 ** digits;
  const value = digits >= 3 ? units / UNITS_PER_CREDIT : Math.floor((Math.abs(units) * scale) / UNITS_PER_CREDIT) / scale;
  return (digits >= 3 ? value : Math.sign(units) * value || 0).toFixed(digits);
}

/** A price: "0.21" for 209 units. Rounded to the nearest cent, but work that costs something never reads as "0.00". */
export function priceText(units: number): string {
  if (units <= 0) return "0";
  const cents = Math.max(1, Math.round((units * 100) / UNITS_PER_CREDIT));
  return (cents / 100).toFixed(2);
}

/** "0.21 credits", "1.00 credit". */
export const priceLabel = (units: number): string => `${priceText(units)} ${priceText(units) === "1.00" ? "credit" : "credits"}`;

/** A history line: "−0.25", "−0.075", "+10.00". Two decimals, a third only when it says something. */
export function historyText(units: number): string {
  const text = creditsText(Math.abs(units), 3).replace(/0$/, "");
  return `${units > 0 ? "+" : "−"}${text}`;
}

export type Wallet = {
  /** Credits were added at least once: the account works. False is demo mode, and running out never brings it back. */
  open: boolean;
  balance: number;
  /** What new work may use: the balance less `reserve`. */
  spendable: number;
  /** Kept back for a few days of the connected accounts, so scheduled posts still go out. */
  reserve: number;
  accounts: number;
  /** Accounts disconnected because the credits ran out. */
  released: number;
  /** People a day the Email agent looks for; null while it is off. */
  radarPerDay: number | null;
  /** Units, by kind of work (`work_prices`). */
  prices: Record<string, number>;
  /** Open, and too little left to write another post. */
  out: boolean;
  /** About how many days that lasts, for the top bar (`withDays`); null when nothing uses credits or it was not read. */
  days?: number | null;
};

/** Before the account is read: nothing is called locked or empty until the database says so. */
export const UNKNOWN_WALLET: Wallet = { open: true, balance: 0, spendable: 0, reserve: 0, accounts: 0, released: 0, radarPerDay: null, prices: {}, out: false };

const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : 0);

/** Reads `my_credits()`; null when it did not answer with an object, so a caller keeps what it had. */
export function parseWallet(value: unknown): Wallet | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const prices = o.prices && typeof o.prices === "object" ? Object.entries(o.prices as Record<string, unknown>) : [];
  return {
    open: o.open === true,
    balance: count(o.balance),
    spendable: count(o.spendable),
    reserve: count(o.reserve),
    accounts: count(o.accounts),
    released: count(o.released),
    radarPerDay: typeof o.radar_per_day === "number" ? o.radar_per_day : null,
    prices: Object.fromEntries(prices.map(([kind, price]) => [kind, count(price)])),
    out: o.out === true,
  };
}

/** What a day of this account uses, in units: its connected accounts, the posts written, the week's plan, the Email agent. */
export function dailyUse(wallet: Pick<Wallet, "accounts" | "radarPerDay" | "prices">, postsPerDay: number): number {
  const p = wallet.prices;
  return (
    wallet.accounts * (p.account_day ?? 0) +
    postsPerDay * (p.post_draft ?? 0) +
    (postsPerDay > 0 ? (p.plan_week ?? 0) / 7 : 0) +
    (wallet.radarPerDay ?? 0) * (p.outreach_radar ?? 0)
  );
}

/** About how many days `units` last at that pace; null when nothing is used. */
export function daysOf(units: number, daily: number): number | null {
  return daily > 0 && units > 0 ? Math.max(1, Math.floor(units / daily)) : null;
}

/** The wallet with its days at today's pace; `postsPerDay` null: the plan could not be read, so no days are claimed. */
export function withDays(wallet: Wallet | null, postsPerDay: number | null): Wallet | null {
  if (!wallet) return null;
  return { ...wallet, days: wallet.open && !wallet.out && postsPerDay !== null ? daysOf(wallet.spendable, dailyUse(wallet, postsPerDay)) : null };
}

/** Past this the pace is a guess: "90+ days". */
const MANY_DAYS = 90;

/** "14 days", "1 day", "90+ days". */
export const daysText = (days: number): string => (days > MANY_DAYS ? `${MANY_DAYS}+ days` : `${days} ${days === 1 ? "day" : "days"}`);

/** "2 connected accounts and a post a day", what the days in the sheet and on Billing rest on. */
export function paceText(wallet: Pick<Wallet, "accounts" | "radarPerDay">, postsPerDay: number): string {
  const posts = Math.round(postsPerDay * 10) / 10;
  const parts = [
    wallet.accounts > 0 ? `${wallet.accounts} connected ${wallet.accounts === 1 ? "account" : "accounts"}` : null,
    posts > 0 ? (posts === 1 ? "a post a day" : posts < 1 ? "a few posts a week" : `${posts} posts a day`) : null,
    wallet.radarPerDay ? "the Email agent" : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "");
}

/** One amount on sale, from `billing_catalog`. */
export type TopUp = { slug: string; dollars: number; credits: number };

/** `GET /api/v1/billing/topups`: what the Add credits sheet shows. */
export type TopUpOffer = { topups: TopUp[]; wallet: Wallet; postsPerDay: number };

/** A line of the credit history: one piece of work, with everything it was charged and given back added up. */
export type CreditLine = { id: string; at: string; label: string; units: number };
/** `my_credit_history()`: the latest lines, and what each kind of work used in the last 30 days. */
export type CreditHistory = { lines: CreditLine[]; usage: { work: string; units: number }[] };

export function parseCreditHistory(value: unknown): CreditHistory {
  const o = (value && typeof value === "object" ? value : {}) as { lines?: unknown; usage?: unknown };
  const rows = (list: unknown) => (Array.isArray(list) ? (list as Record<string, unknown>[]) : []);
  return {
    lines: rows(o.lines).map((r) => ({ id: String(r.id), at: String(r.at), label: String(r.label ?? ""), units: count(r.units) })),
    usage: rows(o.usage).map((r) => ({ work: String(r.work ?? ""), units: count(r.units) })),
  };
}

/** A row of the price list (`work_prices`). */
export type WorkPrice = { kind: string; label: string; unit: string; price: number };

/**
 * The Email agent's line in a price list. `price_list()` calls it "a full day", which does not say how much work that
 * is. Counted in emails and as the day's total: a price per business is never shown (Creem, `docs/agents/billing.md`).
 */
export const agentDayLabel = (perDay: number): string => `The Email agent, up to ${perDay} first ${perDay === 1 ? "email" : "emails"} a day`;
