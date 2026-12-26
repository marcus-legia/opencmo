import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";

import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

import { SOURCE_VIDEO } from "./global-setup";
import { uploadToEditor, signIn, state } from "./helpers";

/**
 * MCP: an API key made in Settings → an MCP client calls the MCP server (packages/mcp-server, run
 * here as `npm run dev` on port 8787, the same code Modal runs) like Claude Code: list, edit a clip
 * with the Assistant's own tools, generate media in TWO steps (price, then confirm), revoke the key.
 * MCP needs credits: user A is set to `starter` (topped up), user B stays free and gets 403.
 * The old `/api/mcp` route answers 410.
 */

const MCP_PORT = 8787;
const MCP_URL = `http://127.0.0.1:${MCP_PORT}/mcp`;

type Rpc = { result?: { content?: { text: string }[]; isError?: boolean; tools?: { name: string }[]; protocolVersion?: string }; error?: { code: number; message: string } };

let server: ChildProcess | null = null;

test.beforeAll(async () => {
  server = spawn("npm", ["run", "dev", "--workspace", "@opencmo/mcp-server"], {
    cwd: join(__dirname, "..", "..", ".."),
    env: { ...process.env, PORT: String(MCP_PORT), HOST: "127.0.0.1", OPENCMO_MCP_URL: MCP_URL, OPENCMO_MCP_CONFIRM_KEY: "e2e-confirm-key-e2e-confirm-key" },
    stdio: "inherit",
    detached: true,
  });
  for (let attempt = 0; attempt < 120; attempt++) {
    const ok = await fetch(`http://127.0.0.1:${MCP_PORT}/healthz`).then((response) => response.ok).catch(() => false);
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The MCP server did not start on port 8787.");
});

test.afterAll(() => {
  // npm starts tsx in its own process: end the whole group.
  if (server?.pid) process.kill(-server.pid, "SIGTERM");
});

async function setPlan(userId: string, plan: string): Promise<void> {
  const { url, service } = state();
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const { error } = await admin.from("profiles").update({ plan }).eq("id", userId);
  if (error) throw new Error(error.message);
}

async function mcp(page: Page, key: string, method: string, params?: unknown, id = 1): Promise<{ status: number; body: Rpc }> {
  const response = await page.request.post(MCP_URL, {
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id, method, ...(params ? { params } : {}) },
  });
  return { status: response.status(), body: (await response.json().catch(() => ({}))) as Rpc };
}

const call = async (page: Page, key: string, name: string, args: Record<string, unknown>) => {
  const { body } = await mcp(page, key, "tools/call", { name, arguments: args });
  const text = body.result?.content?.[0]?.text ?? "";
  return { text, isError: body.result?.isError === true, json: (() => { try { return JSON.parse(text) as Record<string, unknown>; } catch { return null; } })() };
};

async function createKey(page: Page, name: string): Promise<string> {
  await page.goto("/app/settings");
  await page.getByTestId("api-key-name").fill(name);
  await page.getByTestId("api-key-create").click();
  const key = (await page.getByTestId("api-key-created").innerText()).trim();
  expect(key).toMatch(/^ocm_[0-9a-f]{48}$/);
  return key;
}

const initialize = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } };

