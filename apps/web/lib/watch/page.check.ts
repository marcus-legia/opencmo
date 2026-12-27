/** The watch's rules on small made-up pages, no network: `NODE_OPTIONS=--conditions=react-server npx tsx lib/watch/page.check.ts`. */
import assert from "node:assert/strict";

import { compare, type Line } from "./diff";
import { contactPage, creditOn, customersOn, emailOn, makerOn, pageLines, pagesToWatch, signalsOn, siteDomain, storySite } from "./page";
import { robotsAllow } from "./robots";
import { signalText, whyLine, worthWriting, type WatchCustomer } from "./view";

const now = new Date("2026-12-27T09:00:00Z");
const later = (days: number) => new Date(now.getTime() + days * 86_400_000);

// The visible text only, one line a block, each once.
assert.deepEqual(
  pageLines("<head><title>T</title></head><body><script>var a='Hidden'</script><h1>Web <b>design</b></h1><p>For  local\n shops</p><p>For local shops</p><svg><text>no</text></svg></body>"),
  ["Web design", "For local shops"],
);
assert.equal(siteDomain("https://www.Acme.co.uk/x"), "acme.co.uk");
assert.equal(siteDomain("https://bakery.myshopify.com"), "bakery.myshopify.com", "a shop on a shared host is its own site");

assert.equal(siteDomain("https://my_site.com"), null, "not an address the tables take");
const long = pageLines(`<p>${"a".repeat(299)}😀 end</p><p>x &#xD83D; y</p>`);
assert.ok(long.every((line) => line.isWellFormed()), "a cut never leaves half an emoji: the database refuses it");

// Which pages are watched: customers, prices, services; never another host.
assert.deepEqual(
  pagesToWatch('<a href="/work/">Work</a><a href="/work/bakery">B</a><a href="/pricing">P</a><a href="https://evil.test/pricing">x</a><a href="/blog">Blog</a><a href="javascript:1">j</a>', "https://rival.com/"),
  ["https://rival.com/work", "https://rival.com/pricing"],
);

// Customers.
const work = `<header><a href="https://partner.com">Partner</a></header><nav><a href="/work/menu">Menu</a></nav>
<main><a href="https://www.goldenbakery.com/"><h3>Golden Bakery</h3></a><a href="https://smithdental.co.uk">Visit site</a>
<a href="/work/harbour-gym">Harbour Gym</a><a href="/work/page/2">Next</a><a href="https://instagram.com/rival">Instagram</a>
<img alt="Harbour Gym logo" src="a.png"><img alt="Oak Cafe logo" src="b.png"><img alt="Rival logo" src="c.png"><img alt="a team at work" src="d.png"></main>
<footer><a href="https://hosting.com">Hosting</a></footer>`;
const found = customersOn(work, "https://rival.com/work");
assert.deepEqual(found.map((f) => [f.key, f.name, f.how]), [
  ["goldenbakery.com", "Golden Bakery", "linked"],
  ["smithdental.co.uk", "smithdental.co.uk", "linked"],
  ["story:harbour-gym", "Harbour Gym", "case_study"],
  ["logo:oak cafe", "Oak Cafe", "logo"],
]);
assert.deepEqual(customersOn('<a href="https://goldenbakery.com">Golden Bakery</a>', "https://rival.com/"), [], "a link on a page that lists no customers says nothing");

assert.equal(storySite('<p><a href="https://awards.org">Award</a> <a href="https://harbourgym.com/join">Harbour</a></p>', "https://rival.com/work/harbour-gym", "Harbour Gym"), "harbourgym.com");
assert.equal(storySite('<a href="https://hg-fitness.com">Visit the website</a>', "https://rival.com/work/x", "Harbour Gym"), "hg-fitness.com");
assert.equal(storySite('<a href="https://awards.org">Award</a>', "https://rival.com/work/x", "Harbour Gym"), null, "no website named: none is guessed");

// Whose name is on it.
const rival = { name: "Rival", site: "rival.com" };
assert.equal(creditOn('<footer><p>© Bakery. Website by <a href="https://www.rival.com/?ref=b">Rival</a></p></footer>', "https://b.com", rival), "© Bakery. Website by Rival");
assert.equal(creditOn("<footer><p>Site designed by Rival</p></footer>", "https://b.com", rival), "Site designed by Rival");
assert.equal(creditOn("<p>We have no rival in town, designed by Rivalry</p>", "https://b.com", rival), null);
assert.equal(creditOn("<p>Made by a.b</p>", "https://b.com", { name: "a+(b", site: "z.com" }), null, "a name is text, not a pattern");
assert.deepEqual(makerOn('<footer>© 2026 Bakery. Web design by <a href="https://studio.co.uk">Studio North</a></footer>', "https://b.com"), {
  site: "studio.co.uk", name: "Studio North", evidence: "© 2026 Bakery. Web design by Studio North",
});
assert.equal(makerOn('<footer><a href="https://studio.co.uk">Website by Studio North</a></footer>', "https://b.com")?.name, "Studio North");
assert.equal(makerOn('<p>Powered by <a href="https://platform.io">Platform</a></p>', "https://b.com"), null, "a platform is not an agency");
assert.equal(makerOn('<p>Website by <a href="https://wix.com">Wix</a></p>', "https://b.com"), null);
assert.equal(makerOn('<p>Our friends <a href="https://studio.co.uk">Studio North</a></p>', "https://b.com"), null);

