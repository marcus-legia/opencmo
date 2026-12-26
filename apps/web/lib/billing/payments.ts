/** `my_payments()`: what the founder paid, and their automatic top-up. Amounts are dollars unless the name says cents. */

export type Payment = { id: string; at: string; cents: number; currency: string; refunded: number; auto: boolean };

export type AutoTopUp = {
  /** Creem saves cards for our top-ups. False: nothing about automatic top-ups is shown. */
  available: boolean;
  /** A payment has saved a card. */
  card: boolean;
  enabled: boolean;
  dollars: number | null;
  below: number | null;
  cap: number | null;
  /** Why we turned it off (Creem's own word), or null. */
  stopped: string | null;
  /** Charged automatically this calendar month, in cents. */
  month: number;
  amounts: number[];
};

export type Payments = { payments: Payment[]; auto: AutoTopUp };

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

export function parsePayments(value: unknown): Payments {
  const o = (value && typeof value === "object" ? value : {}) as { payments?: unknown; auto?: unknown };
  const a = (o.auto && typeof o.auto === "object" ? o.auto : {}) as Record<string, unknown>;
  const rows = Array.isArray(o.payments) ? (o.payments as Record<string, unknown>[]) : [];
  return {
    payments: rows.map((r) => ({ id: String(r.id), at: String(r.at), cents: num(r.cents) ?? 0, currency: String(r.currency ?? "USD"), refunded: num(r.refunded) ?? 0, auto: r.auto === true })),
    auto: {
      available: a.available === true,
      card: a.card === true,
      enabled: a.enabled === true,
      dollars: num(a.dollars),
      below: num(a.below),
      cap: num(a.cap),
      stopped: typeof a.stopped === "string" ? a.stopped : null,
      month: num(a.month) ?? 0,
      amounts: Array.isArray(a.amounts) ? a.amounts.filter((n): n is number => typeof n === "number") : [],
    },
  };
}

/** "$21.60". A currency code Intl does not know falls back to the code itself. */
export function moneyText(cents: number, currency = "USD"): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

/** Why automatic top-ups stopped, and what to do, in a sentence a founder can act on. */
export function stoppedText(reason: string): string {
  if (reason === "consent_revoked") return "They are off because Creem can no longer charge your saved card. Add credits by card, then turn them on again.";
  if (reason === "refunded") return "They are off because a payment was refunded or disputed.";
  if (reason.startsWith("over_") || reason === "reattempt_limit") return "They are off because the charge went over a limit on your card. Add credits yourself, then turn them on again.";
  if (["card_declined", "card_do_not_retry", "card_unavailable", "risk_declined"].includes(reason)) return "They are off because your card was declined. Add credits with another card, then turn them on again.";
  return "They are off because the last charge did not go through. Add credits yourself, then turn them on again.";
}
