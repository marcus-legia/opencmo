/**
 * Contract check for the Numbers tab (cold outreach spec 07): the database's answer is read safely, rates are worded,
 * the radar's weight is named, and the Unclear warning starts at 10% of 20 or more.
 */
import assert from "node:assert/strict";

import {
  EMPTY_NUMBERS,
  percent,
  readNumbers,
  reasonLine,
  unclearWarning,
  weightLabel,
} from "./numbers";

const n = readNumbers({
  days: 30,
  zones: [
    {
      id: "z1",
      who: "Wedding planners",
      enabled: true,
      weight: 3,
      found: 20,
      sent: 20,
      replied: 6,
      saidNo: 1,
      bounced: 1,
      notFit: 0,
    },
    {
      id: "z2",
      who: "Caterers",
      enabled: true,
      weight: 7,
      found: "9",
      sent: -3,
    },
    { id: null, who: null, enabled: false, weight: null, sent: 1 },
  ],
  total: {
    found: 21,
    sent: 21,
    replied: 6,
    saidNo: 1,
    bounced: 1,
    notFit: 12,
    reasons: { wrong_kind: 8, too_big: 2, wrong_place: 0, other: 2 },
    sure: { sent: 1, bounced: 0 },
    unclear: { sent: 20, bounced: 2 },
  },
});
assert.equal(n.zones.length, 3);
assert.deepEqual(
  n.zones[1],
  {
    id: "z2",
    who: "Caterers",
    enabled: true,
    weight: 2,
    found: 0,
    sent: 0,
    replied: 0,
    saidNo: 0,
    bounced: 0,
    notFit: 0,
  },
  "bad values count as zero, an unknown weight is the default",
);
assert.equal(readNumbers("nope").total.sent, 0);
assert.deepEqual(readNumbers(undefined), EMPTY_NUMBERS);

assert.equal(percent(6, 20), "30%");
assert.equal(percent(1, 0), "", "nothing sent, no rate");

assert.equal(weightLabel(n.zones[0]), "Looks here more");
assert.equal(
  weightLabel({ id: "z", enabled: true, weight: 1 }),
  "Looks here less",
);
assert.equal(weightLabel({ id: "z", enabled: true, weight: 2 }), "");
assert.equal(weightLabel({ id: "z", enabled: false, weight: 3 }), "Off");
assert.equal(weightLabel(n.zones[2]), "Removed");

assert.equal(
  reasonLine(n.total.reasons),
  "Not a fit: 8 wrong kind of business, 2 too big, 2 other.",
);
assert.equal(reasonLine(EMPTY_NUMBERS.total.reasons), null);

assert.match(
  unclearWarning(n) ?? "",
  /^Unclear addresses bounced 10% in the last 30 days\./,
);
assert.equal(
  unclearWarning({
    ...n,
    total: { ...n.total, unclear: { sent: 19, bounced: 10 } },
  }),
  null,
  "too few to tell",
);
assert.equal(
  unclearWarning({
    ...n,
    total: { ...n.total, unclear: { sent: 40, bounced: 3 } },
  }),
  null,
  "under 10%",
);

console.log("outreach numbers: ok");
