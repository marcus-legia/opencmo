import type { SendingHealth } from "./health";
import type { RadarNumbers } from "./numbers";
import type { Conversation } from "./replies";

/**
 * What the Email agent's Radar tab shows (cold outreach specs 01 and 02): the radar's settings, its zones, the people
 * it found, and one status line that always tells the truth (spec 01 §1). Pure, so `view.check.ts` reads every line.
 */

/**
 * Every way of searching the model picks (spec 08 §4; `outreach_sources()` in SQL, `PICKED` in the
 * worker). The radar's own `similar` (accounts next to a customer who replied) is never picked, so it is not here.
 */
export const ZONE_SOURCES = [
  "maps",
  "google",
  "instagram",
  "tiktok",
  "meta_ads",
  "hiring",
  "news",
  "fb_events",
  "youtube",
  "reddit",
  "launches",
] as const;
export type ZoneSource = (typeof ZONE_SOURCES)[number];
export const PER_DAY_MAX = 500;
export const MAX_ZONES = 12;
export const MAX_PLANS = 6;
export const MAX_PLACES = 20;

export type RadarStatus =
  | "idle"
  | "reading"
  | "running"
  | "enough"
  | "waiting_for_you"
  | "no_credits"
  | "short"
  | "failed"
  | "off";

/** A place the radar looks in (spec 08 §3): a country, a region or a city. */
export type RadarPlace = {
  id: string;
  name: string;
  level: "country" | "region" | "city";
  /** "Austin, Texas", "England, United Kingdom". */
  label: string;
};

export type RadarSettings = {
  enabled: boolean;
  perDay: number;
  location: string | null;
  /** Where the radar looks, top first; empty: the founder's location, else the whole US (`whereLabel`). */
  scope: RadarPlace[];
  status: RadarStatus;
  /** `more`: the radar stopped with pages still unread; it goes on there tomorrow. */
  detail: {
    found?: number;
    need?: number;
    waiting?: number;
    error?: string;
    more?: boolean;
  };
  edited: boolean;
};

export type RadarPlan = { source: ZoneSource; query: string; enabled: boolean };

export type RadarZone = {
  id: string;
  who: string;
  why: string;
  /** The ways this zone searches, one to six. */
  plans: RadarPlan[];
  /** Its own places; null: the radar's. */
  scope: RadarPlace[] | null;
  enabled: boolean;
};

export type RadarPerson = {
  id: string;
  name: string;
  site: string;
  sourceUrl: string | null;
  signal: string;
  personName: string | null;
  email: string | null;
  label: "sure" | "unclear" | null;
  emailSource: string;
  state:
    | "unchecked"
    | "waiting"
    | "set_aside"
    | "dropped"
    | "sent"
    | "skipped"
    | "not_fit";
  /** From their own website, one line each (2026-12-25); null: not read, or nothing sure to say. */
  about: string | null;
  why: string | null;
  /** Why Ferreto set them aside. */
  fitReason: string | null;
  dropReason: string | null;
  notFitReason: NotFitReason | null;
  /** Other addresses the radar saw on the same site; the founder can write to one instead. */
  backups: string[];
  zoneId: string | null;
  zone: string | null;
  createdAt: string;
  /** The first email (spec 04); `edited`: the founder's own words, never written over. */
  draft: { subject: string; body: string; edited: boolean } | null;
  /** Gmail never confirmed the first email: the founder says if it is in their Sent folder before anything goes. */
  unconfirmed: boolean;
};

export type RadarView = {
  /** The founder can keep notes on a person (`lib/watch/flag.ts`). */
  notes?: boolean;
  settings: RadarSettings;
  zones: RadarZone[];
  people: RadarPerson[];
  /** People with an address the founder has not looked at yet. */
  waiting: number;
  /** How many sit behind each filter of the Drafts tab (spec 03 §3). */
  counts: PeopleCounts;
  /** Spec 05: the founder's Gmail (null: not connected), signature, block list, and today's cold emails against the most that may go. */
  mailbox: { address: string; disconnected: boolean } | null;
  signature: string | null;
  /** Under the signature of every cold email (CAN-SPAM); no first email or follow-up goes out without both. */
  postalAddress: string | null;
  /** An email the moment someone writes back. */
  replyAlerts: boolean;
  blocks: string[];
  sending: SendingHealth;
  /** Spec 06: everyone written to, for the Replies tab (newest activity first). */
  conversations: Conversation[];
  /** Spec 07: what came of the first emails, per zone, for the Numbers tab. */
  numbers: RadarNumbers;
  /** Ferreto is writing first emails right now (spec 04). */
  drafting: boolean;
  /** Ferreto is reading the founder's website into zones right now. */
  reading: boolean;
  /** The founder onboarded with a website, so there is something to read. */
  hasSite: boolean;
  /** The Product document names nothing they sell, so no first email is written until they say (`outreach_draft`). */
  needsServices: boolean;
};