const heavy = `<div>${"word ".repeat(40_000)}${'<a href="https://a-site.com">x</a>'.repeat(20_000)}${'<img alt="Some logo">'.repeat(5_000)}</div>`;
const began = Date.now();
makerOn(heavy, "https://b.com");
customersOn(heavy, "https://rival.com/work");
assert.ok(Date.now() - began < 10_000, "a page built to be slow is not");

// What an agency could fix.
const body = "<h1>Golden Bakery</h1><p>Bread daily</p><p>Open at seven</p><p>Find us on Main</p><p>Cakes to order</p>";
assert.deepEqual(signalsOn(`${body}<footer>© 2019-2021 Golden</footer>`, "http://b.com/", now), [{ id: "no_https" }, { id: "not_mobile" }, { id: "old_footer", year: 2021 }, { id: "no_description" }]);
assert.deepEqual(signalsOn(`<meta name="viewport" content="x"><meta name="description" content="Bread">${body}<p>© 2026</p><p>Since 1998</p>`, "https://b.com/", now), []);
assert.deepEqual(signalsOn("<div id=root></div>", "https://b.com/", now), [], "an empty shell is judged on nothing");

// An address the page prints.
assert.equal(emailOn('<a href="mailto:Ana@b.com?subject=Hi">Write</a><p>info@b.com</p>', "b.com"), "ana@b.com");
assert.equal(emailOn("<p>info@b.com or goldenbakery@gmail.com</p>", "b.com"), "info@b.com");
assert.equal(emailOn("<p>help@agency.com, noreply@b.com, logo@2x.png</p>", "b.com"), null, "not someone else's, not a mailbox nobody reads");
assert.equal(contactPage('<a href="https://x.com/contact">x</a><a href="/contact-us">Contact</a>', "https://b.com/"), "https://b.com/contact-us");

// What is news.
const start = compare([], ["Websites for shops", "From $900 a month", "Hello there"], true, now);
assert.deepEqual(start.changes, [], "the first reading is where it starts");
const second = compare(start.lines, ["Websites for shops", "From $1,200 a month", "Hello there", "42"], false, later(7));
assert.deepEqual(second.changes, [{ kind: "price", text: "From $1,200 a month" }], "a new price; the old one only went missing");
const third = compare(second.lines, ["Websites for shops", "From $1,200 a month", "Hello there"], false, later(10));
assert.deepEqual(third.changes, [{ kind: "removed", text: "From $900 a month" }], "gone after a second reading three days on");
assert.deepEqual(compare(third.lines, ["Websites for shops", "From $1,200 a month", "Hello there", "From $900 a month"], false, later(17)).changes, [], "back again is not news");
const kept: Line[] = compare(second.lines, ["Websites for shops", "From $1,200 a month", "Hello there"], false, later(8)).lines;
assert.ok(!kept.some((l) => l.g), "a day later is too soon to call it gone");
assert.equal(compare(start.lines, Array.from({ length: 40 }, (_, i) => `A new line about topic ${i} words`), false, later(7)).changes[0]?.kind, "rewritten", "a new page is one change, not forty");

// robots.txt.
assert.equal(robotsAllow("User-agent: *\nDisallow: /", "/"), false);
assert.equal(robotsAllow("User-agent: *\nDisallow: /private\nAllow: /private/ok", "/private/ok/1"), true);
assert.equal(robotsAllow("User-agent: *\nDisallow:\n", "/x"), true);
assert.equal(robotsAllow("User-agent: FerretoBot\nDisallow: /work\n\nUser-agent: *\nDisallow: /", "/pricing"), true, "our own group wins");
assert.equal(robotsAllow("User-agent: a\nUser-agent: *\nDisallow: /*.pdf$", "/x/a.pdf"), false);
assert.equal(robotsAllow("User-agent: *\nDisallow: /*.pdf$", "/x/a.pdf?x"), true);
assert.equal(robotsAllow("", "/x"), true);

// The page's order and words.
const customer = (over: Partial<WatchCustomer>): WatchCustomer => ({
  id: "1", competitorId: "c", competitor: "Rival", name: "A", site: "a.com", how: "credit", evidence: "", evidenceUrl: "https://a.com/", signals: [], hasEmail: true, read: true, goneAt: null, onList: false, blocked: false, ...over,
});
assert.deepEqual(
  worthWriting([
    customer({ id: "none" }),
    customer({ id: "blocked", blocked: true, goneAt: "x" }),
    customer({ id: "listed", onList: true, goneAt: "x" }),
    customer({ id: "small", signals: [{ id: "no_description" }] }),
    customer({ id: "gone", goneAt: "x" }),
    customer({ id: "nomail", hasEmail: false, goneAt: "x" }),
  ]).map((c) => c.id),
  ["gone", "small", "nomail", "listed"],
);
assert.equal(whyLine(customer({ goneAt: "x" })), "Their website no longer names Rival");
assert.equal(signalText({ id: "old_footer", year: 2021 }), "Footer still says 2021");

console.log("ok: competitor watch, pages");
