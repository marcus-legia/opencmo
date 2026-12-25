/**
 * The "someone wrote back" email (2026-12-25): what it says, that a stranger's words are escaped, and that a failed send
 * gives its claim back.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/notify/reply-alert.check.ts
 */
import assert from "node:assert/strict";

import type { SupabaseClient } from "@supabase/supabase-js";

import { buildReplyAlert, replyAlertLine, sendReplyAlerts } from "./reply-alert";

const alert = { name: "One Studio", personName: "Ana Lee", from: "ana@one.test", body: "What does it <b>cost</b>?" };
assert.equal(replyAlertLine(alert), "Ana Lee from One Studio wrote back");
assert.equal(replyAlertLine({ name: "Two\r\nBcc: x@y.z", personName: null }), "Two Bcc: x@y.z wrote back", "one line, whatever the name holds");
const mail = buildReplyAlert(alert, "https://ferreto.io/");
assert.ok(mail.html.includes("What does it &lt;b&gt;cost&lt;/b&gt;?") && !mail.html.includes("<b>cost</b>"));
assert.ok(mail.html.includes("https://ferreto.io/app/agents/email/replies"));
assert.ok(mail.text.includes("https://ferreto.io/app/agents/email/settings"));
assert.ok(buildReplyAlert({ ...alert, body: "word ".repeat(2000) }, "https://ferreto.io").text.length < 1200);
assert.ok(buildReplyAlert({ ...alert, body: null }, "https://ferreto.io").html.includes("They sent no text"));

const row = { inbox_id: "i1", user_id: "u1", email: "me@test.local", name: "One Studio", person_name: null, from_email: "a@one.test", body: "Yes", wants_email: true, wants_push: true };
function db(rows: unknown[]) {
  const calls: string[] = [];
  const rpc = async (name: string) => {
    calls.push(name);
    if (name === "outreach_reply_alerts_claim") return { data: rows, error: null };
    if (name === "notify_settings_for") return { data: { unsubscribe_token: "t", email_digest: true }, error: null };
    return { data: null, error: null };
  };
  return { calls, client: { rpc } as unknown as SupabaseClient };
}

async function main() {
  const to: string[] = [];
  const ok = { name: "local" as const, send: async (m: { to: string }) => (to.push(m.to), { id: "1" }) };
  const good = db([row, { ...row, inbox_id: "i2", wants_email: false }]);
  assert.equal(await sendReplyAlerts(good.client, ok, null, { appUrl: "https://ferreto.io" }), 1);
  assert.deepEqual(to, ["me@test.local"], "a founder who turned them off gets none");
  assert.ok(!good.calls.includes("outreach_reply_alert_release"));

  const bad = db([row]);
  assert.equal(await sendReplyAlerts(bad.client, { name: "local", send: async () => { throw new Error("down"); } }, null, { appUrl: "https://ferreto.io" }), 0);
  assert.ok(bad.calls.includes("outreach_reply_alert_release"), "tried again next hour");

  const none = db([row]);
  assert.equal(await sendReplyAlerts(none.client, null, null, { appUrl: "https://ferreto.io" }), 0);
  assert.deepEqual(none.calls, [], "nothing is claimed when nothing can be sent");
  console.log("reply alert: ok");
}
void main();