test("MCP: API key, edit a clip, two-step media generation, revoke", async ({ page }) => {
  test.setTimeout(900_000);
  const user = state().users.a;
  await setPlan(user.id, "starter");
  await signIn(page, user);
  const projectId = await uploadToEditor(page, SOURCE_VIDEO);
  const clipId = /\/app\/editor\/([0-9a-f-]+)$/.exec(page.url())![1]!;

  // The retired route points at the new server.
  const old = await page.request.post("/api/mcp", { data: { jsonrpc: "2.0", id: 1, method: "ping" } });
  expect(old.status()).toBe(410);
  expect(await old.json()).toEqual({ error: "This endpoint moved.", url: MCP_URL });

  // No valid key: 401, nothing leaks.
  expect((await mcp(page, "ocm_" + "0".repeat(48), "initialize", initialize)).status).toBe(401);

  const key = await createKey(page, "E2E MCP");
  await expect(page.getByTestId("api-key-list")).toContainText("E2E MCP");

  const init = await mcp(page, key, "initialize", initialize);
  expect(init.status).toBe(200);
  expect(init.body.result?.protocolVersion).toBe("2025-06-18");
  const tools = (await mcp(page, key, "tools/list")).body.result?.tools?.map((tool) => tool.name) ?? [];
  expect(tools).toEqual(expect.arrayContaining(["list_projects", "list_clips", "get_project_state", "add_text", "generate_media"]));
  expect(tools).not.toContain("capture");
  expect(tools).not.toContain("ask_user");

  expect((await call(page, key, "list_projects", {})).text).toContain(projectId);
  expect((await call(page, key, "list_clips", { project_id: projectId })).text).toContain(clipId);
  expect((await call(page, key, "get_project_state", { clip_id: clipId })).isError).toBe(false);

  // Edits use the Assistant's own tools; each write leaves an "MCP" checkpoint.
  const added = await call(page, key, "add_text", { clip_id: clipId, text: "FROM MCP", start: 0, end: 2 });
  expect(added.isError, added.text).toBe(false);
  const doc = async () => JSON.stringify(await (await page.request.get(`/api/v1/editor/document?clip_id=${clipId}`)).json());
  expect(await doc()).toContain("FROM MCP");
  const history = JSON.stringify(await (await page.request.get(`/api/v1/editor/revisions?clip_id=${clipId}`)).json());
  expect(history).toContain("MCP");

  // Generation: the first call only quotes (no credits, nothing placed), the second with confirm generates.
  const brief = { clip_id: clipId, kind: "image", model: "fake-image", quote: "we built this", idea: "a small team ships fast", subject: "a laptop on a desk at night" };
  const priced = await call(page, key, "generate_media", brief);
  expect(priced.isError, priced.text).toBe(false);
  expect(priced.json?.price_credits).toEqual(expect.any(Number));
  expect(await doc()).not.toContain("a laptop on a desk at night");
  const confirmed = await call(page, key, "generate_media", { clip_id: clipId, confirm: priced.json!.confirm });
  expect(confirmed.isError, confirmed.text).toBe(false);
  expect(confirmed.json?.generation_id).toEqual(expect.any(String));
  expect(await doc()).toContain('"generate":"image"');
  // A hand-edited confirm code is refused, and so is the same code twice.
  const forged = await call(page, key, "generate_media", { clip_id: clipId, confirm: `${String(priced.json!.confirm).slice(0, -2)}xx` });
  expect(forged.isError).toBe(true);
  expect((await call(page, key, "generate_media", { clip_id: clipId, confirm: priced.json!.confirm })).isError).toBe(true);

  // An oversized batch is refused: one POST of many messages cannot get past the rate limit.
  const batch = await page.request.post(MCP_URL, {
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    data: Array.from({ length: 21 }, (_, index) => ({ jsonrpc: "2.0", id: index, method: "ping" })),
  });
  expect(batch.status()).toBe(400);

  // Revoked: the key gets 401 at once.
  await page.reload();
  await page.getByTestId(`api-key-revoke-${key.slice(0, 12)}`).click();
  await expect(page.getByTestId("api-key-list")).toHaveCount(0);
  expect((await mcp(page, key, "tools/list")).status).toBe(401);
});

test("MCP: a free account is refused with the upgrade message", async ({ page }) => {
  const user = state().users.b;
  // Make the key while paid (Session B refuses new keys on the free plan), then drop to free:
  // the key of a free account stays listed but stops working.
  await setPlan(user.id, "starter");
  await signIn(page, user);
  const key = await createKey(page, "E2E free");
  await setPlan(user.id, "free");

  const refused = await mcp(page, key, "initialize", initialize);
  expect(refused.status).toBe(403);
  expect(refused.body.error).toEqual({ code: -32003, message: "Ferreto's MCP connection needs credits. Add credits on the Billing page." });
  expect((await mcp(page, key, "tools/list")).status).toBe(403);
});

