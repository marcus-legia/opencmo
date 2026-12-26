/**
 * Payments: Creem's answers to a charge, an automatic top-up that never charges twice, and the emails about credits.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/billing/payments.check.ts
 */
import assert from "node:assert/strict";

import type { SupabaseClient } from "@supabase/supabase-js";

import { chargeSavedCard, readCharge } from "../creem";
import { creditMail, sendCreditEmails } from "../notify/credits";
import { runAutoTopUps } from "./auto-topup";
import { moneyText, parsePayments, stoppedText } from "./payments";

// What Creem answers -------------------------------------------------------------------------------------------------
assert.deepEqual(readCharge(201, { id: "c1", state: "charged", order_id: "o1" }), { state: "charged", chargeId: "c1", orderId: "o1", reason: null });
assert.deepEqual(readCharge(402, { id: "c1", state: "declined", decline_category: "card_declined" }), { state: "failed", chargeId: "c1", orderId: null, reason: "card_declined" });
assert.equal(readCharge(202, { id: "c1", state: "needs_attention" })?.state, "pending");
assert.equal(readCharge(422, { code: "over_customer_monthly_ceiling" })?.reason, "over_customer_monthly_ceiling");
assert.equal(readCharge(503, { code: "saved_card_charge_busy" }), null, "busy: nothing was decided");
assert.equal(readCharge(409, {}), null);
assert.equal(readCharge(401, {}), null, "a wrong key is ours to fix, not the founder's card");
assert.equal(readCharge(500, "<html>"), null);

type Call = { url: string; init?: RequestInit };
const answering = (status: number, body: unknown, calls: Call[] = []) =>
  (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;

async function main() {
  const charge = { id: "row-1", customerId: "cust_1", productId: "prod_1", cents: 2000, chargeId: null as string | null };
  delete process.env.CREEM_API_KEY;
  assert.equal(await chargeSavedCard(charge, answering(201, {})), null, "no key: nothing is charged");
  process.env.CREEM_API_KEY = "creem_test_x";
  const calls: Call[] = [];
  await chargeSavedCard(charge, answering(201, { id: "c1", state: "charged" }, calls));
  assert.equal(calls[0]!.url, "https://test-api.creem.io/v1/customers/cust_1/charge", "a test key never reaches production");
  assert.equal((calls[0]!.init!.headers as Record<string, string>)["idempotency-key"], "row-1");
  assert.deepEqual(JSON.parse(String(calls[0]!.init!.body)), { product_id: "prod_1", currency: "USD", amount: 2000 });
  await chargeSavedCard({ ...charge, chargeId: "c1" }, answering(200, { id: "c1", state: "charged" }, calls));
  assert.equal(calls[1]!.url, "https://test-api.creem.io/v1/saved-card-charges/c1", "one already made is only asked about");
  assert.equal(calls[1]!.init!.method, undefined);
  assert.equal(await chargeSavedCard({ ...charge, chargeId: "c1" }, answering(404, {})), null, "a look-up that fails does not fail the charge");

  // The hourly run ---------------------------------------------------------------------------------------------------
  const seen: [string, Record<string, unknown>][] = [];
  const db = (rows: Record<string, unknown>) =>
    ({
      rpc: async (name: string, args: Record<string, unknown>) => {
        seen.push([name, args]);
        return { data: rows[name] ?? (name === "notify_settings_for" ? { unsubscribe_token: "t" } : null), error: null };
      },
    }) as unknown as SupabaseClient;
  const row = (id: string) => ({ id, user_id: "u", customer_id: "cust", product_id: "prod", cents: 2000, charge_id: null });
  const answers = [{ state: "charged" as const, chargeId: "c1", orderId: "o1", reason: null }, null, { state: "pending" as const, chargeId: "c3", orderId: null, reason: null }];
  const settled = await runAutoTopUps(db({ auto_topups_claim: [row("a"), row("b"), row("c")], auto_topup_begin: true }), async () => answers.shift()!);
  assert.equal(settled, 1);
  assert.deepEqual(seen.filter(([name]) => name === "auto_topup_settle").map(([, a]) => [a.p_id, a.p_state]), [["a", "charged"], ["c", "pending"]], "an undecided one is left for the next hour");

  let asked = 0;
  await runAutoTopUps(db({ auto_topups_claim: [row("d"), { ...row("e"), charge_id: "c5" }], auto_topup_begin: false }), async () => ((asked += 1), null));
  assert.equal(asked, 1, "one that may no longer be charged is not sent; one Creem already has is still asked about");

  // Emails -----------------------------------------------------------------------------------------------------------
  assert.equal(creditMail({ kind: "low", days: 1 }, "https://ferreto.io/").subject, "Your credits last about 1 more day");
  for (const mail of [{ kind: "low", days: 2 }, { kind: "out" }, { kind: "charged", dollars: 20 }, { kind: "failed", dollars: 20 }] as const) {
    const built = creditMail(mail, "https://ferreto.io/");
    assert.ok(built.html.includes("https://ferreto.io/app/billing") && built.text.includes("https://ferreto.io/app/billing"), mail.kind);
  }
  seen.length = 0;
  assert.equal(await sendCreditEmails(db({}), null, { appUrl: "https://ferreto.io" }), 0);
  assert.equal(seen.length, 0, "no way to send: nothing is claimed");
  const due = { auto_topup_news_claim: [{ id: "n1", user_id: "u", email: "a@b.test", state: "charged", cents: 2000 }], credit_notices_claim: [{ user_id: "u", email: "a@b.test", kind: "out", days: null }] };
  process.env.OPENCMO_UNSUBSCRIBE_SECRET ??= "check";
  const sent: string[] = [];
  assert.equal(await sendCreditEmails(db(due), { name: "local", send: async (m) => (sent.push(m.subject), { id: "1" }) }, { appUrl: "https://ferreto.io" }), 2);
  assert.deepEqual(sent, ["$20 of credits added automatically", "You are out of credits"]);
  seen.length = 0;
  assert.equal(await sendCreditEmails(db(due), { name: "local", send: async () => { throw new Error("down"); } }, { appUrl: "https://ferreto.io" }), 0);
  assert.ok(seen.some(([name]) => name === "auto_topup_news_release") && seen.some(([name]) => name === "credit_notice_release"), "a failed email is due again");

  // Billing ----------------------------------------------------------------------------------------------------------
  assert.equal(parsePayments(null).auto.available, false, "nothing read: nothing offered");
  assert.equal(moneyText(2160), "$21.60");
  assert.match(stoppedText("card_declined"), /another card/);
  assert.match(stoppedText("over_customer_monthly_ceiling"), /limit/);
  assert.match(stoppedText("refunded"), /refunded/);
  assert.match(stoppedText("anything_new"), /did not go through/);
  console.log("payments: ok");
}

void main();
