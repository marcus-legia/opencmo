/**
 * The Radar tab's status line, one case per row of spec 01 §1, and when the page reads the website on its own.
 *
 *     cd apps/web && npx tsx lib/outreach/view.check.ts
 */
import assert from "node:assert/strict";

import { DEFAULT_SETTINGS, shouldReadSite, statusLine, type RadarView, type RadarZone } from "./view";

const zone: RadarZone = { id: "z", who: "Wedding venues", why: "", source: "maps", query: "wedding venue", location: null, enabled: true };
const view = (over: Partial<RadarView> & { status?: RadarView["settings"]["status"]; detail?: RadarView["settings"]["detail"] } = {}): RadarView => ({
  settings: { ...DEFAULT_SETTINGS, status: over.status ?? "idle", detail: over.detail ?? {}, ...over.settings },
  zones: over.zones ?? [zone],
  people: [],
  waiting: over.waiting ?? 0,
  reading: over.reading ?? false,
  hasSite: over.hasSite ?? true,
});

assert.equal(statusLine(view({ status: "running", detail: { found: 12 } })), "Searching: 12 people found so far.");
assert.equal(statusLine(view({ status: "enough" })), "Enough people for today. The next search is tomorrow morning.");
assert.equal(statusLine(view({ status: "waiting_for_you", waiting: 30 })), "Resting: 30 people wait for you to look at them.");
assert.equal(statusLine(view({ status: "no_credits" })), "Stopped: you are out of credits.");
assert.equal(statusLine(view({ status: "short", detail: { found: 9 } })), "Only 9 people today. Adding a zone finds more.");
assert.equal(statusLine(view({ status: "short", detail: { found: 1 } })), "Only 1 person today. Adding a zone finds more.");
assert.equal(statusLine(view({ status: "off", settings: { ...DEFAULT_SETTINGS, enabled: false } })), "The radar is off.");
assert.equal(statusLine(view({ reading: true })), "Reading your website to see who buys from you…");
assert.match(statusLine(view({ zones: [] })), /^No zones yet/);
assert.match(statusLine(view({ zones: [{ ...zone, enabled: false }] })), /^No zones yet/, "switched-off zones search nothing");

// Reading the site on its own: only with a site, no zones, nothing running, and a list the founder never edited.
assert.equal(shouldReadSite(view({ zones: [] })), true);
assert.equal(shouldReadSite(view({ zones: [], reading: true })), false);
assert.equal(shouldReadSite(view({ zones: [], hasSite: false })), false);
assert.equal(shouldReadSite(view({ zones: [], settings: { ...DEFAULT_SETTINGS, edited: true } })), false, "an emptied list is the founder's choice");
assert.equal(shouldReadSite(view()), false);

console.log("outreach view: ok");
