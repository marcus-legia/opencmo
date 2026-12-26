import { createHmac, randomUUID } from "node:crypto";

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import type { E2EUser } from "./global-setup";
import { signIn, state } from "./helpers";

/**
 * The Email agent end to end (cold outreach specs 03–06), on the fake Gmail (`OPENCMO_MAIL_FAKE=1` in run.ts): connect
 * Gmail, send a first email, then what Zernio's webhook brings back (a reply, a "no", a hard bounce), the founder's answer
 * and a follow-up. Webhooks are signed with the E2E secret, as Zernio signs them.
 */
test.skip(process.env.NEXT_PUBLIC_OPENCMO_UI !== "v2", "v2 UI only: run with npm run test:e2e:v2");

const PEOPLE = [
  { site: "one.test", name: "One Studio", person: "Ana Lee", email: "ana@one.test" },
  { site: "two.test", name: "Two Catering", person: null, email: "hello@two.test" },
  { site: "three.test", name: "Three Events", person: null, email: "info@three.test" },
  { site: "four.test", name: "Four Agency", person: "Bo Tran", email: "bo@four.test" },
] as const;

function admin(): SupabaseClient {
  const { url, service } = state();
  return createClient(url, service, { auth: { persistSession: false } });
}

/** A paid founder with four people waiting, each with a first email drafted. No mailbox yet. */
async function seedFounder(db: SupabaseClient): Promise<{ user: E2EUser; ids: Record<string, string> }> {
  const user: E2EUser = { email: `email-${randomUUID()}@test.local`, password: `pw-${randomUUID()}`, id: "" };
  const created = await db.auth.admin.createUser({ email: user.email, password: user.password, email_confirm: true });
  if (created.error) throw new Error(`Could not create a founder: ${created.error.message}`);
  user.id = created.data.user!.id;
  const must = (r: { error: { message: string } | null }, what: string) => {
    if (r.error) throw new Error(`Could not seed ${what}: ${r.error.message}`);
  };
  must(await db.from("profiles").update({ plan: "starter", timezone: "UTC" }).eq("id", user.id), "the plan");
  // The list of dead addresses is shared by every founder: a bounce in one test must not stop the next.
  must(await db.from("email_invalid_addresses").delete().in("email", PEOPLE.map((p) => p.email)), "live addresses");
  // 50 credits, in thousandths: a connected Gmail and each email cost some.
  must(await db.from("credit_ledger").insert({ user_id: user.id, delta: 50_000, reason: "E2E top-up" }), "credits");
  must(await db.from("marketing_documents").insert({ user_id: user.id, kind: "product", version: 1, created_by: "user",
    body: { name: "Ferreto", one_liner: "A customer-finding tool for founders.", features: ["First emails written for you"] } }), "a document");
  must(await db.from("outreach_settings").upsert({ user_id: user.id, per_day: 30, signature: "Marcus\nFerreto",
    postal_address: "PO Box 12, Austin, TX 78701, USA" }), "the settings");
  const zone = await db.from("outreach_zones").insert({ user_id: user.id, who: "Event businesses", source: "maps", query: "event planner",
    plans: [{ source: "maps", query: "event planner", enabled: true }] })
    .select("id").single();
  must(zone, "a zone");
  const ids: Record<string, string> = {};
  for (const p of PEOPLE) {
    const row = await db.from("outreach_people").insert({
      user_id: user.id, zone_id: zone.data!.id, source: "maps", site: p.site, name: p.name, person_name: p.person, email: p.email,
      email_label: "sure", email_source: `on ${p.site}`, checked_at: new Date().toISOString(), state: "waiting",
      draft_subject: `Quick idea for ${p.name}`, draft_body: `Hi ${p.person?.split(" ")[0] ?? "there"},\n\nA short first email.`,
      draft_at: new Date().toISOString(),
    }).select("id").single();
    must(row, p.site);
    ids[p.site] = row.data!.id;
  }
  return { user, ids };
}

