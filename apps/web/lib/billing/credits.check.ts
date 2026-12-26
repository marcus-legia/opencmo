import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { DEFAULT_SETTINGS } from "../outreach/view";
import { agentDayLabel, creditsText, dailyUse, daysOf, daysText, historyText, paceText, parseWallet, priceLabel, priceText, withDays } from "./credits";

const prices = { post_draft: 209, plan_week: 197, account_day: 250, outreach_radar: 75 };

test("a balance is never rounded up, a price never reads as free", () => {
  assert.equal(creditsText(7_429), "7.42");
  assert.equal(creditsText(10_000), "10.00");
  assert.deepEqual([-250, -75, 10_000].map(historyText), ["−0.25", "−0.075", "+10.00"]);
  assert.equal(creditsText(-209, 3), "-0.209");
  assert.equal(creditsText(0), "0.00");
  assert.equal(priceText(209), "0.21");
  assert.equal(priceText(3), "0.01");
  assert.equal(priceLabel(1_000), "1.00 credit");
});

test("the days rest on what the account really runs", () => {
  const wallet = { accounts: 2, radarPerDay: null, prices };
  const daily = dailyUse(wallet, 1);
  assert.equal(Math.round(daily), 737);
  assert.equal(daysOf(10_000, daily), 13);
  assert.equal(daysOf(10_000, 0), null);
  assert.equal(paceText(wallet, 1), "2 connected accounts and a post a day");
  assert.equal(paceText({ accounts: 1, radarPerDay: 30 }, 0), "1 connected account and the Email agent");
  assert.ok(dailyUse({ ...wallet, radarPerDay: 30 }, 1) > 2_900);
});

test("the top bar claims days only when it knows the pace", () => {
  const wallet = parseWallet({ open: true, balance: 11_000, spendable: 10_000, reserve: 1_000, accounts: 2, released: 0, radar_per_day: null, prices, out: false })!;
  assert.equal(withDays(wallet, 1)?.days, 13, "the same days Billing says");
  assert.equal(withDays(wallet, null)?.days, null, "the plan could not be read");
  assert.equal(withDays({ ...wallet, accounts: 0 }, 0)?.days, null, "nothing uses credits");
  assert.equal(withDays({ ...wallet, out: true }, 1)?.days, null);
  assert.equal(withDays(null, 1), null);
  assert.deepEqual([1, 14, 400].map(daysText), ["1 day", "14 days", "90+ days"]);
});

test("an unreadable wallet is not an empty one", () => {
  assert.equal(parseWallet(null), null);
  const wallet = parseWallet({ open: true, balance: 900, spendable: 150, reserve: 750, accounts: 1, released: 0, radar_per_day: null, prices, out: true });
  assert.equal(wallet?.out, true);
  assert.equal(wallet?.prices.post_draft, 209);
});

test("the Email agent's price says how much a day covers", () => {
  assert.equal(agentDayLabel(10), "The Email agent, up to 10 first emails a day");
  assert.equal(agentDayLabel(1), "The Email agent, up to 1 first email a day");
  // The pages outside the app read the default from the code; the price beside it is multiplied by the database's.
  const schema = readFileSync(new URL("../../../../supabase/schema/current.sql", import.meta.url), "utf8");
  const saved = /FUNCTION public\.outreach_per_day_default\(\)[^$]*\$\$ select (\d+) \$\$/.exec(schema)?.[1];
  assert.equal(Number(saved), DEFAULT_SETTINGS.perDay);
});