export const DEFAULT_SETTINGS: RadarSettings = {
  enabled: true,
  perDay: 10,
  location: null,
  scope: [],
  status: "idle",
  detail: {},
  edited: false,
};

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** The free search ended, one way or another; a failed one runs again on its own. */
const FREE_LOOK_OVER: RadarStatus[] = ["enough", "short", "waiting_for_you", "no_credits"];

/** The status line (spec 01 §1). */
export function statusLine(
  view: Pick<
    RadarView,
    "settings" | "zones" | "waiting" | "reading" | "hasSite"
  >,
  /** Never added credits: the one free search is all there is, so no line promises another. */
  demo = false,
): string {
  const { settings } = view;
  if (!settings.enabled || settings.status === "off")
    return "The radar is off.";
  if (view.reading) return "Reading your website to see who buys from you…";
  if (!view.zones.some((z) => z.enabled)) {
    return view.hasSite
      ? "No zones yet. Add one, or let Ferreto read your website again."
      : "No zones yet. Add the kinds of customers to look for.";
  }
  const found = settings.detail.found ?? 0;
  if (demo && FREE_LOOK_OVER.includes(settings.status)) {
    // Two of these statuses carry no `found`; people in the list were found all the same.
    const any = found > 0 || view.waiting > 0 || (settings.detail.waiting ?? 0) > 0;
    return any ? "Your free search is done. Add credits and it goes on every morning." : "Your free search found nobody. Add credits and it goes on every morning.";
  }
  switch (settings.status) {
    case "running":
      return `Searching: ${people(found)} found so far.`;
    case "enough":
      return `Enough people for today. The next search is tomorrow morning.`;
    case "waiting_for_you":
      return `Resting: ${people(view.waiting || settings.detail.waiting || 0)} wait for you to look at them.`;
    case "no_credits":
      return "Stopped: you are out of credits.";
    case "short": {
      const head =
        found > 0 ? `Only ${people(found)} today.` : "Nobody new today.";
      return settings.detail.more
        ? `${head} Tomorrow the radar goes on from where it stopped.`
        : `${head} It has read every place it can: add a place or a way to search.`;
    }
    case "failed":
      return "The search stopped before it finished. It tries again on its own.";
    default:
      return "The first search starts soon.";
  }
}

/** Everywhere, for a radar with no place chosen: each source of the worker falls back to it (`_country`, `_maps`). */
export const ANYWHERE = "All of the US";

/** Where the radar really looks today, in a few words. */
export function whereLabel(
  view: Pick<RadarView, "settings" | "zones">,
): string {
  const { scope, location } = view.settings;
  if (scope.length) return scope.map((p) => p.label).join(" · ");
  const on = view.zones.filter((z) => z.enabled);
  if (on.length && on.every((z) => z.scope?.length))
    return "Set for each zone";
  return location ? `Around ${location}` : ANYWHERE;
}

/** The word beside the agent's name: "Active" only while the radar really searches. */
export function radarState(
  view: Pick<RadarView, "settings" | "zones" | "reading">,
  demo = false,
): "Active" | "Off" | "Stopped" | "Not set up" | "Demo" {
  const { enabled, status } = view.settings;
  if (!enabled || status === "off") return "Off";
  if (view.reading) return "Active";
  if (!view.zones.some((z) => z.enabled)) return "Not set up";
  if (demo && FREE_LOOK_OVER.includes(status)) return "Demo";
  return status === "no_credits" ? "Stopped" : "Active";
}

/** The page asks Ferreto to read the website on its own (no button) when there is nothing else to show. */
export function shouldReadSite(
  view: Pick<RadarView, "settings" | "zones" | "reading" | "hasSite">,
): boolean {
  return (
    view.settings.enabled &&
    view.hasSite &&
    !view.reading &&
    view.zones.length === 0 &&
    !view.settings.edited
  );
}

/**
 * The Drafts tab's lists (spec 03 §3, §4): who waits, and the two ways off that list (owner, 2026-12-26: five were too
 * many). Set aside is Ferreto's choice (not a fit, or no address that works); Skipped is the founder's. The card says
 * which. Everyone written to is on the Replies tab (spec 06).
 */
export const PEOPLE_TABS = ["waiting", "set_aside", "skipped"] as const;
export type PeopleTab = (typeof PEOPLE_TABS)[number];
export const PEOPLE_TAB_LABEL: Record<PeopleTab, string> = {
  waiting: "Waiting",
  set_aside: "Set aside",
  skipped: "Skipped",
};

