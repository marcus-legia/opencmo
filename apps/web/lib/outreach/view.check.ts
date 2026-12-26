/**
 * The Radar tab's status line, one case per row of spec 01 §1, and when the page reads the website on its own.
 *
 *     cd apps/web && npx tsx lib/outreach/view.check.ts
 */
import assert from "node:assert/strict";
import { EMPTY_NUMBERS } from "./numbers";

import {
  ALL_PEOPLE,
  DEFAULT_SETTINGS,
  filterPeople,
  emailTail,
  senderMissing,
  shouldDraft,
  shouldReadSite,
  siteNotUsed,
  ANYWHERE,
  PEOPLE_TABS,
  radarState,
  statusLine,
  tabCount,
  whereLabel,
  type RadarPerson,
  type RadarView,
  type RadarZone,
} from "./view";

const zone: RadarZone = {
  id: "z",
  who: "Wedding venues",
  why: "",
  plans: [{ source: "maps", query: "wedding venue", enabled: true }],
  scope: null,
  enabled: true,
};
const view = (
  over: Partial<RadarView> & {
    status?: RadarView["settings"]["status"];
    detail?: RadarView["settings"]["detail"];
  } = {},
): RadarView => ({
  settings: {
    ...DEFAULT_SETTINGS,
    status: over.status ?? "idle",
    detail: over.detail ?? {},
    ...over.settings,
  },
  zones: over.zones ?? [zone],
  people: [],
  waiting: over.waiting ?? 0,
  counts: {
    waiting: over.waiting ?? 0,
    set_aside: 0,
    skipped: 0,
    not_fit: 0,
    dropped: 0,
  },
  mailbox: null,
  signature: null,
  postalAddress: null,
  replyAlerts: true,
  blocks: [],
  sending: { sent: 0, cap: 30, ramp: null, pause: null, domain: null },
  conversations: [],
  numbers: { "30": EMPTY_NUMBERS, all: EMPTY_NUMBERS },
  reading: over.reading ?? false,
  drafting: false,
  hasSite: over.hasSite ?? true,
  needsServices: over.needsServices ?? false,
});

assert.equal(
  statusLine(view({ status: "running", detail: { found: 12 } })),
  "Searching: 12 people found so far.",
);
assert.equal(
  statusLine(view({ status: "enough" })),
  "Enough people for today. The next search is tomorrow morning.",
);
assert.equal(
  statusLine(view({ status: "waiting_for_you", waiting: 30 })),
  "Resting: 30 people wait for you to look at them.",
);
assert.equal(
  statusLine(view({ status: "no_credits" })),
  "Stopped: you are out of credits.",
);
assert.equal(
  statusLine(view({ status: "short", detail: { found: 9, more: true } })),
  "Only 9 people today. Tomorrow the radar goes on from where it stopped.",
);
assert.equal(
  statusLine(view({ status: "short", detail: { found: 1 } })),
  "Only 1 person today. It has read every place it can: add a place or a way to search.",
);
assert.equal(
  statusLine(
    view({ status: "off", settings: { ...DEFAULT_SETTINGS, enabled: false } }),
  ),
  "The radar is off.",
);
assert.equal(
  statusLine(view({ reading: true })),
  "Reading your website to see who buys from you…",
);
assert.match(statusLine(view({ zones: [] })), /^No zones yet/);
assert.match(
  statusLine(view({ zones: [{ ...zone, enabled: false }] })),
  /^No zones yet/,
  "switched-off zones search nothing",
);

// The word beside the name and the place never claim more, or less, than the radar does.
// Demo mode had its one free search: nothing says it is active or searches tomorrow. A failed one does run again.
assert.match(statusLine(view({ status: "enough", detail: { found: 3 } }), true), /^Your free search is done\. Add credits/);
assert.match(statusLine(view({ status: "short" }), true), /found nobody/);
assert.match(statusLine(view({ status: "no_credits", waiting: 3 }), true), /^Your free search is done/, "people waiting were found");
assert.match(statusLine(view({ status: "waiting_for_you", detail: { waiting: 10 } }), true), /^Your free search is done/);
assert.match(statusLine(view({ status: "failed" }), true), /tries again on its own/);
assert.equal(radarState(view({ status: "enough" }), true), "Demo");
assert.equal(radarState(view({ status: "running" }), true), "Active");
assert.equal(radarState(view()), "Active");
assert.equal(radarState(view({ status: "waiting_for_you" })), "Active");
assert.equal(radarState(view({ status: "no_credits" })), "Stopped");
assert.equal(radarState(view({ zones: [] })), "Not set up");
assert.equal(radarState(view({ zones: [], reading: true })), "Active");
assert.equal(
  radarState(view({ settings: { ...DEFAULT_SETTINGS, enabled: false } })),
  "Off",
);
const texas = {
  id: "tx",
  name: "Texas",
  level: "region" as const,
  label: "Texas",
};
assert.equal(whereLabel(view()), ANYWHERE, "no place chosen still searches");
assert.equal(
  whereLabel(view({ settings: { ...DEFAULT_SETTINGS, location: "Austin" } })),
  "Around Austin",
);
assert.equal(
  whereLabel(view({ settings: { ...DEFAULT_SETTINGS, scope: [texas] } })),
  "Texas",
);
assert.equal(
  whereLabel(view({ zones: [{ ...zone, scope: [texas] }] })),
  "Set for each zone",
);

