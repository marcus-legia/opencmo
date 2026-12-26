/**
 * Every email uses one layout (2026-12-01): a whole document with a preheader, everything escaped, inline styles only
 * (Gmail drops <style>), a GIF logo with a still beside it, and a table-cell button Outlook draws. And what every email must not say: how
 * Ferreto finds people (owner, 2026-12-22), the old name, or anything the copy rules forbid.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/notify/layout.check.ts
 */
import assert from "node:assert/strict";

import { slopIssues } from "../cmo/slop";
import { accountNoticeMail, sendAccountNotices } from "./account-notices";
import { emailLayout, button, item, replyPanel } from "./layout";
import { EMAIL_SAMPLES } from "./samples";

const html = emailLayout({ preview: "Pre <x>", title: "T & <b>", date: "D <d>", body: item({ title: "<i>", href: "https://a.test/?a=1&b=2", note: "N <n>", tile: "<", first: true }) + replyPanel({ name: "<s>", person: null, words: "one\n\n<script>" }) + button("https://a.test", "Go"), footer: ["F <f>"], links: [{ href: "https://a.test/s", label: "S" }] });
assert.ok(html.startsWith("<!doctype html>") && html.endsWith("</html>"), "a whole document");
for (const text of ["Pre &lt;x&gt;", "T &amp; &lt;b&gt;", "D &lt;d&gt;", "&lt;i&gt;", "N &lt;n&gt;", "&lt;s&gt;", "one<br><br>&lt;script&gt;", "F &lt;f&gt;"]) assert.ok(html.includes(text), `escaped: ${text}`);
assert.ok(html.includes('href="https://a.test/?a=1&amp;b=2"'), "hrefs are escaped");
assert.ok(/bgcolor="#d63d11"/.test(html), "the button is a table cell with a bgcolor");

for (const [name, mail] of Object.entries(EMAIL_SAMPLES)) {
  const all = `${mail.subject}\n${mail.text}\n${mail.html}`;
  assert.ok(mail.html.startsWith("<!doctype html>") && mail.html.includes("https://ferreto.io/email/logo.gif") && mail.html.includes("https://ferreto.io/email/logo.png"), `${name} uses the layout`);
  assert.ok(!/<style|<script|\.svg/.test(mail.html), `${name}: inline styles, no script, no SVG`);
  assert.ok(Buffer.byteLength(mail.html) < 90_000, `${name}: Gmail cuts an email at 102 KB`);
  assert.ok(!/undefined|null|NaN|\[object/.test(all), `${name} says nothing broken`);
  assert.ok(!/—/.test(all), `${name}: no em dashes`);
  assert.ok(!/opencmo|r\/[a-z]|hacker news|google maps|in your voice|AI CMO/i.test(all), `${name}: not the old name, not how people are found`);
  assert.ok(mail.subject.length > 5 && mail.subject.length <= 150 && !/[\r\n]/.test(mail.subject), `${name}: one line of subject`);
  assert.equal(mail.html.match(/border-radius:999px;background/g)?.length ?? 0, 1, `${name}: one button`);
}
assert.deepEqual(slopIssues(EMAIL_SAMPLES["01-welcome"]!.text), [], "the welcome passes NO_AI_SLOP");
assert.ok(EMAIL_SAMPLES["01-welcome"]!.text.includes("You read it and press Send"), "the welcome says nothing goes out on its own");
// An email about money or the account cannot be stopped, so it does not offer to.
for (const [name, mail] of Object.entries(EMAIL_SAMPLES)) assert.equal(/unsubscribe/.test(mail.html), /^0[2-6]/.test(name), `${name}: a stop link only where it stops this email`);

const gone = accountNoticeMail({ kind: "deletion", at: new Date("2028-01-11T00:00:00Z") }, "https://ferreto.io/");
assert.equal(gone.subject, "Your Ferreto account will be deleted on January 11, 2028");
assert.ok(gone.text.includes("https://ferreto.io/app/billing"));

async function main() {
  const calls: [string, unknown][] = [];
  const rows = [
    { user_id: "u1", email: "a@b.test", kind: "account_lost", ref: "acc", detail: "linkedin Reyes Web Studio", happens_at: null },
    { user_id: "u2", email: "c@d.test", kind: "deletion_7", ref: "2028-01-11", detail: null, happens_at: "2028-01-11T00:00:00Z" },
  ];
  const db = { rpc: async (name: string, args: unknown) => (calls.push([name, args]), { data: name === "founder_notices_claim" ? rows : null, error: null }) } as never;
  assert.equal(await sendAccountNotices(db, null, { appUrl: "https://ferreto.io" }), 0);
  assert.equal(calls.length, 0, "no way to send: nothing is claimed");
  const sent: string[] = [];
  const once = { name: "local" as const, send: async (m: { to: string; subject: string }) => { if (m.to === "c@d.test") throw new Error("down"); sent.push(m.subject); return { id: "1" }; } };
  assert.equal(await sendAccountNotices(db, once, { appUrl: "https://ferreto.io" }), 1);
  assert.deepEqual(sent, ["Your LinkedIn account lost its connection"]);
  assert.deepEqual(calls.at(-1), ["founder_notice_release", { p_user: "u2", p_kind: "deletion_7", p_ref: "2028-01-11" }], "one that failed is given back");
  console.log(`layout.check: ${Object.keys(EMAIL_SAMPLES).length} emails use the one layout`);
}
void main();
