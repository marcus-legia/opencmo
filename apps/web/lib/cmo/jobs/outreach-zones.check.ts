/**
 * The outreach zones job without a model or network (cold outreach spec 01 §2): it writes zones and starts the radar,
 * cleans what the model returns (several ways of searching a zone, places from the country down; spec 08), and never rewrites a list the founder edited.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/jobs/outreach-zones.check.ts
 */
import assert from "node:assert/strict";

process.env.OPENCMO_AGENT_FAKE = "1";

import { memoryStore } from "./memory-store";
import { MAX_ZONES, cleanZones } from "./outreach-zones";
import { drainCmoQueue } from "./runner";
import type { Documents } from "./types";

const docs: Documents = { product: { name: "Tentwise", one_liner: "Tents and tables for events." } };

type Source = "maps" | "google" | "instagram" | "launches" | "hiring";
const zone = (who: string, query: string, source: Source = "maps") => ({ who, why: "x", plans: [{ source, query }] });
const base = { location: "", consumers_only: false, office: null, scope: [] };

// Cleaning: empty and duplicate zones go, long words are cut to SQL's limits, at most eight.
const cleaned = cleanZones({
  ...base,
  location: "  Austin, Texas ",
  office: { country: "us", region: "Texas", city: "Austin" },
  scope: [{ country: "US", region: "Texas", city: "" }, { country: "Canada", region: "", city: "" }],
  zones: [zone("Wedding venues", "wedding venue"), zone("Wedding venues", "venue"), zone("", "hotel"), zone("Hotels", "  "),
    zone("x".repeat(300), "q".repeat(400), "hiring"), ...Array.from({ length: 12 }, (_, i) => zone(`Zone ${i}`, `query ${i}`))],
});
assert.equal(cleaned.location, "Austin, Texas");
assert.equal(cleaned.zones.length, MAX_ZONES);
assert.equal(cleaned.zones[0]!.who, "Wedding venues");
assert.equal(cleaned.zones[1]!.who.length, 120);
assert.equal(cleaned.zones[1]!.plans[0]!.query.length, 200);
assert.deepEqual(cleaned.places.scope, [{ country: "US", region: "Texas", city: "" }], "a place that is not a country code goes");
assert.deepEqual(cleaned.places.office, { country: "US", region: "Texas", city: "Austin" });

// Several ways of searching a zone: kept in order, the same search twice once, at most six.
const many = cleanZones({
  ...base,
  zones: [{ who: "Event agencies", why: "", plans: [
    { source: "google", query: "event agency" }, { source: "instagram", query: "event agency" },
    { source: "google", query: "Event Agency" }, { source: "maps", query: " " },
    ...Array.from({ length: 8 }, (_, i) => ({ source: "maps" as const, query: `agency ${i}` })),
  ] }],
});
assert.deepEqual(many.zones[0]!.plans.slice(0, 2).map((p) => p.source), ["google", "instagram"]);
assert.equal(many.zones[0]!.plans.length, 6);
assert.ok(many.zones.every((z) => z.location === null), "places live in scope, not in a zone");

// Selling only to private people: the radar finds businesses, so there is no zone to write.
assert.deepEqual(cleanZones({ ...base, location: "Austin", consumers_only: true, zones: [zone("Couples", "couple")] }).zones, []);

async function main() {
  // Switched on: the site is read, zones are written, the first run starts.
  const mem = memoryStore(docs);
  mem.outreach.site = "tentwise.test";
  const run = mem.enqueue("outreach_zones");
  await drainCmoQueue(mem.store);
  assert.equal(run.status, "done", `the job failed: ${String(run.error)}`);
  assert.ok(mem.outreach.zones.length >= 2, "zones written");
  assert.ok(mem.outreach.zones.every((z) => z.who && z.plans.length > 0), "each with who and a way to search");
  assert.ok(mem.outreach.places?.scope.length, "and where to look");
  assert.equal(mem.outreach.started, 1, "and the first radar run started");
  assert.deepEqual(run.output, { zones: mem.outreach.zones.length, written: true, started: true });

  // The founder edited their zones: the job reads the site again but keeps their list.
  const edited = memoryStore(docs);
  edited.outreach.site = "tentwise.test";
  edited.outreach.edited = true;
  edited.outreach.zones = [{ who: "My own zone", why: "", plans: [{ source: "maps", query: "hotel" }], location: null }];
  const again = edited.enqueue("outreach_zones");
  await drainCmoQueue(edited.store);
  assert.equal(again.status, "done");
  assert.equal(edited.outreach.zones[0]!.who, "My own zone", "never rewritten");
  assert.equal((again.output as { written: boolean }).written, false);

  // A site that does not answer: the documents written when it did are enough to work from.
  const down = memoryStore(docs);
  down.outreach.site = "http://127.0.0.1/";
  const fallback = down.enqueue("outreach_zones");
  const nothing = memoryStore({});
  nothing.outreach.site = "http://127.0.0.1/";
  const unread = nothing.enqueue("outreach_zones");
  await Promise.all([drainCmoQueue(down.store), drainCmoQueue(nothing.store)]);
  assert.equal(fallback.status, "done");
  assert.ok(down.outreach.zones.length >= 2, "zones from the documents");
  assert.deepEqual(unread.output, { zones: 0, why: "site_unreadable" });

  // No site on file: nothing to read, nothing started, no failure.
  const none = memoryStore(docs);
  const empty = none.enqueue("outreach_zones");
  await drainCmoQueue(none.store);
  assert.equal(empty.status, "done");
  assert.deepEqual(empty.output, { zones: 0, why: "no_site" });
  assert.equal(none.outreach.started, 0);

  console.log("outreach zones: ok");
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