/** How many people are in each state off the waiting list, as the database counts them. */
export type PeopleCounts = Record<
  PeopleTab | "not_fit" | "dropped",
  number
>;
const TAB_STATES: Record<PeopleTab, RadarPerson["state"][]> = {
  waiting: ["waiting", "unchecked"],
  set_aside: ["set_aside", "dropped"],
  skipped: ["skipped", "not_fit"],
};
export function tabCount(counts: PeopleCounts, tab: PeopleTab): number {
  if (tab === "set_aside") return counts.set_aside + counts.dropped;
  if (tab === "skipped") return counts.skipped + counts.not_fit;
  return counts.waiting;
}

/** Not a fit asks for one optional reason, kept for the radar to learn from (spec 07). */
export const NOT_FIT_REASONS = [
  "wrong_kind",
  "too_big",
  "wrong_place",
  "other",
] as const;
export type NotFitReason = (typeof NOT_FIT_REASONS)[number];
export const NOT_FIT_LABEL: Record<NotFitReason, string> = {
  wrong_kind: "Wrong kind of business",
  too_big: "Too big",
  wrong_place: "Wrong place",
  other: "Something else",
};

export type PeopleFilter = {
  tab: PeopleTab;
  zone: string | "all";
  label: "all" | "sure" | "unclear";
};
export const ALL_PEOPLE: PeopleFilter = {
  tab: "waiting",
  zone: "all",
  label: "all",
};

const inTab = (p: RadarPerson, tab: PeopleTab) =>
  TAB_STATES[tab].includes(p.state);

/**
 * The people one filter shows, newest first, numbered #1 from the top like Sales and Post (rule of 23/11): a new
 * person takes #1 and the others move down.
 */
export function filterPeople(
  people: RadarPerson[],
  filter: PeopleFilter,
): { n: number; person: RadarPerson }[] {
  return people
    .filter((p) => inTab(p, filter.tab))
    .filter((p) => filter.zone === "all" || p.zoneId === filter.zone)
    .filter((p) => filter.label === "all" || p.label === filter.label)
    .sort((a, b) =>
      a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0,
    )
    .map((person, i) => ({ n: i + 1, person }));
}

/** The page asks for first emails on its own (no button) when someone waits without one and none are being written. */
export function shouldDraft(
  view: Pick<RadarView, "people" | "drafting" | "needsServices">,
): boolean {
  return (
    !view.drafting &&
    !view.needsServices &&
    view.people.some(
      (p) =>
        (p.state === "waiting" || p.state === "unchecked") && p.draft === null,
    )
  );
}

/**
 * An email Ferreto wrote with nothing from their website: it did not open, or said nothing sure (`cleanLook` leaves both
 * lines empty). The card says so, because the email is general and nobody checked the fit. Gone once the founder edits it.
 */
export function siteNotUsed(
  p: Pick<RadarPerson, "state" | "draft" | "about" | "why">,
): boolean {
  return (
    (p.state === "waiting" || p.state === "unchecked") &&
    p.draft !== null &&
    !p.draft.edited &&
    p.about === null &&
    p.why === null
  );
}

/** What Send adds under every email (spec 05 §4); the same words as `outreach_send_begin`. */
export const STOP_LINE = `If this isn't relevant, just reply "no" and I won't write again.`;

/** What a cold email still needs before it may go out; the same rule as `outreach_send_begin`. */
export function senderMissing(
  view: Pick<RadarView, "signature" | "postalAddress">,
): string | null {
  const parts = [
    view.signature ? null : "signature",
    view.postalAddress ? null : "postal address",
  ].filter(Boolean);
  return parts.length ? parts.join(" and ") : null;
}

/** What goes under the founder's words, as `outreach_send_begin` and `outreach_reply_begin` write it. */
export function emailTail(
  view: Pick<RadarView, "signature" | "postalAddress">,
  cold: boolean,
): string {
  const sign = [view.signature, cold ? view.postalAddress : null]
    .filter(Boolean)
    .join("\n");
  return [sign, cold ? STOP_LINE : null].filter(Boolean).join("\n\n");
}

/**
 * How long a send Zernio never answered can be resumed under its key (Zernio keeps one for 24 hours); the same as
 * `outreach_send_unanswered` in SQL. After that the founder says if it went out.
 */
export const SEND_RESUMES_HOURS = 23;
export function isUnconfirmed(
  message: { status: string; created_at: string },
  now: number = Date.now(),
): boolean {
  return (
    message.status === "sending" &&
    now - Date.parse(message.created_at) >= SEND_RESUMES_HOURS * 3_600_000
  );
}
