/** What the Competitors page shows, shared by the server, the page and Claude's tools. Pure; `page.check.ts` runs it. */

/** `SIGNALS` below says each in words. `year`: the newest year in the footer. */
export type Signal = { id: "no_https" | "not_mobile" | "old_footer" | "no_description"; year?: number };

export type WatchCustomer = {
  id: string;
  competitorId: string;
  competitor: string;
  name: string;
  site: string | null;
  how: "credit" | "linked" | "case_study" | "logo";
  evidence: string;
  evidenceUrl: string;
  signals: Signal[];
  hasEmail: boolean;
  /** Their own website was read. */
  read: boolean;
  /** When the competitor's name left their website. */
  goneAt: string | null;
  onList: boolean;
  /** They, or their whole domain, are on the founder's block list. */
  blocked: boolean;
};
export type WatchChange = {
  id: string;
  competitorId: string;
  competitor: string;
  kind: "price" | "added" | "removed" | "rewritten" | "new_customer" | "credit_gone";
  text: string;
  url: string;
  site: string | null;
  at: string;
};
export type WatchCompetitor = {
  id: string;
  name: string;
  site: string;
  price: string | null;
  offer: string | null;
  customers: number;
  pages: number;
  /** The last page of theirs that was read; null: none yet. */
  readAt: string | null;
  problem: string | null;
};
export type WatchIdea = { site: string; name: string; businesses: number; examples: string[] };
/** `addPrice`: what putting a business on the list costs at most, in thousandths of a credit. */
export type WatchView = { open: boolean; addPrice: number | null; competitors: WatchCompetitor[]; customers: WatchCustomer[]; changes: WatchChange[]; ideas: WatchIdea[] };

const SIGNAL_IDS = new Set<unknown>(["no_https", "not_mobile", "old_footer", "no_description"] satisfies Signal["id"][]);
/** `competitor_customers.signals`. */
export const readSignals = (raw: unknown): Signal[] => (Array.isArray(raw) ? raw.filter((s): s is Signal => SIGNAL_IDS.has((s as Signal | null)?.id)) : []);

/** The note that goes with a business on the founder's list, and into its first email: what was seen, never who they work with. */
export const addNoteOf = (signals: Signal[]): string => (signals.length ? `Seen on their website: ${signals.map(signalText).join(", ").toLowerCase()}.` : "");

export function signalText(signal: Signal): string {
  switch (signal.id) {
    case "no_https":
      return "No secure connection";
    case "not_mobile":
      return "Not set up for phones";
    case "old_footer":
      return signal.year ? `Footer still says ${signal.year}` : "Old year in the footer";
    case "no_description":
      return "No description for search";
  }
}

const WEIGHT: Record<Signal["id"], number> = { no_https: 3, not_mobile: 3, old_footer: 2, no_description: 1 };

/** How much there is to say to them: a competitor's name that left their site first, then what an agency could fix. */
export const reasonScore = (c: Pick<WatchCustomer, "goneAt" | "signals">): number => (c.goneAt ? 10 : 0) + c.signals.reduce((n, s) => n + (WEIGHT[s.id] ?? 0), 0);

/** The ones with a reason to write, the strongest first; people already on the list stay at the end. */
export function worthWriting(customers: WatchCustomer[]): WatchCustomer[] {
  return customers
    .filter((c) => c.site && !c.blocked && reasonScore(c) > 0)
    .sort((a, b) => Number(a.onList) - Number(b.onList) || Number(b.hasEmail) - Number(a.hasEmail) || reasonScore(b) - reasonScore(a) || a.name.localeCompare(b.name));
}

/** Only what was seen. The name leaving a site does not say that they left the agency. */
export function whyLine(c: Pick<WatchCustomer, "goneAt" | "how" | "competitor">): string {
  if (c.goneAt) return `Their website no longer names ${c.competitor}`;
  if (c.how === "credit") return `Their website names ${c.competitor}`;
  if (c.how === "case_study") return `${c.competitor} tells their story`;
  return `Shown by ${c.competitor}`;
}

export const CHANGE_LABEL: Record<WatchChange["kind"], string> = {
  price: "Price",
  added: "New text",
  removed: "Removed",
  rewritten: "New page",
  new_customer: "New customer",
  credit_gone: "Name removed",
};
