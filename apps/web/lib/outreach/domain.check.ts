/**
 * A founder's domain read from a made-up DNS, and the words the page says about it.
 *
 *     cd apps/web && npx tsx lib/outreach/domain.check.ts
 */
import assert from "node:assert/strict";

import { checkDueDomains, readDkim, readDmarc, readDomain, readSpf, type Txt } from "./domain";
import { MAILBOX_MAX, domainOk, domainRows, domainWeak, pauseText, rampLine, readSending } from "./health";

const DOWN = "down";
const dns = (zone: Record<string, string[] | typeof DOWN>): Txt & { asked: string[] } => {
  const asked: string[] = [];
  return Object.assign(
    async (name: string) => {
      asked.push(name);
      const found = zone[name];
      if (found === DOWN) throw new Error("timeout");
      return found ?? [];
    },
    { asked },
  );
};
const spf = (record: string | string[], more: Record<string, string[] | typeof DOWN> = {}) =>
  readSpf("a.test", dns({ "a.test": [record].flat(), ...more }));

async function main() {
  // SPF, read as a mail server reads it.
  assert.equal(await spf("v=spf1 include:_spf.google.com ~all"), "ok");
  assert.equal(await spf(["google-site-verification=x", "V=SPF1 mx include:_SPF.google.com -all"]), "ok");
  assert.equal(await spf([]), "missing");
  assert.equal(await spf("v=spf10 include:_spf.google.com"), "missing", "not an SPF record");
  assert.equal(await spf("v=spf1 include:mailgun.org ~all", { "mailgun.org": ["v=spf1 ip4:1.2.3.4 ~all"] }), "no_google");
  assert.equal(await spf("v=spf1 -all include:_spf.google.com"), "no_google", "nothing after `all` is read");
  assert.equal(await spf("v=spf1 -include:_spf.google.com ~all"), "no_google", "Google turned away");
  assert.equal(await spf("v=spf1 redirect=_spf.google.com"), "ok");
  assert.equal(await spf("v=spf1 include:spf.host.test ~all", { "spf.host.test": ["v=spf1 include:_spf.google.com ~all"] }), "ok", "through another include");
  assert.equal(await spf("v=spf1 redirect=spf.host.test", { "spf.host.test": ["v=spf1 include:_spf.google.com -all"] }), "ok");
  assert.equal(await spf(["v=spf1 include:_spf.google.com ~all", "v=spf1 mx ~all"]), "two_records");
  const many = Array.from({ length: 10 }, (_, i) => `include:s${i}.test`).join(" ");
  assert.equal(await spf(`v=spf1 ${many} include:_spf.google.com ~all`), "too_many", "Google is the eleventh");
  assert.equal(await spf(`v=spf1 include:_spf.google.com ${many} ~all`), "ok", "Google first: nobody reads on");
  assert.equal(await spf("v=spf1 include:a.test ~all"), "too_many", "a record that includes itself ends");
  assert.equal(await spf("v=spf1 include:%{i}.x.test ~all"), "no_google", "a macro is not followed");
  assert.equal(await spf("v=spf1 include:slow.test ~all", { "slow.test": DOWN }), "unknown");
  assert.equal(await readSpf("a.test", dns({ "a.test": DOWN })), "unknown", "no answer is not a no");

  // DKIM and DMARC.
  assert.equal(await readDkim("a.test", dns({ "google._domainkey.a.test": ["v=DKIM1; k=rsa; p=MIIBIjAN"] })), "ok");
  assert.equal(await readDkim("a.test", dns({ "google._domainkey.a.test": ["v=DKIM1; k=rsa; p="] })), "missing", "a key taken back");
  assert.equal(await readDkim("a.test", dns({})), "missing");
  assert.equal(await readDmarc("a.test", dns({ "_dmarc.a.test": ["v=DMARC1; p=none"] })), "ok");
  const up = dns({ "_dmarc.a.test": ["v=DMARC1; p=reject"] });
  assert.equal(await readDmarc("mail.a.test", up), "ok", "the domain above");
  const none = dns({});
  assert.equal(await readDmarc("mail.a.test", none), "missing");
  assert.deepEqual(none.asked, ["_dmarc.mail.a.test", "_dmarc.a.test"], "never the top level alone");
  assert.equal(await readDmarc("a.test", dns({ "_dmarc.a.test": ["v=DMARC1; p=none", "v=DMARC1; p=reject"] })), "two_records");

  // The whole address.
  const gmail = dns({});
  assert.deepEqual(await readDomain("me@gmail.com", gmail), { kind: "gmail" });
  assert.equal(gmail.asked.length, 0, "nothing to read for gmail.com");
  assert.equal(await readDomain("me@localhost", gmail), null);
  assert.deepEqual(await readDomain("me@a.test", dns({})), { kind: "domain", spf: "unknown", dkim: "unknown", dmarc: "unknown" },
    "a DNS that does not know Google either is not believed");
  const bare = await readDomain("me@a.test", dns({ "_spf.google.com": ["v=spf1 ip4:1.2.3.4 ~all"] }));
  assert.deepEqual(bare, { kind: "domain", spf: "missing", dkim: "missing", dmarc: "missing" });
  assert.ok(bare && domainWeak(bare) && !domainOk(bare));

  // Held at the first step only when DNS really said neither is there.
  const d = { kind: "domain", spf: "ok", dkim: "ok", dmarc: "ok" } as const;
  assert.ok(domainOk(d));
  assert.ok(!domainWeak({ ...d, spf: "missing" }), "DKIM alone is enough for Gmail");
  assert.ok(!domainWeak({ ...d, dkim: "missing" }), "so is SPF");
  assert.ok(!domainWeak({ ...d, spf: "unknown", dkim: "missing" }) && !domainWeak({ ...d, spf: "missing", dkim: "unknown" }));
  assert.ok(domainWeak({ ...d, spf: "too_many", dkim: "missing" }));

  // What the page says: a record to copy only where one can be copied as it is.
  const rows = domainRows({ kind: "domain", spf: "missing", dkim: "missing", dmarc: "missing" }, "a.test");
  assert.deepEqual(rows.map((r) => r.record?.name ?? null), ["a.test", null, "_dmarc.a.test"]);
  assert.ok(rows.every((r) => r.state === "fix" && r.help?.endsWith(`set-up-${r.key}`)));
  assert.equal(domainRows({ kind: "domain", spf: "no_google", dkim: "ok", dmarc: "ok" }, "a.test")[0]!.record, undefined, "a second SPF record would break both");
  assert.ok(domainRows(d, "a.test").every((r) => r.state === "ok" && !r.help));

  // The database's answer.
  const sending = readSending({ sent: 3, cap: 10, ramp: 15, domain: { kind: "domain", spf: "ok", dkim: "x", dmarc: "ok", ok: false },
    pause: { reason: "refused", count: 3, sent: 80, until: "2026-12-29T00:00:00Z" } });
  assert.deepEqual(sending.domain, { kind: "domain", spf: "ok", dkim: "unknown", dmarc: "ok" });
  assert.equal(sending.pause?.reason, "refused");
  assert.deepEqual(readSending(null), { sent: 0, cap: 0, ramp: null, pause: null, domain: null });
  assert.match(pauseText(sending.pause!).line, /^Mail servers refused 3 of your last 80 because of the sender/);
  assert.match(pauseText({ ...sending.pause!, reason: "bounces" }).line, /^3 of your last 80 emails came back/);
  assert.match(rampLine({ ramp: 10, domain: bare }), /stays at 10 .* until SPF or DKIM/);
  assert.match(rampLine({ ramp: 15, domain: d }), /up to 50/);
  assert.match(rampLine({ ramp: MAILBOX_MAX, domain: d }), /the most/);

  // The hourly part: one that fails does not stop the others.
  const saved: Record<string, unknown>[] = [];
  const db = {
    rpc: async (name: string, args: Record<string, unknown> = {}) => {
      if (name === "outreach_domains_due")
        return { data: [{ user_id: "u1", address: "me@a.test" }, { user_id: "u2", address: "me@b.test" }, { user_id: "u3", address: "me@gmail.com" }], error: null };
      if (args.p_user === "u1") return { data: null, error: { message: "no" } };
      saved.push(args);
      return { data: null, error: null };
    },
  };
  const warn = console.warn;
  console.warn = () => undefined;
  assert.equal(await checkDueDomains(db, dns({ "b.test": ["v=spf1 include:_spf.google.com ~all"] })), 2);
  console.warn = warn;
  assert.deepEqual(saved, [
    { p_user: "u2", p_address: "me@b.test", p_domain: { kind: "domain", spf: "ok", dkim: "missing", dmarc: "missing", ok: false }, p_weak: false },
    { p_user: "u3", p_address: "me@gmail.com", p_domain: { kind: "gmail", ok: true }, p_weak: false },
  ].sort((a, b) => saved.findIndex((s) => s.p_user === a.p_user) - saved.findIndex((s) => s.p_user === b.p_user)));
  console.log("domain check: ok");
}
void main();
