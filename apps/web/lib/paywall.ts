/**
 * The hard paywall (owner, 2026-11-30; plan opencmo-internal docs/cmo/2026-11-30-hard-paywall-trial.md). A founder
 * without a plan goes through the setup tour, then sees what the sample scan and the first drafts found, most of it
 * locked, and starts a 3-day trial to open it. What is locked never leaves the server: the paywall's reader sends the
 * first two people and the first post whole, and of the rest only how many there are and a first line cut short.
 */

/** Where a founder without a plan may be: on the tour, at the paywall, or anywhere (they have a plan). */
export type AccessGate = "tour" | "paywall" | null;

/**
 * `cmo_paid` (a paid plan, or a positive balance from a pack) opens the app; otherwise the tour until it is finished,
 * then the paywall.
 */
export function accessGate(input: { plan: string | null; credits: number | null; setupDoneAt: string | null }): AccessGate {
  const paid = input.plan === "starter" || input.plan === "creator" || (input.credits ?? 0) > 0;
  if (paid) return null;
  return input.setupDoneAt ? "paywall" : "tour";
}

/** The paths a founder on the tour may open; everything else sends them back to it. */
export function tourAllows(pathname: string): boolean {
  return pathname === "/app/setup" || pathname.startsWith("/app/setup/");
}

export const SHOWN_PEOPLE = 2;
export const TEASER_CHARS = 70;

export type PaywallPerson = { platform: string; community: string; summary: string; quote: string };
export type PaywallPost = { platform: string; text: string; locked: boolean };
/** The free look at the Email agent (owner, 2026-12-25): one person with the whole email, one line about each other. */
export type PaywallEmail = {
  running: boolean;
  total: number;
  shown: { name: string; about: string | null; why: string | null; subject: string; body: string } | null;
  /** What each other business does; never its name or address. */
  locked: string[];
};
export type PaywallData = {
  email: PaywallEmail | null;
  scan: "running" | "done" | "none";
  people: { total: number; shown: PaywallPerson[] };
  posts: PaywallPost[];
};

type OppRow = { id: string; platform: string; community: string; title: string; score_parts: unknown };
type PostRow = { platform: string; body: unknown };

/** The quote the card shows: the Pain part's evidence, else nothing (never the title, which is not their words). */
export function painQuote(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  const pain = parts.find((p) => p && typeof p === "object" && (p as { label?: unknown }).label === "Pain") as { evidence?: unknown } | undefined;
  // The evidence often carries its own quote marks; the card adds them.
  return typeof pain?.evidence === "string" ? pain.evidence.trim().replace(/^["“”']+|["“”']+$/g, "").trim().slice(0, 400) : "";
}

/** The first line of a locked post, cut short, so the paywall shows there is more without giving it away. */
export function teaser(text: string): string {
  const first = text.split("\n").find((line) => line.trim())?.trim() ?? "";
  return first.length > TEASER_CHARS ? `${first.slice(0, TEASER_CHARS).replace(/\s+\S*$/, "")}…` : first;
}

export function shapePaywall(input: {
  scanStatus: string | null;
  opportunities: OppRow[];
  /** How many there are in all; the rows are capped. */
  total?: number;
  summaries: Map<string, string>;
  posts: PostRow[];
  /** `outreach_preview()`; null when it could not be read. */
  email?: unknown;
}): PaywallData {
  const scan = input.scanStatus === "queued" || input.scanStatus === "running" ? "running" : input.scanStatus ? "done" : "none";
  const shown = input.opportunities.slice(0, SHOWN_PEOPLE).map((o) => ({
    platform: o.platform,
    community: o.community,
    summary: (input.summaries.get(o.id) ?? o.title).slice(0, 300),
    quote: painQuote(o.score_parts),
  }));
  const posts = input.posts.slice(0, 3).flatMap((p, i) => {
    const text = p.body && typeof p.body === "object" && typeof (p.body as { text?: unknown }).text === "string" ? (p.body as { text: string }).text.trim() : "";
    if (!text) return [];
    return [{ platform: p.platform, text: i === 0 ? text : teaser(text), locked: i !== 0 }];
  });
  return { scan, people: { total: Math.max(input.total ?? 0, input.opportunities.length), shown }, posts, email: shapeEmail(input.email) };
}

/** Null when there is nothing to show and nothing coming: a look that found no one leaves no empty box behind. */
export function shapeEmail(raw: unknown): PaywallEmail | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const line = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const s = (r.shown && typeof r.shown === "object" ? r.shown : {}) as Record<string, unknown>;
  const [name, subject, body] = [line(s.name), line(s.subject), line(s.body)];
  const shown = name && subject && body ? { name, about: line(s.about), why: line(s.why), subject, body } : null;
  const running = r.running === true;
  if (!shown && !running) return null;
  return {
    running,
    total: shown ? Math.max(1, typeof r.total === "number" ? r.total : 1) : 0,
    shown,
    locked: shown && Array.isArray(r.locked) ? r.locked.flatMap((v) => line(v) ?? []) : [],
  };
}