/** The founder's customers (2026-12-27): what Claude reads and writes, and what no answer may ever say. */
test("MCP: customers and competitors, without how the radar found anyone", async ({ page }) => {
  const user = state().users.a;
  const { url, service } = state();
  const db = createClient(url, service, { auth: { persistSession: false } });
  const must = <T,>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
    if (r.error) throw new Error(r.error.message);
    return r.data as NonNullable<T>;
  };
  await setPlan(user.id, "starter");
  must(await db.from("credit_ledger").insert({ user_id: user.id, delta: 20_000, reason: "Credits added" }));
  const tag = randomUUID().slice(0, 8);
  must(await db.from("outreach_settings").upsert({ user_id: user.id }));
  must(await db.from("outreach_zones").insert({ user_id: user.id, who: "Local businesses", why: "They need a website", plans: [{ source: "maps", query: "dentist", enabled: true }], position: 1 }));
  const secret = { source: "maps", source_url: `https://secret-source.test/${tag}`, signal: "SECRET-SIGNAL", email_source: "SECRET-EMAIL-SOURCE", email_label: "sure", checked_at: new Date().toISOString() };
  const people = must(
    await db.from("outreach_people").insert([
      { user_id: user.id, ...secret, site: `new-${tag}.test`, name: "New Bakery", email: `ana@new-${tag}.test`, state: "waiting", draft_subject: "Your ovens", draft_body: "Hello Ana", draft_at: new Date().toISOString() },
      { user_id: user.id, ...secret, site: `back-${tag}.test`, name: "Reply Gym", email: `bo@back-${tag}.test`, state: "replied", replied_at: new Date().toISOString() },
      { user_id: user.id, ...secret, site: `no-${tag}.test`, name: "No Vet", email: `cy@no-${tag}.test`, state: "declined" },
      { user_id: user.id, ...secret, site: `gone-${tag}.test`, name: "Dropped", email: `di@gone-${tag}.test`, state: "dropped", drop_reason: "SECRET-DROP" },
    ].map((row) => ({ draft_subject: null, draft_body: null, draft_at: null, replied_at: null, drop_reason: null, ...row }))).select("id, site"),
  );
  const id = (start: string) => people.find((p) => p.site.startsWith(start))!.id;
  must(await db.from("outreach_inbox").insert({ user_id: user.id, person_id: id("back"), event: "reply", kind: "reply", status: "done", zernio_account_id: "fake-gmail", provider_message_id: `reply-${tag}`, body: "Tell me more.", received_at: new Date().toISOString() }));
  const rival = must(await db.from("competitors").insert({ user_id: user.id, site: `rival-${tag}.test`, name: "Rival" }).select("id").single());
  const lead = must(await db.from("competitor_customers").insert({
    user_id: user.id, competitor_id: rival.id, key: `lead-${tag}.test`, site: `lead-${tag}.test`, name: "Lead Dental", how: "credit", evidence: "Site by Rival", evidence_url: `https://lead-${tag}.test/`,
    signals: [{ id: "not_mobile" }], email: `el@lead-${tag}.test`, read_at: new Date().toISOString(),
  }).select("id").single());

  await signIn(page, user);
  const key = await createKey(page, `E2E customers ${tag}`);
  const said: string[] = [];
  const ask = async (name: string, args: Record<string, unknown> = {}) => {
    const answer = await call(page, key, name, args);
    said.push(answer.text);
    return answer;
  };

  type People = { people: { id: string }[] };
  const next = (await ask("who_to_contact")).json as People;
  expect(next.people.map((p) => p.id).filter((p) => people.some((x) => x.id === p))).toEqual([id("back"), id("new")]);
  const found = (await ask("find_customers", { search: tag })).json as People;
  expect(found.people.map((p) => p.id).sort()).toEqual([id("new"), id("back"), id("no")].sort());
  const allowed = async (who: string) => (await ask("check_contact", { who })).json as { allowed: boolean | null; reason: string };
  expect(await allowed(`ana@new-${tag}.test`)).toMatchObject({ allowed: true, reason: "ok" });
  expect(await allowed(`other@no-${tag}.test`)).toMatchObject({ allowed: false, reason: "declined" });
  expect(await allowed(`x@gone-${tag}.test`)).toMatchObject({ allowed: null, reason: "unknown" });

  expect((await ask("save_draft", { who: id("new"), subject: "Bookings", body: "Hello Ana, a question." })).json).toMatchObject({ saved: true, sent: false });
  expect((await ask("save_draft", { who: id("no"), subject: "Again", body: "Hello" })).isError).toBe(true);
  expect((await ask("add_note", { who: `back-${tag}.test`, note: "Call after March." })).isError).toBe(false);
  expect((await ask("log_outcome", { who: id("back"), outcome: "won", amount: 1200.5, currency: "GBP" })).isError).toBe(false);
  // Said again without the amount: what was recorded stays.
  expect((await ask("log_outcome", { who: id("back"), outcome: "won" })).isError).toBe(false);
  const one = await ask("get_customer", { who: `bo@back-${tag}.test` });
  expect(one.json).toMatchObject({ status: "Customer", notes: [{ note: "Call after March.", written_by: "Claude" }] });
  expect((one.json as { worth: string }).worth).toMatch(/1,?200\.50/);
  expect((await ask("block_contact", { who: `new-${tag}.test` })).isError).toBe(false);
  expect(await allowed(`ana@new-${tag}.test`)).toMatchObject({ allowed: false, reason: "blocked" });

  expect((await ask("find_competitor_customers", { worth_writing: true })).json).toMatchObject({ customers: [{ id: lead.id, could_fix: ["Not set up for phones"], on_the_users_list: false }] });
  // The price first; nothing is on the list before the yes.
  const quote = (await ask("add_customers", { businesses: [{ website: `lead-${tag}.test`, note: "Not set up for phones" }] })).json as { price_credits: number; confirm: string };
  expect(quote.price_credits).toBeGreaterThan(0);
  expect((await ask("add_customers", { confirm: quote.confirm })).json).toMatchObject({ added: 1 });
  expect((await ask("find_competitor_customers")).json).toMatchObject({ customers: [{ id: lead.id, on_the_users_list: true }] });
  expect((await ask("list_competitors")).text).toContain(`rival-${tag}.test`);
  expect((await ask("whats_changed")).isError).toBe(false);
  expect((await ask("stop_watching", { id: rival.id })).json).toEqual({ stopped: true });

  // Nothing says how the radar found anyone, and nothing was sent.
  expect(said.join("\n")).not.toMatch(/SECRET|secret-source|"source"|source_url|"signal"|email_source|drop_reason|"maps"/);
  expect(must(await db.from("outreach_messages").select("id").in("person_id", people.map((p) => p.id)))).toEqual([]);

  // Another founder's key reads none of it.
  const other = state().users.b;
  await setPlan(other.id, "starter");
  await page.context().clearCookies();
  await signIn(page, other);
  const otherKey = await createKey(page, `E2E other ${tag}`);
  expect((await call(page, otherKey, "get_customer", { who: id("back") })).isError).toBe(true);
  expect((await call(page, otherKey, "find_customers", { search: tag })).json).toMatchObject({ people: [], total: 0 });
  expect((await call(page, otherKey, "find_competitor_customers", {})).json).toEqual({ customers: [], total: 0 });
  await setPlan(other.id, "free");
});