/** Sends a person's first email through the app's own route, as the Send button does. */
async function sendFirst(page: Page, personId: string, name: string): Promise<void> {
  const response = await page.request.patch(`/api/v1/outreach/people/${personId}`, {
    data: { action: "send", subject: `Quick idea for ${name}`, body: "Hi,\n\nA short first email." },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function firstEmail(db: SupabaseClient, personId: string): Promise<{ account: string; thread: string; id: string }> {
  const row = await db.from("outreach_messages").select("zernio_account_id, thread_id, provider_message_id")
    .eq("person_id", personId).eq("kind", "first").eq("status", "sent").single();
  if (row.error) throw new Error(`No first email: ${row.error.message}`);
  return { account: row.data.zernio_account_id, thread: row.data.thread_id, id: row.data.provider_message_id };
}

/** What Zernio posts to /api/webhooks/zernio, signed. The fake Gmail reads a reply back out of its own id. */
async function webhook(request: APIRequestContext, body: Record<string, unknown>): Promise<void> {
  const raw = JSON.stringify({ id: `evt_${randomUUID()}`, timestamp: new Date().toISOString(), ...body });
  const secret = process.env.ZERNIO_WEBHOOK_SECRET ?? "";
  expect(secret, "run through npm run test:e2e:v2").not.toBe("");
  const response = await request.post("/api/webhooks/zernio", {
    headers: { "content-type": "application/json", "x-zernio-signature": createHmac("sha256", secret).update(raw).digest("hex") },
    data: raw,
  });
  expect(response.status(), await response.text()).toBe(200);
}

/** The same, as a Zernio API v2 webhook sends it: Standard Webhooks headers, the event in `data.object`. */
async function webhookV2(request: APIRequestContext, type: string, data: Record<string, unknown>): Promise<void> {
  const id = `evt_${randomUUID()}`;
  const raw = JSON.stringify({ id, type, apiVersion: 2, createdAt: new Date().toISOString(), data });
  const secret = process.env.ZERNIO_WEBHOOK_SECRET ?? "";
  expect(secret, "run through npm run test:e2e:v2").not.toBe("");
  const timestamp = String(Math.floor(Date.now() / 1000));
  const key = /^whsec_[A-Za-z0-9+/]+={0,2}$/.test(secret) && (secret.length - 6) % 4 === 0 ? Buffer.from(secret.slice(6), "base64") : Buffer.from(secret);
  const signature = `v1,${createHmac("sha256", key).update(`${id}.${timestamp}.${raw}`).digest("base64")}`;
  const response = await request.post("/api/webhooks/zernio", {
    headers: { "content-type": "application/json", "webhook-id": id, "webhook-timestamp": timestamp, "webhook-signature": signature },
    data: raw,
  });
  expect(response.status(), await response.text()).toBe(200);
}

function repliedV2(sent: { account: string; thread: string; id: string }, from: string, text: string, subject = "Re: Quick idea") {
  const reply = { from, subject, text };
  return {
    reply: { messageId: `fake-in:${Buffer.from(JSON.stringify(reply)).toString("base64url")}`, from: { email: from }, receivedAt: new Date().toISOString() },
    object: { id: `trk_${randomUUID()}`, accountId: sent.account, messageId: sent.id, threadId: sent.thread, trackReplies: true },
  };
}

function replied(sent: { account: string; thread: string; id: string }, from: string, text: string, subject = "Re: Quick idea") {
  const reply = { from, subject, text };
  return {
    event: "email.thread_replied",
    account: { accountId: sent.account, platform: "google", username: "you@gmail.test" },
    email: { messageId: sent.id, threadId: sent.thread },
    reply: { messageId: `fake-in:${Buffer.from(JSON.stringify(reply)).toString("base64url")}`, count: 1 },
  };
}

/** The Replies tab shows one conversation at a time: opens this person's row (when there is a list) and returns its card. */
async function conversation(page: Page, name: string) {
  const row = page.getByTestId("reply-row").filter({ hasText: name });
  if ((await page.getByTestId("reply-rows").count()) > 0) await row.click();
  const card = page.getByTestId("conversation");
  await expect(card).toContainText(name);
  return card;
}

async function stateOf(db: SupabaseClient, personId: string): Promise<string | undefined> {
  return (await db.from("outreach_people").select("state").eq("id", personId).single()).data?.state;
}

test("connect Gmail, send, read their reply and answer it", async ({ page }) => {
  const db = admin();
  const { user, ids } = await seedFounder(db);
  await signIn(page, user);

  // Settings: Connect Gmail goes through the fake Zernio and comes back connected.
  await page.goto("/app/agents/email/settings");
  await page.getByTestId("mail-connect").click();
  await expect(page.getByTestId("mail-address")).toContainText("you@gmail.test");

  // Drafts: the first person's email goes out from the card.
  await page.goto("/app/agents/email");
  await page.getByTestId("people-row").filter({ hasText: "One Studio" }).click();
  await expect(page.getByTestId("person-card")).toContainText("One Studio");
  await page.getByTestId("person-send").click();
  await expect.poll(() => stateOf(db, ids["one.test"])).toBe("sent");
  await expect(page.getByTestId("people-row").filter({ hasText: "One Studio" })).toHaveCount(0);

  // Replies › Waiting: sent, the first follow-up three days out.
  await page.goto("/app/agents/email/replies");
  await page.getByTestId("reply-tab-waiting").click();
  await expect((await conversation(page, "One Studio")).getByTestId("waiting-line")).toContainText("Follow-up 1");

  // They write back: the webhook notes it, the app reads it from the mailbox and sorts it.
  const sent = await firstEmail(db, ids["one.test"]);
  await webhook(page.request, replied(sent, "Ana Lee <ana@one.test>", "Sounds good. What does it cost?"));
  await expect.poll(() => stateOf(db, ids["one.test"])).toBe("replied");

  await page.reload();
  await page.getByTestId("reply-tab-replies").click();
  const card = await conversation(page, "One Studio");
  await expect(card.getByTestId("their-reply")).toContainText("What does it cost?");
  // Ferreto drafted the answer. The price it was never told is a blank, and nothing goes out with a blank in it.
  await expect(card.getByTestId("reply-text")).toHaveValue(/^Hi Ana,[\s\S]*\[add your price\]/, { timeout: 30_000 });
  await expect(card.getByTestId("answer-blanks")).toContainText("your price");
  await expect(card.getByTestId("reply-send")).toBeDisabled();
  const replyId = (await db.from("outreach_inbox").select("id").eq("person_id", ids["one.test"]).single()).data?.id;
  const blank = await page.request.patch(`/api/v1/outreach/people/${ids["one.test"]}`, {
    data: { action: "answer", body: "It is [add your price].", replyId },
  });
  expect(blank.ok()).toBeFalsy();
  await card.getByTestId("reply-text").fill("It is $69 a month. Happy to show you.");
  await expect(card.getByTestId("reply-tail")).not.toContainText("reply \"no\"");
  await card.getByTestId("reply-send").click();
  await expect.poll(async () => (await db.from("outreach_messages").select("status, to_email, reply_to, body")
    .eq("person_id", ids["one.test"]).eq("kind", "answer").maybeSingle()).data).toMatchObject({
    status: "sent", to_email: "ana@one.test", body: expect.stringMatching(/^It is \$69 a month\. Happy to show you\.\n\nMarcus\nFerreto$/),
  });

  // Answered: it is their turn, so the conversation waits under Waiting.
  await page.getByTestId("reply-tab-waiting").click();
  const answered = await conversation(page, "One Studio");
  await expect(answered.getByTestId("waiting-line")).toContainText("You answered");

  // Not now, back in a month; when the day comes it is on top of Replies again, with a line to start from.
  await answered.getByTestId("reply-later").click();
  await answered.getByRole("button", { name: "In 1 month" }).click();
  await expect.poll(() => stateOf(db, ids["one.test"])).toBe("not_now");
  await page.getByTestId("reply-tab-later").click();
  await expect((await conversation(page, "One Studio")).getByTestId("conversation-back")).toContainText("Back ");
  expect((await db.from("outreach_people").update({ return_at: new Date(Date.now() - 60_000).toISOString() }).eq("id", ids["one.test"])).error).toBeNull();
  await page.reload();
  const back = await conversation(page, "One Studio");
  await expect(back.getByTestId("reply-text")).toHaveValue(/^Hi Ana, you said to try again around now/);

  // Won asks what they are worth, closes it, and shows what it adds up to; it can be undone.
  await back.getByTestId("reply-won").click();
  await back.getByTestId("worth-amount").fill("2.4k");
  await expect(back.getByTestId("worth-save")).toBeDisabled();
  await back.getByTestId("worth-amount").fill("2,400");
  await back.getByTestId("worth-save").click();
  await expect.poll(() => stateOf(db, ids["one.test"])).toBe("won");
  await expect(page.getByTestId("reply-tab-closed")).toHaveAttribute("aria-selected", "true");
  const customer = await conversation(page, "One Studio");
  await expect(customer.getByTestId("conversation-closed")).toHaveText("Won · $2,400");
  await expect(customer.getByTestId("earned-money")).toHaveText("$2,400");
  // Only what the ledger says the Email agent used: the connected Gmail's first day.
  await expect(customer.getByTestId("earned-spent")).toHaveText("$0.25");
  await page.goto("/app/agents/email/numbers");
  await expect(page.getByTestId("earned-money")).toHaveText("$2,400");
  await page.goto("/app");
  await expect(page.getByTestId("feed-email-earned")).toContainText("$2,400");
  await page.goto("/app/agents/email/replies?tab=closed");
  await page.getByTestId("reply-reopen").click();
  await expect.poll(() => stateOf(db, ids["one.test"])).toBe("replied");
});

test("no email goes out without a postal address, a bad fit is set aside, a reply is on the Feed", async ({ page }) => {
  const db = admin();
  const { user, ids } = await seedFounder(db);
  const must = (r: { error: { message: string } | null }) => expect(r.error).toBeNull();
  must(await db.rpc("outreach_mailbox_save", { p_user: user.id, p_account: `fake-gmail-e2e-${user.id}`, p_address: "you@gmail.test" }));
  must(await db.from("outreach_settings").update({ postal_address: null }).eq("user_id", user.id));
  must(await db.from("outreach_people").update({ about: "Plans company events in Austin.", why: "They run ten events a year." }).eq("id", ids["one.test"]));
  must(await db.from("outreach_people").update({ state: "set_aside", fit: "no", fit_reason: "They sell the same thing you do." }).eq("id", ids["two.test"]));
  await signIn(page, user);

  await page.goto("/app/agents/email");
  await page.getByTestId("people-row").filter({ hasText: "One Studio" }).click();
  await expect(page.getByTestId("person-look")).toContainText("They run ten events a year.");
  await expect(page.getByTestId("sender-missing")).toContainText("postal address");
  await expect(page.getByTestId("person-send")).toBeDisabled();
  // The route refuses it too, whatever the page shows.
  const refused = await page.request.patch(`/api/v1/outreach/people/${ids["one.test"]}`, { data: { action: "send", subject: "Hi", body: "Hello" } });
  expect(refused.ok()).toBeFalsy();

  await page.goto("/app/agents/email/settings");
  await page.getByTestId("mail-postal").fill("PO Box 12, Austin, TX 78701, USA");
  await page.getByTestId("mail-sender-save").click();
  await expect.poll(async () => (await db.from("outreach_settings").select("postal_address").eq("user_id", user.id).single()).data?.postal_address)
    .toBe("PO Box 12, Austin, TX 78701, USA");

  await page.goto("/app/agents/email");
  await page.getByTestId("people-tab-set_aside").click();
  await expect(page.getByTestId("set-aside-reason")).toContainText("They sell the same thing you do.");
  await page.getByRole("button", { name: "Put back on the list" }).click();
  await expect.poll(() => stateOf(db, ids["two.test"])).toBe("waiting");

  await sendFirst(page, ids["one.test"], "One Studio");
  const body = (await db.from("outreach_messages").select("body").eq("person_id", ids["one.test"]).single()).data?.body;
  expect(body).toContain("PO Box 12, Austin, TX 78701, USA");
  await webhook(page.request, replied(await firstEmail(db, ids["one.test"]), "Ana Lee <ana@one.test>", "Tell me more."));
  await expect.poll(() => stateOf(db, ids["one.test"])).toBe("replied");
  await page.goto("/app");
  // The Email card leads the Feed and says it in their words; the posts list below does not say it again.
  await expect(page.getByTestId("feed-email-reply")).toContainText("Ana Lee, One Studio wrote back");
  await expect(page.getByTestId("feed-email-reply")).toContainText("Tell me more.");
  await expect(page.getByTestId("feed-row").filter({ hasText: "wrote back" })).toHaveCount(0);
  await expect(page.getByTestId("feed-email-count")).toContainText("to answer");
});

test("a no blocks for good, a hard bounce closes, a silent person gets a follow-up", async ({ page }) => {
  const db = admin();
  const { user, ids } = await seedFounder(db);
  const saved = await db.rpc("outreach_mailbox_save", { p_user: user.id, p_account: `fake-gmail-e2e-${user.id}`, p_address: "you@gmail.test" });
  expect(saved.error).toBeNull();
  await signIn(page, user);
  await page.goto("/app/agents/email");
  for (const p of PEOPLE.slice(1)) await sendFirst(page, ids[p.site], p.name);

  // A short "no" from Two, through a Zernio API v2 webhook: both the address we wrote to and the one that answered
  // are blocked.
  await webhookV2(page.request, "email.thread_replied", repliedV2(await firstEmail(db, ids["two.test"]), "boss@two.test", "No thanks."));
  await expect.poll(() => stateOf(db, ids["two.test"])).toBe("declined");
  const blocks = await db.from("outreach_blocks").select("value").eq("user_id", user.id);
  expect(blocks.data?.map((b) => b.value).sort()).toEqual(["boss@two.test", "hello@two.test"]);

  // An out-of-office from Four changes nothing.
  await webhook(page.request, replied(await firstEmail(db, ids["four.test"]), "bo@four.test", "Back on Monday.", "Out of office"));
  await expect.poll(async () => (await db.from("outreach_inbox").select("kind").eq("person_id", ids["four.test"]).maybeSingle()).data?.kind).toBe("auto");
  expect(await stateOf(db, ids["four.test"])).toBe("sent");

  // A hard bounce for Three: closed, and on the shared list of dead addresses.
  const three = await firstEmail(db, ids["three.test"]);
  await webhook(page.request, {
    event: "email.bounced",
    account: { accountId: three.account, platform: "google", username: "you@gmail.test" },
    email: { messageId: three.id, threadId: three.thread },
    bounce: { recipient: "info@three.test", type: "hard", recommendedAction: "remove", bounceMessageId: `b-${randomUUID()}` },
  });
  await expect.poll(() => stateOf(db, ids["three.test"])).toBe("bounced");
  expect((await db.from("email_invalid_addresses").select("reason").eq("email", "info@three.test").single()).data?.reason).toBe("bounced");

  await page.goto("/app/agents/email/replies");
  await page.getByTestId("reply-tab-closed").click();
  await expect((await conversation(page, "Two Catering")).getByTestId("conversation-closed")).toHaveText("Said no");
  await expect((await conversation(page, "Three Events")).getByTestId("conversation-closed")).toHaveText("Bounced");

  // Four stays silent: once the follow-up is due, it waits under Follow-ups: the short sentence until Ferreto wrote one for them.
  expect((await db.from("outreach_people").update({ next_followup_at: new Date(Date.now() - 60_000).toISOString() }).eq("id", ids["four.test"])).error).toBeNull();
  await page.reload();
  await page.getByTestId("reply-tab-follow_ups").click();
  let four = await conversation(page, "Four Agency");
  await expect(four.getByTestId("reply-text")).toHaveValue(/^Hi Bo, just bringing this back/);
  const written = "Hi Bo,\n\nYour site also lists private events. We build pages for those too.\n\nWould that help?";
  expect((await db.rpc("outreach_followup_save", { p_user: user.id, p_person: ids["four.test"], p_step: 1, p_body: written })).data).toBe(true);
  await page.reload();
  await page.getByTestId("reply-tab-follow_ups").click();
  four = await conversation(page, "Four Agency");
  await expect(four.getByTestId("reply-text")).toHaveValue(written);
  await expect(four.getByTestId("reply-tail")).toContainText("reply \"no\"");
  await four.getByTestId("reply-send").click();
  await expect.poll(async () => (await db.from("outreach_messages").select("status, step, to_email")
    .eq("person_id", ids["four.test"]).eq("kind", "follow_up").maybeSingle()).data).toMatchObject({ status: "sent", step: 1, to_email: "bo@four.test" });

  await page.getByTestId("reply-tab-waiting").click();
  await expect((await conversation(page, "Four Agency")).getByTestId("waiting-line")).toContainText("Follow-up 2");

  // Numbers (spec 07): three first emails in the zone, one no, one bounce.
  await page.goto("/app/agents/email/numbers");
  const zoneRow = page.getByTestId("numbers-zone").filter({ hasText: "Event businesses" });
  await expect(zoneRow.locator("td")).toHaveText(["Event businesses", "4", "3", /^0\s*0%$/, "1", "1", "0", ""]);
  await expect(page.getByTestId("numbers-total")).toContainText("Sent3");
  await page.getByTestId("numbers-window-all").click();
  await expect(zoneRow.locator("td").nth(2)).toHaveText("3");

  // Radar (spec 08): where to look is picked on the page, from the country down; Ferreto picks the ways to search.
  await page.goto("/app/agents/email/radar");
  const settings = page.getByTestId("radar-settings");
  await settings.getByTestId("radar-where-add").click();
  await page.getByPlaceholder("United States, Texas, Austin…").fill("texas");
  await page.getByRole("option", { name: "Texas, United States" }).click();
  await expect(settings.getByTestId("radar-where-places")).toContainText("Texas, United States");
  // Each control of the panel saves the moment it moves: no Save button.
  await expect.poll(async () => (await db.from("outreach_settings").select("scope").eq("user_id", user.id).single()).data?.scope)
    .toEqual(["US-TX"]);
  await page.reload();
  await expect(page.getByTestId("radar-where-places")).toContainText("Texas, United States");
  await settings.getByRole("button", { name: "More emails a day" }).click();
  await expect.poll(async () => (await db.from("outreach_settings").select("per_day").eq("user_id", user.id).single()).data?.per_day)
    .toBe(35);
  await expect(settings.getByTestId("radar-per-day")).toContainText("35");

  await page.getByTestId("radar-zones-edit").click();
  const editor = page.getByTestId("radar-zone-editor").first();
  // Marcus 2026-12-25: Ferreto picks the ways to search; the founder only turns a zone off and picks its places.
  await expect(editor.getByRole("combobox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a way to search" })).toHaveCount(0);
  await editor.getByRole("switch").click();
  await page.getByTestId("radar-zones-save").click();
  await expect.poll(async () => (await db.from("outreach_zones").select("enabled, plans").eq("user_id", user.id).single()).data)
    .toEqual({ enabled: false, plans: [{ source: "maps", query: "event planner", enabled: true }] });
  await expect(page.getByText("Off", { exact: true })).toBeVisible();
});

test("a business whose website named no services says what it sells before an email is written", async ({ page }) => {
  const db = admin();
  const { user, ids } = await seedFounder(db);
  const product = () => db.from("marketing_documents_latest").select("body").eq("user_id", user.id).eq("kind", "product").single();
  expect((await db.from("marketing_documents").update({ body: { name: "Ferreto", one_liner: "Helps agencies.", features: [] } }).eq("user_id", user.id).eq("kind", "product")).error).toBeNull();
  expect((await db.from("outreach_people").update({ draft_subject: null, draft_body: null, draft_at: null }).eq("id", ids["one.test"])).error).toBeNull();

  await signIn(page, user);
  await page.goto("/app/agents/email");
  const card = page.getByTestId("services-card");
  await card.getByLabel("One service per line").fill("New websites\n- Monthly care\n");
  await card.getByRole("button", { name: "Save and write my emails" }).click();
  await expect(card).toHaveCount(0);
  expect((await product()).data?.body).toMatchObject({ name: "Ferreto", one_liner: "Helps agencies.", features: ["New websites", "Monthly care"] });
  await expect.poll(async () => (await db.from("outreach_people").select("draft_subject").eq("id", ids["one.test"]).single()).data?.draft_subject, { timeout: 60_000 }).toBeTruthy();
});

test("a webhook with a bad signature is refused and changes nothing", async ({ request }) => {
  const raw = JSON.stringify({ id: `evt_${randomUUID()}`, event: "email.bounced", account: { accountId: "x" },
    email: { messageId: "m", threadId: "t" }, bounce: { recipient: "a@b.test", type: "hard" } });
  const response = await request.post("/api/webhooks/zernio", {
    headers: { "content-type": "application/json", "x-zernio-signature": "0".repeat(64) },
    data: raw,
  });
  expect(response.status()).toBe(401);
});

test("three emails that come back pause new ones; the founder reads why and starts again", async ({ page }) => {
  const db = admin();
  const { user, ids } = await seedFounder(db);
  const must = (r: { error: { message: string } | null }) => expect(r.error).toBeNull();
  must(await db.rpc("outreach_mailbox_save", { p_user: user.id, p_account: `fake-gmail-e2e-${user.id}`, p_address: "me@agency.test" }));
  must(await db.rpc("outreach_domain_save", { p_user: user.id, p_address: "me@agency.test", p_weak: false,
    p_domain: { kind: "domain", spf: "ok", dkim: "missing", dmarc: "missing", ok: false } }));
  await signIn(page, user);
  await page.goto("/app/agents/email");
  for (const p of PEOPLE) await sendFirst(page, ids[p.site], p.name);

  // Settings says what the domain still needs, with the record to copy.
  await page.goto("/app/agents/email/settings");
  await expect(page.getByTestId("mail-inbox")).toContainText("may send 10 new emails a day");
  await expect(page.getByTestId("domain-spf")).toContainText("On");
  await expect(page.getByTestId("domain-dkim")).toContainText("Authenticate email");
  await expect(page.getByTestId("domain-dmarc")).toContainText("_dmarc.agency.test");
  await expect(page.getByTestId("sending-paused")).toHaveCount(0);

  for (const p of PEOPLE.slice(0, 3)) {
    const sent = await firstEmail(db, ids[p.site]);
    await webhook(page.request, {
      event: "email.bounced",
      account: { accountId: sent.account, platform: "google", username: "me@agency.test" },
      email: { messageId: sent.id, threadId: sent.thread },
      bounce: { recipient: p.email, type: "hard", status: "5.1.1", recommendedAction: "remove", bounceMessageId: `b-${randomUUID()}` },
    });
  }
  must(await db.from("outreach_people").update({ next_followup_at: new Date(Date.now() - 60_000).toISOString() }).eq("id", ids["four.test"]));
  await page.goto("/app/agents/email/replies?tab=follow_ups");
  await expect(page.getByTestId("sending-paused")).toContainText("3 of your last 4 emails came back");
  const four = await conversation(page, "Four Agency");
  await expect(four.getByTestId("reply-send")).toBeDisabled();
  // The route refuses it too, whatever the page shows.
  const refused = await page.request.patch(`/api/v1/outreach/people/${ids["four.test"]}`, { data: { action: "follow_up", body: "Hi" } });
  expect(await refused.text()).toContain("New emails are paused");

  await page.getByTestId("sending-resume").click();
  await expect(page.getByTestId("sending-paused")).toHaveCount(0);
  await four.getByTestId("reply-send").click();
  await expect.poll(async () => (await db.from("outreach_messages").select("status, from_email")
    .eq("person_id", ids["four.test"]).eq("kind", "follow_up").maybeSingle()).data).toMatchObject({ status: "sent", from_email: "me@agency.test" });
});
