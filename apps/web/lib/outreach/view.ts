/**
 * What the Email agent's Radar tab shows (cold outreach specs 01 and 02): the radar's settings, its zones, the people
 * it found, and one status line that always tells the truth (spec 01 §1). Pure, so `view.check.ts` reads every line.
 */

export const ZONE_SOURCES = ["maps", "launches", "hiring"] as const;
export type ZoneSource = (typeof ZONE_SOURCES)[number];
export const SOURCE_LABEL: Record<ZoneSource, string> = { maps: "Google Maps", launches: "New launches", hiring: "Job posts" };
export const PER_DAY_MAX = 500;
export const MAX_ZONES = 12;

export type RadarStatus = "idle" | "reading" | "running" | "enough" | "waiting_for_you" | "no_credits" | "short" | "failed" | "off";

export type RadarSettings = {
  enabled: boolean;
  perDay: number;
  location: string | null;
  status: RadarStatus;
  detail: { found?: number; need?: number; waiting?: number; error?: string };
  edited: boolean;
};

export type RadarZone = { id: string; who: string; why: string; source: ZoneSource; query: string; location: string | null; enabled: boolean };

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
  zone: string | null;
  createdAt: string;
};

export type RadarView = {
  settings: RadarSettings;
  zones: RadarZone[];
  people: RadarPerson[];
  /** People with an address the founder has not looked at yet. */
  waiting: number;
  /** Ferreto is reading the founder's website into zones right now. */
  reading: boolean;
  /** The founder onboarded with a website, so there is something to read. */
  hasSite: boolean;
};

export const DEFAULT_SETTINGS: RadarSettings = { enabled: true, perDay: 30, location: null, status: "idle", detail: {}, edited: false };

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

/** The status line (spec 01 §1). */
export function statusLine(view: Pick<RadarView, "settings" | "zones" | "waiting" | "reading" | "hasSite">): string {
  const { settings } = view;
  if (!settings.enabled || settings.status === "off") return "The radar is off.";
  if (view.reading) return "Reading your website to see who buys from you…";
  if (!view.zones.some((z) => z.enabled)) {
    return view.hasSite ? "No zones yet. Add one, or let Ferreto read your website again." : "No zones yet. Add the kinds of customers to look for.";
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
    case "short":
      return found > 0 ? `Only ${people(found)} today. Adding a zone finds more.` : "Nobody new today. Adding a zone finds more.";
    case "failed":
      return "Today's search stopped before it finished. It tries again tomorrow.";
    default:
      return "The first search starts soon.";
  }
}

/** The page asks Ferreto to read the website on its own (no button) when there is nothing else to show. */
export function shouldReadSite(view: Pick<RadarView, "settings" | "zones" | "reading" | "hasSite">): boolean {
  return view.settings.enabled && view.hasSite && !view.reading && view.zones.length === 0 && !view.settings.edited;
}