// Reading the site on its own: only with a site, no zones, nothing running, and a list the founder never edited.
assert.equal(shouldReadSite(view({ zones: [] })), true);
assert.equal(shouldReadSite(view({ zones: [], reading: true })), false);
assert.equal(shouldReadSite(view({ zones: [], hasSite: false })), false);
assert.equal(
  shouldReadSite(
    view({ zones: [], settings: { ...DEFAULT_SETTINGS, edited: true } }),
  ),
  false,
  "an emptied list is the founder's choice",
);
assert.equal(shouldReadSite(view()), false);

// The Drafts tab (spec 03): newest on top as #1, filters by state, zone and label; dropped people stay out of Waiting.
const person = (id: string, over: Partial<RadarPerson>): RadarPerson => ({
  id,
  name: id,
  site: `${id}.test`,
  about: null,
  why: null,
  fitReason: null,
  sourceUrl: null,
  signal: "",
  personName: null,
  email: `hi@${id}.test`,
  label: "sure",
  emailSource: "",
  state: "waiting",
  dropReason: null,
  notFitReason: null,
  backups: [],
  zoneId: "z",
  zone: "Wedding venues",
  createdAt: "2026-12-22T08:00:00Z",
  draft: null,
  unconfirmed: false,
  ...over,
});
const people = [
  person("old", { createdAt: "2026-12-20T08:00:00Z" }),
  person("new", {
    createdAt: "2026-12-22T09:00:00Z",
    label: "unclear",
    state: "unchecked",
  }),
  person("other-zone", { zoneId: "y", createdAt: "2026-12-21T08:00:00Z" }),
  person("gone", {
    state: "dropped",
    email: null,
    label: null,
    dropReason: "no address on the site",
  }),
  person("skipped", { state: "skipped" }),
];
assert.deepEqual(
  filterPeople(people, ALL_PEOPLE).map(({ n, person: p }) => `${n}:${p.id}`),
  ["1:new", "2:other-zone", "3:old"],
);
assert.deepEqual(
  filterPeople(people, { ...ALL_PEOPLE, zone: "z" }).map(
    ({ person: p }) => p.id,
  ),
  ["new", "old"],
);
assert.deepEqual(
  filterPeople(people, { ...ALL_PEOPLE, label: "sure" }).map(
    ({ person: p }) => p.id,
  ),
  ["other-zone", "old"],
);
assert.deepEqual(
  filterPeople(
    [...people, person("bad-fit", { state: "set_aside" })],
    { ...ALL_PEOPLE, tab: "set_aside" },
  )
    .map(({ person: p }) => p.id)
    .sort(),
  ["bad-fit", "gone"],
  "both are Ferreto's choice",
);
assert.deepEqual(
  PEOPLE_TABS.map((tab) =>
    tabCount(
      { waiting: 6, set_aside: 1, skipped: 2, not_fit: 4, dropped: 8 },
      tab,
    ),
  ),
  [6, 9, 6],
  "nobody is lost when lists are joined",
);
assert.deepEqual(
  filterPeople(
    [...people, person("no", { state: "not_fit" })],
    { ...ALL_PEOPLE, tab: "skipped" },
  )
    .map(({ person: p }) => p.id)
    .sort(),
  ["no", "skipped"],
);

// Spec 04: first emails are asked for on their own when someone waits without one and none are being written.
assert.equal(shouldDraft({ people, drafting: false, needsServices: false }), true);
assert.equal(shouldDraft({ people, drafting: true, needsServices: false }), false);
assert.equal(shouldDraft({ people, drafting: false, needsServices: true }), false, "they say what they sell first");
assert.equal(
  shouldDraft({
    people: people.map((p) => ({
      ...p,
      draft: { subject: "s", body: "b", edited: false },
    })),
    drafting: false,
    needsServices: false,
  }),
  false,
);
assert.equal(
  shouldDraft({
    people: [person("gone", { state: "dropped" })],
    drafting: false,
    needsServices: false,
  }),
  false,
  "nobody to write to",
);

// An email with nothing from their website says so, until the founder makes it theirs.
const general = { state: "waiting", about: null, why: null, draft: { subject: "Hi", body: "Hello", edited: false } } as const;
assert.equal(siteNotUsed(general), true);
assert.equal(siteNotUsed({ ...general, about: "Plans company events." }), false);
assert.equal(siteNotUsed({ ...general, draft: null }), false, "not written yet");
assert.equal(siteNotUsed({ ...general, draft: { ...general.draft, edited: true } }), false);
assert.equal(siteNotUsed({ ...general, state: "sent" }), false);

console.log("outreach view: ok");

// No cold email without the founder's signature and postal address; an answer in a conversation needs neither line.
assert.equal(senderMissing({ signature: null, postalAddress: null }), "signature and postal address");
assert.equal(senderMissing({ signature: "Marcus", postalAddress: null }), "postal address");
const sender = { signature: "Marcus\nFerreto", postalAddress: "PO Box 12, Austin, TX 78701" };
assert.equal(senderMissing(sender), null);
assert.match(emailTail(sender, true), /^Marcus\nFerreto\nPO Box 12, Austin, TX 78701\n\nIf this isn't relevant/);
assert.equal(emailTail(sender, false), "Marcus\nFerreto");
