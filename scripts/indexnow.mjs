#!/usr/bin/env node
/**
 * Tells IndexNow that pages changed, so Bing (and Yandex, Naver, Seznam, which share the protocol) fetch them in
 * minutes instead of waiting for their own crawl. Google does not take part.
 *
 *   node scripts/indexnow.mjs                                  # every URL in the live sitemap
 *   node scripts/indexnow.mjs /blog/find-customers-on-reddit   # only these (paths or absolute URLs)
 *
 * Run it AFTER the deploy is live: IndexNow fetches each URL itself, and a 404 at this moment is the page it keeps.
 * The blog has no automatic publish (the owner edits posts by hand), so this is a step of that same hand: push, wait
 * for Vercel, run this.
 *
 * The key is public on purpose — `KEY_FILE` is served at the root of the site and is how IndexNow checks that whoever
 * pings owns the domain. It is not a secret and does not belong in the environment.
 */
// Not a secret: the same value is served at `KEY_FILE`, which is how IndexNow checks we own the site.
const KEY = "1c03bbff9129493b91aea15511620705";
const SITE = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || "https://ferreto.io";
const KEY_FILE = `${SITE}/${KEY}.txt`;
const ENDPOINT = "https://api.indexnow.org/indexnow";

const die = (message) => {
  console.error(`indexnow: ${message}`);
  process.exit(1);
};

/** The key file must already answer with exactly the key, or every URL in the batch is rejected as unverified. */
async function assertKeyIsLive() {
  const response = await fetch(KEY_FILE).catch((error) => die(`cannot reach ${KEY_FILE} (${error.message})`));
  if (!response.ok) die(`${KEY_FILE} answered ${response.status}. Deploy first: the key file ships in apps/web/public/.`);
  const body = (await response.text()).trim();
  if (body !== KEY) die(`${KEY_FILE} holds ${JSON.stringify(body.slice(0, 80))}, not the key.`);
}

async function sitemapUrls() {
  const response = await fetch(`${SITE}/sitemap.xml`);
  if (!response.ok) die(`${SITE}/sitemap.xml answered ${response.status}.`);
  const urls = [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1].trim());
  if (urls.length === 0) die("the sitemap lists no URL.");
  return urls;
}

const args = process.argv.slice(2);
await assertKeyIsLive();
const urlList = args.length > 0 ? args.map((arg) => (arg.startsWith("http") ? arg : `${SITE}${arg.startsWith("/") ? arg : `/${arg}`}`)) : await sitemapUrls();

const offSite = urlList.filter((url) => !url.startsWith(`${SITE}/`) && url !== SITE);
if (offSite.length > 0) die(`not on ${SITE}: ${offSite.join(", ")}`);

const response = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: new URL(SITE).host, key: KEY, keyLocation: KEY_FILE, urlList }),
});

// 200 and 202 both mean accepted; 202 only adds that the key file has not been re-checked yet.
if (!response.ok) die(`${ENDPOINT} answered ${response.status} ${response.statusText}: ${(await response.text()).slice(0, 300)}`);
console.log(`indexnow: ${urlList.length} URL${urlList.length === 1 ? "" : "s"} accepted (${response.status}).`);
for (const url of urlList) console.log(`  ${url}`);
