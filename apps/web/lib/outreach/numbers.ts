/**
 * The Email agent's Numbers tab (cold outreach spec 07): what came of the first emails, per zone, over the last 30 days
 * or all time. Counted by `outreach_numbers` in the database; this file reads its answer defensively and words it.
 */

export const NUMBER_WINDOWS = ["30", "all"] as const;
export type NumberWindow = (typeof NUMBER_WINDOWS)[number];
export const NUMBER_WINDOW_LABEL: Record<NumberWindow, string> = {
  "30": "Last 30 days",
  all: "All time",
};

export type ZoneNumbers = {
  /** Null: a zone the founder removed since. */
  id: string | null;
  who: string | null;
  enabled: boolean;
  /** The radar's leads per turn for this zone: 1 fewer, 2 as usual, 3 more. */
  weight: 1 | 2 | 3;
  found: number;
  sent: number;
  replied: number;
  saidNo: number;
  bounced: number;
  notFit: number;
};

export type NotFitReasons = {
  wrong_kind: number;
  too_big: number;
  wrong_place: number;
  other: number;
};

export type Numbers = {
  zones: ZoneNumbers[];
  total: Omit<ZoneNumbers, "id" | "who" | "enabled" | "weight"> & {
    /** Customers won in the window, by the founder's own word. */
    won: number;
    reasons: NotFitReasons;
    sure: { sent: number; bounced: number };
    unclear: { sent: number; bounced: number };
  };
};

export type RadarNumbers = Record<NumberWindow, Numbers>;

const count = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

/** `outreach_numbers`' jsonb, made safe to render: anything missing counts as zero. */
export function readNumbers(raw: unknown): Numbers {
  const r = obj(raw);
  const t = obj(r.total);
  const reasons = obj(t.reasons);
  const sure = obj(t.sure);
  const unclear = obj(t.unclear);
  return {
    zones: (Array.isArray(r.zones) ? r.zones : []).map((z) => {
      const row = obj(z);
      const w = count(row.weight);
      return {
        id: typeof row.id === "string" ? row.id : null,
        who: typeof row.who === "string" ? row.who : null,
        enabled: row.enabled === true,
        weight: (w === 1 || w === 3 ? w : 2) as 1 | 2 | 3,
        found: count(row.found),
        sent: count(row.sent),
        replied: count(row.replied),
        saidNo: count(row.saidNo),
        bounced: count(row.bounced),
        notFit: count(row.notFit),
      };
    }),
    total: {
      found: count(t.found),
      sent: count(t.sent),
      replied: count(t.replied),
      saidNo: count(t.saidNo),
      bounced: count(t.bounced),
      notFit: count(t.notFit),
      won: count(t.won),
      reasons: {
        wrong_kind: count(reasons.wrong_kind),
        too_big: count(reasons.too_big),
        wrong_place: count(reasons.wrong_place),
        other: count(reasons.other),
      },
      sure: { sent: count(sure.sent), bounced: count(sure.bounced) },
      unclear: { sent: count(unclear.sent), bounced: count(unclear.bounced) },
    },
  };
}

export const EMPTY_NUMBERS: Numbers = readNumbers(null);

/** "12%", or "" when there is nothing to divide by. */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return "";
  return `${Math.round((part / whole) * 100)}%`;
}

/** What the radar does with a zone, in a few words; "" for the usual share. */
export function weightLabel(
  z: Pick<ZoneNumbers, "weight" | "enabled" | "id">,
): string {
  if (!z.id) return "Removed";
  if (!z.enabled) return "Off";
  return z.weight === 3
    ? "Looks here more"
    : z.weight === 1
      ? "Looks here less"
      : "";
}

const REASON_WORDS: Record<keyof NotFitReasons, string> = {
  wrong_kind: "wrong kind of business",
  too_big: "too big",
  wrong_place: "wrong place",
  other: "other",
};

/** "Not a fit: 8 wrong kind of business, 2 too big." or null when there were none. */
export function reasonLine(r: NotFitReasons): string | null {
  const parts = (Object.keys(REASON_WORDS) as (keyof NotFitReasons)[])
    .filter((k) => r[k] > 0)
    .map((k) => `${r[k]} ${REASON_WORDS[k]}`);
  return parts.length ? `Not a fit: ${parts.join(", ")}.` : null;
}

/** Unclear addresses that bounce this often hurt the founder's Gmail (spec 07 §4): 10% or more over 20 or more. */
export const UNCLEAR_WARN = { sent: 20, share: 0.1 } as const;

export function unclearWarning(n: Numbers): string | null {
  const { sent, bounced } = n.total.unclear;
  if (sent < UNCLEAR_WARN.sent || bounced < sent * UNCLEAR_WARN.share)
    return null;
  return `Unclear addresses bounced ${percent(bounced, sent)} in the last 30 days. Above 10% can hurt your Gmail's reputation: send the Sure ones first.`;
}
