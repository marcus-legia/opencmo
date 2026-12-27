/** One round of the watch on made-up websites and a made-up database: `npx tsx lib/watch/run.check.ts`. */
import assert from "node:assert/strict";

import { ReadError } from "./robots";
import { runWatch, type WatchDb } from "./run";

type Call = { name: string; args: Record<string, unknown> };
const lines = "<p>Bread every day</p><p>Open at seven</p><p>Find us on Main</p><p>Cakes to order</p><p>Ask for Ana</p>";
const web: Record<string, string> = {
  "https://rival.com/": `<a href="/work">Work</a><h1>Rival builds websites</h1>${lines}`,
  "https://rival.com/work/gym": `<a href="https://harbourgym.com">Visit the website</a>`,
  "https://bakery.com/": `${lines}<a href="/contact">Contact</a><footer>Website by <a href="https://rival.com">Rival</a></footer>`,
  "https://bakery.com/contact": `${lines}<p>ana@bakery.com</p>`,
  "https://empty.com/": "<div id=root></div>",
  "http://oldsite.com/": `${lines}<p>hi@oldsite.com</p>`,
  "https://cafe.com/": `${lines}<footer>Site by <a href="https://studio.com">Studio</a></footer>`,
};
const read = async (url: string) => {
  if (url === "https://crash.com/") throw new Error("connect ECONNREFUSED 10.0.0.1");
  const html = web[url];
  if (!html) throw new ReadError("This site asks automated readers to stay out.");
  return { url, html };
};
const customer = (id: string, site: string | null, evidenceUrl = "https://rival.com/work") => ({ kind: "customer", id, user: "u", competitor: "c", customer: "Harbour Gym", site, how: "linked", evidenceUrl, name: "Rival", domain: "rival.com" });

function database(work: unknown[], fail?: string) {
  const calls: Call[] = [];
  const db: WatchDb = {
    rpc: async (name, args = {}) => {
      if (name === "competitor_watch_claim") return { data: work, error: null };
      calls.push({ name, args });
      return { data: null, error: args.p_customer === fail && fail ? { message: "boom" } : null };
    },
  };
  return { db, of: (key: string, value: string) => calls.find((c) => c.args[key] === value)?.args, calls };
}

async function main() {
  const quiet = [console.warn, console.error] as const;
  console.warn = console.error = () => {};
  const work = [
    { kind: "page", id: "home", user: "u", competitor: "c", url: "https://rival.com/", lines: [], baseline: true, claim: "t1", name: "Rival", domain: "rival.com" },
    customer("story", null, "https://rival.com/work/gym"),
    customer("bakery", "bakery.com"),
    customer("empty", "empty.com"),
    customer("closed", "closed.com"),
    customer("crash", "crash.com"),
    customer("old", "oldsite.com"),
    { kind: "site", user: "u", site: "cafe.com" },
  ];
  const { db, of, calls } = database(work, "story");
  const result = await runWatch(db, read, { budgetMs: 10_000 });
  [console.warn, console.error] = quiet;

  assert.equal(calls.length, 8, "each piece of work is saved once, also after one that failed to save");
  assert.deepEqual(result, { read: 7, failed: 5 });
  assert.deepEqual(of("p_page", "home")?.p_more, ["https://rival.com/work"]);
  assert.equal(of("p_page", "home")?.p_claim, "t1");
  assert.deepEqual((of("p_customer", "old")?.p_signals as { id: string }[])[0], { id: "no_https" }, "a site that only answers without https is read, and says so");
  assert.deepEqual(of("p_page", "home")?.p_events, [], "the first reading is not news");
  assert.equal(of("p_customer", "story")?.p_site, "harbourgym.com");
  assert.equal(of("p_customer", "bakery")?.p_credit, "Website by Rival");
  assert.equal(of("p_customer", "bakery")?.p_email, "ana@bakery.com", "the contact page, when the home page prints none");
  assert.match(String(of("p_customer", "empty")?.p_error), /almost no text/, "an empty shell never says a name is gone");
  assert.match(String(of("p_customer", "closed")?.p_error), /stay out/);
  assert.equal(of("p_customer", "crash")?.p_error, "The page did not open.", "an inside error is never shown");
  assert.equal(of("p_site", "cafe.com")?.p_maker_site, "studio.com");

  const late = database(work);
  assert.deepEqual(await runWatch(late.db, read, { budgetMs: 0 }), { read: 0, failed: 0 }, "out of time: the rest waits for tomorrow");
  assert.equal(late.calls.length, 0);
  const hung = await runWatch(database(work).db, () => new Promise(() => {}), { budgetMs: 20, graceMs: 20 });
  assert.deepEqual(hung, { read: 0, failed: 0 }, "a site that never answers does not hold the caller");
  console.log("ok: competitor watch, one round");
}
void main();
