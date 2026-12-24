import type { RadarNumbers } from "./numbers";
import type { Conversation } from "./replies";

/**
 * What the Email agent's Radar tab shows (cold outreach specs 01 and 02): the radar's settings, its zones, the people
 * it found, and one status line that always tells the truth (spec 01 §1). Pure, so `view.check.ts` reads every line.
 */

/**
 * Every way of searching a founder or the model picks (spec 08 §4; `outreach_sources()` in SQL, `PICKED` in the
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
/** The kind of place only, never what the radar found there (the secret rule, 2026-12-22). */
export const SOURCE_LABEL: Record<ZoneSource, string> = {
  maps: "Google Maps",
  google: "Google",
  instagram: "Instagram",
  tiktok: "TikTok",
  meta_ads: "Facebook & Instagram ads",
  hiring: "Job posts",
  news: "News",
  fb_events: "Facebook events",
  youtube: "YouTube",
  reddit: "Reddit",
  launches: "New launches",
};
/** What a search means for each source, for the zone editor. */
export const SOURCE_HINT: Record<ZoneSource, string> = {
  maps: "What you'd type in Google Maps: wedding venue",
  google: "What you'd type in Google: association annual conference",
  instagram: "A kind of account: wedding photographer",
  tiktok: "What their videos are about: custom cakes",
  meta_ads: "Words in their ads: dental implants",
  hiring: "A job title: event manager",
  news: "What a business does that makes news: opens new clinic",
  fb_events: "A kind of event: conference",
  youtube: "A kind of channel: photography business",
  reddit: "Words in a post: my bakery",
  launches: "Words in a launch post, or * for any",
};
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
  /** Where the radar looks, top first; empty: nowhere chosen yet (the founder's location is the fallback). */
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
  state: "unchecked" | "waiting" | "dropped" | "sent" | "skipped" | "not_fit";
  dropReason: string | null;
  notFitReason: NotFitReason | null;
  /** Other addresses the radar saw on the same site; the founder can write to one instead. */
  backups: string[];
  zoneId: string | null;
  zone: string | null;
  createdAt: string;
  /** The first email (spec 04); `edited`: the founder's own words, never written over. */
  draft: { subject: string; body: string; edited: boolean } | null;
};

export type RadarView = {
  settings: RadarSettings;
  zones: RadarZone[];
  people: RadarPerson[];
  /** People with an address the founder has not looked at yet. */
  waiting: number;
  /** How many sit behind each filter of the Drafts tab (spec 03 §3). */
  counts: Record<PeopleTab, number>;
  /** Spec 05: the founder's Gmail (null: not connected), signature, block list, and today's sends against the cap. */
  mailbox: { address: string; disconnected: boolean } | null;
  signature: string | null;
  blocks: string[];
  sending: { sent: number; cap: number };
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
};

export const DEFAULT_SETTINGS: RadarSettings = {
  enabled: true,
  perDay: 30,
  location: null,
  scope: [],
  status: "idle",
  detail: {},
  edited: false,
};

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** The status line (spec 01 §1). */
export function statusLine(
  view: Pick<
    RadarView,
    "settings" | "zones" | "waiting" | "reading" | "hasSite"
  >,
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
      return "Today's search stopped before it finished. It tries again tomorrow.";
    default:
      return "The first search starts soon.";
  }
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

/** The Drafts tab's filters (spec 03 §3, §4). Everyone written to is on the Replies tab (spec 06). */
export const PEOPLE_TABS = [
  "waiting",
  "skipped",
  "not_fit",
  "dropped",
] as const;
export type PeopleTab = (typeof PEOPLE_TABS)[number];
export const PEOPLE_TAB_LABEL: Record<PeopleTab, string> = {
  waiting: "Waiting",
  skipped: "Skipped",
  not_fit: "Not a fit",
  dropped: "Dropped",
};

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
  tab === "waiting"
    ? p.state === "waiting" || p.state === "unchecked"
    : p.state === tab;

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
  view: Pick<RadarView, "people" | "drafting">,
): boolean {
  return (
    !view.drafting &&
    view.people.some(
      (p) =>
        (p.state === "waiting" || p.state === "unchecked") && p.draft === null,
    )
  );
}

/** What Send adds under every email (spec 05 §4); the same words as `outreach_send_begin`. */
export const STOP_LINE = `If this isn't relevant, just reply "no" and I won't write again.`;
