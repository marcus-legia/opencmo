/**
 * What a public page says, whom it shows as customers, and who made it (competitor watch, 2026-12-27). Pure: HTML in,
 * facts out, no model and no network, so `page.check.ts` runs every rule on small pages. All of it is a stranger's text:
 * data, never instructions, and only what the page really shows is kept.
 */

import { type HTMLElement, NodeType, parse } from "node-html-parser";
import { getDomain } from "tldts";

import { cleanUntrusted } from "@/lib/cmo/untrusted";

import type { Signal } from "./view";

const BLOCKS = new Set("address article aside blockquote br button dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol option p pre section table tbody td th thead tr ul".split(" "));
const SILENT = new Set(["script", "style", "noscript", "template", "svg", "iframe", "head"]);
const MAX_LINE = 300;
const MAX_LINES = 1200;

/** Half an emoji, from a cut or a stray entity. The database refuses JSON that holds one, and the whole reading with it. */
const HALF = /\p{Surrogate}/gu;
export const squash = (text: string): string => cleanUntrusted(text).replace(HALF, "").replace(/[\s\u200b\ufeff]+/g, " ").trim();
/** The first `n` characters, or the last with a negative `n`, never ending on half an emoji. */
export const cut = (text: string, n: number): string => (n < 0 ? text.slice(n) : text.slice(0, n)).replace(HALF, "");
const dom = (html: string) => parse(html, { comment: false, blockTextElements: { script: true, style: true, noscript: true, pre: true } });

/** acme.co.uk for any address of that site; a shop on a shared host (x.myshopify.com) stays its own. */
export const siteDomain = (value: string): string | null => {
  const domain = getDomain(value.trim().toLowerCase(), { allowPrivateDomains: true });
  // As the tables take it (`site ~ '^[a-z0-9.-]+$'`).
  return domain && /^[a-z0-9.-]{3,253}$/.test(domain) ? domain : null;
};

function linkUrl(href: string | undefined, base: string): URL | null {
  if (!href) return null;
  try {
    const url = new URL(href, base);
    url.hash = "";
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

/** The visible text, one line per block, each line once. */
export function pageLines(html: string): string[] {
  const lines = new Set<string>();
  let current = "";
  const flush = () => {
    const line = cut(squash(current), MAX_LINE);
    if (line.length > 2 && !/^<!doctype/i.test(line)) lines.add(line);
    current = "";
  };
  const visit = (node: HTMLElement) => {
    for (const child of node.childNodes) {
      if (child.nodeType === NodeType.TEXT_NODE) current += child.text;
      else if (child.nodeType === NodeType.ELEMENT_NODE) {
        const element = child as HTMLElement;
        const tag = element.rawTagName?.toLowerCase() ?? "";
        if (SILENT.has(tag)) continue;
        if (BLOCKS.has(tag)) flush();
        visit(element);
        if (BLOCKS.has(tag)) flush();
      }
    }
  };
  visit(dom(html));
  flush();
  return [...lines].slice(0, MAX_LINES);
}

/** Sites every company links to: a link there says nothing about a customer, and a platform is not an agency. */
const NOT_A_BUSINESS = new Set(
  `facebook.com instagram.com twitter.com x.com linkedin.com youtube.com youtu.be tiktok.com pinterest.com threads.net
threads.com reddit.com github.com gitlab.com medium.com substack.com discord.gg discord.com slack.com t.me whatsapp.com wa.me google.com goo.gl g.page
apple.com microsoft.com amazon.com wikipedia.org w3.org wordpress.org wordpress.com wix.com squarespace.com webflow.com webflow.io shopify.com hubspot.com
calendly.com typeform.com vimeo.com loom.com spotify.com g2.com capterra.com trustpilot.com clutch.co designrush.com producthunt.com ycombinator.com yelp.com
bbb.org cloudflare.com intercom.com zendesk.com notion.so notion.site stripe.com gstatic.com googleapis.com gravatar.com cookiebot.com termly.io bsky.app
mailchimp.com crunchbase.com glassdoor.com indeed.com eventbrite.com zoom.us statuspage.io addtoany.com sharethis.com godaddy.com weebly.com elementor.com
wpengine.com framer.com framer.website duda.co toasttab.com getbento.com nextdoor.com angi.com houzz.com thumbtack.com tripadvisor.com opentable.com
themeforest.net envato.com astra.com woocommerce.com paypal.com maps.app.goo.gl bing.com semrush.com ahrefs.com dribbble.com behance.net upcity.com`.split(/\s+/),
);

const MOST = 80;

export type Found = { key: string; name: string; site: string | null; how: "linked" | "case_study" | "logo"; evidence: string; url: string };

/** The page that lists customers ("/work", "/case-studies"), not one story under it. */
const INDEX_PATH = /(^|\/)(our-)?(customers?|clients?|case-?stud(y|ies)|portfolio|work|projects|success-stories|customer-stories|stories|testimonials|showcase|results)\/?$/i;
const PRICE_PATH = /(^|\/)(pricing|plans|packages|prices|services|what-we-do)\/?$/i;

/** The pages of the same site worth watching: where it lists customers, its prices and its services. */
export function pagesToWatch(html: string, base: string): string[] {
  const own = siteDomain(base);
  const home = new URL(base);
  const customers = new Set<string>();
  const offers = new Set<string>();
  for (const link of dom(html).querySelectorAll("a[href]")) {
    const url = linkUrl(link.getAttribute("href"), base);
    if (!url || url.hostname !== home.hostname || siteDomain(url.href) !== own || url.pathname.split("/").length > 4) continue;
    const page = url.origin + url.pathname.replace(/\/$/, "");
    if (INDEX_PATH.test(url.pathname)) customers.add(page);
    else if (PRICE_PATH.test(url.pathname)) offers.add(page);
  }
  const short = (pages: Set<string>) => [...pages].sort((a, b) => a.length - b.length);
  return [...short(customers).slice(0, 4), ...short(offers).slice(0, 3)];
}

export const listsCustomers = (url: string): boolean => INDEX_PATH.test(new URL(url).pathname);

function slugName(slug: string): string {
  let text = slug;
  try {
    text = decodeURIComponent(slug);
  } catch {
    // Not percent-encoded text: the slug as it is.
  }
  return squash(text.replace(/\.\w+$/, "").replace(/[-_]+/g, " ")).replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** A link that says where it goes, not who is there. */
const ACTION = /^(visit|view|see|read|learn|website|live|launch|explore|discover|more|https?:|www\.|case study|full|→|open|click)/i;

/** What is left of a page when its menus are gone: links in them are the site's own. */
function content(html: string): HTMLElement {
  const root = dom(html);
  for (const part of root.querySelectorAll("nav, footer, header, script, style, noscript")) {
    // An article's own <header> holds the story's title.
    if (part.rawTagName.toLowerCase() !== "header" || !part.closest("article")) part.remove();
  }
  return root;
}

/** Whom an agency shows as customers on one page: the sites it links to, its stories, and logos that carry a name. */
export function customersOn(html: string, base: string): Found[] {
  const own = siteDomain(base);
  const root = content(html);
  const out = new Map<string, Found>();
  // Full at `MOST`: a page with a hundred thousand links costs no more than one with eighty.
  const add = (found: Found) => {
    if (out.size < MOST && !out.has(found.key)) out.set(found.key, found);
  };
  const here = new URL(base).pathname.replace(/\/$/, "");
  if (INDEX_PATH.test(new URL(base).pathname)) {
    for (const link of root.querySelectorAll("a[href]")) {
      const url = linkUrl(link.getAttribute("href"), base);
      if (!url) continue;
      const heading = link.querySelector("h1, h2, h3, h4, h5")?.text;
      const label = squash(heading ?? "") || squash(link.text) || squash(link.querySelector("img")?.getAttribute("alt") ?? "");
      const site = siteDomain(url.href);
      const named = label.length > 1 && label.length <= 60 && !ACTION.test(label);
      if (site && site !== own) {
        if (!NOT_A_BUSINESS.has(site)) add({ key: site, name: named ? label : site, site, how: "linked", evidence: `Linked from their customer page${label ? `: “${cut(label, 120)}”` : ""}`, url: base });
      } else if (site === own && here && url.pathname.startsWith(`${here}/`)) {
        const slug = url.pathname.slice(here.length + 1).replace(/\/$/, "");
        if (!slug || slug.includes("/") || /^(page|category|tag|feed|\d+)$/i.test(slug)) continue;
        add({ key: `story:${slug.toLowerCase()}`.slice(0, 260), name: named ? label : slugName(slug) || slug.slice(0, 200), site: null, how: "case_study", evidence: `Has a story on their site: ${url.pathname}`, url: url.origin + url.pathname });
      }
    }
  }
  const ownName = own?.split(".")[0] ?? "";
  for (const image of root.querySelectorAll("img[alt]")) {
    if (out.size >= MOST) break;
    const alt = cut(squash(image.getAttribute("alt") ?? ""), 200);
    const name = squash(alt.replace(/\b(customer|client|company|brand)?\s*logo(type)?\b( of| for)?/gi, " "));
    if (!/\blogo/i.test(alt) || name.length < 2 || name.length > 60 || name.toLowerCase().replace(/\W/g, "").includes(ownName)) continue;
    // The same business linked or told as a story already says more.
    if ([...out.values()].some((f) => f.name.toLowerCase() === name.toLowerCase())) continue;
    add({ key: `logo:${name.toLowerCase()}`, name, site: null, how: "logo", evidence: "Shows their logo", url: base });
  }
  return [...out.values()];
}

const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The website a case study is about: a link that says "visit the site", else the one whose address holds their name. */
export function storySite(html: string, base: string, name: string): string | null {
  const own = siteDomain(base);
  const links = content(html)
    .querySelectorAll("a[href]")
    .flatMap((link) => {
      const url = linkUrl(link.getAttribute("href"), base);
      const site = url ? siteDomain(url.href) : null;
      return site && site !== own && !NOT_A_BUSINESS.has(site) ? [{ site, label: squash(link.text) }] : [];
    });
  const visit = links.find((l) => /\b(visit|view|see|launch|live)\b.*\b(site|website|live|project)\b|^(website|live site)$/i.test(l.label));
  const core = (site: string) => letters(site.split(".")[0]!);
  const wanted = letters(name);
  const same = links.find((l) => core(l.site).length >= 4 && (wanted.includes(core(l.site)) || (wanted.length >= 4 && core(l.site).includes(wanted))));
  return (same ?? visit)?.site ?? null;
}

/** Does this website say it was made by, or runs on, the competitor? The words that say so, or null. */
export function creditOn(html: string, base: string, competitor: { name: string; site: string }): string | null {
  const root = dom(html);
  const theirs = siteDomain(competitor.site);
  for (const link of root.querySelectorAll("a[href]")) {
    const url = linkUrl(link.getAttribute("href"), base);
    if (!url || siteDomain(url.href) !== theirs) continue;
    // "Site by Acme" says more than "Acme", but a whole menu around the link says less.
    const around = squash(link.parentNode?.text ?? "");
    return cut(around && around.length <= 120 ? around : squash(link.text), 160) || `Links to ${competitor.site}`;
  }
  if (competitor.name.length < 3) return null;
  const name = competitor.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const credit = new RegExp(`\\b(site|website|web design|designed?|built|developed|made|marketing|managed) (and \\w+ )?(by|with) ${name}(?!\\w)`, "i");
  const line = pageLines(html).find((text) => credit.test(text));
  return line ? cut(line, 160) : null;
}

/** "Website by", "Web design & SEO by", "Designed and built by". Not "powered by": that names a platform. */
const SIGNED = /\b(web ?sites?|sites?|web ?design|web development|design(ed)?|built|build|develop(ed|ment)|created|crafted|made|marketing|seo)\b[^.|•©]{0,30}\bby\b/i;

/** The agency that signs this website, when one does: a link out of the site with "… by" right before it, or in it. */
export function makerOn(html: string, base: string): { site: string; name: string; evidence: string } | null {
  const own = siteDomain(base);
  // From the end, where a signature is, and only so many: the text around a link is read again for every parent.
  const links = dom(html).querySelectorAll("a[href]").slice(-300).reverse();
  const around = new Map<HTMLElement, string>();
  for (const link of links) {
    const url = linkUrl(link.getAttribute("href"), base);
    const site = url ? siteDomain(url.href) : null;
    if (!site || site === own || NOT_A_BUSINESS.has(site)) continue;
    const label = cut(squash(link.text) || squash(link.querySelector("img")?.getAttribute("alt") ?? ""), 200);
    const box = link.parentNode;
    if (box && !around.has(box)) around.set(box, squash(box.text));
    const parent = (box && around.get(box)) ?? "";
    const at = label ? parent.indexOf(label) : parent.length;
    const before = at > 0 ? parent.slice(Math.max(0, at - 60), at) : "";
    if (!SIGNED.test(label) && !/\bby:?\s*$/i.test(before)) continue;
    if (!SIGNED.test(label) && !SIGNED.test(before)) continue;
    const words = label.replace(new RegExp(`^.*${SIGNED.source}:?\\s*`, "i"), "").trim();
    const name = words.length >= 2 && words.length <= 60 ? words : site;
    return { site, name, evidence: cut(SIGNED.test(label) ? label : `${before.trim()} ${label}`.trim(), -160) };
  }
  return null;
}

/** Facts on a business's own home page that an agency can fix. Each is something the page shows, never a guess. */
export function signalsOn(html: string, url: string, now: Date): Signal[] {
  const root = dom(html);
  const out: Signal[] = [];
  if (new URL(url).protocol === "http:") out.push({ id: "no_https" });
  // A page with almost no text is drawn by JavaScript, or is a "checking your browser" page: nothing to judge.
  if (pageLines(html).length < MIN_LINES) return out;
  if (!root.querySelector('meta[name="viewport"], meta[name="Viewport"], meta[name="VIEWPORT"]')) out.push({ id: "not_mobile" });
  const years = pageLines(html)
    .filter((line) => /©|\(c\)|copyright/i.test(line))
    .flatMap((line) => [...line.matchAll(/\b(19|20)\d{2}\b/g)].map((m) => Number(m[0])))
    .filter((year) => year <= now.getUTCFullYear());
  const newest = Math.max(...years, 0);
  if (newest && newest <= now.getUTCFullYear() - 2) out.push({ id: "old_footer", year: newest });
  const description = root.querySelector('meta[name="description"], meta[name="Description"]')?.getAttribute("content")?.trim();
  if (!description) out.push({ id: "no_description" });
  return out;
}

/** Fewer lines than this is an empty shell or a "checking your browser" page: it cannot be watched. */
export const MIN_LINES = 5;

const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}(?![A-Za-z])/g;
/** A mailbox anyone can open: its domain says nothing about the business. */
const FREE =
  /@((gmail|googlemail|outlook|hotmail|live|msn|icloud|me|mac|yahoo|ymail|rocketmail|aol|gmx|mail|email|zoho|hey|fastmail|comcast|verizon|att|sbcglobal|bellsouth|cox|charter|earthlink|juno|optonline|frontier|windstream|roadrunner|btinternet|btopenworld|sky|talktalk|virginmedia|ntlworld|blueyonder|tiscali|proton|protonmail|tutanota)\.(com|net|org|me|co\.uk|us|de|ch)|proton\.me|pm\.me|duck\.com)$/i;
/** Mailboxes nobody reads for this, and addresses of a tool (as `site_email.py` in the engine). */
const NOT_FOR_US = /^(abuse|dmca|legal|privacy|security|billing|no-?reply|do-?not-?reply|press|jobs|careers|recruit\w*|postmaster|webmaster|hostmaster|dpo|gdpr|unsubscribe|bounce|mailer|accessibility|you|your|name|user|john|jane|example|test|wordpress|wp)@/i;

/** An address the business prints on its own page: on its own domain, else a free mailbox. A person's before a shared one. */
export function emailOn(html: string, site: string): string | null {
  const root = dom(html);
  const links = root.querySelectorAll('a[href^="mailto:"], a[href^="MAILTO:"]').map((a) => {
    const raw = (a.getAttribute("href") ?? "").slice(7).split("?")[0]!;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  });
  const found = [...links, ...pageLines(html).flatMap((line) => line.match(EMAIL) ?? [])]
    .flatMap((text) => text.match(EMAIL) ?? [])
    .map((e) => e.toLowerCase().replace(/\.$/, ""))
    .filter((e) => e.length <= 254 && !NOT_FOR_US.test(e) && !/\.(png|jpe?g|gif|svg|webp)$/.test(e));
  const own = found.filter((e) => siteDomain(e.split("@")[1]!) === siteDomain(site));
  const shared = /^(info|hello|hi|contact|office|admin|team|sales|enquiries|inquiries|support|mail)@/;
  return own.find((e) => !shared.test(e)) ?? own[0] ?? found.find((e) => FREE.test(e)) ?? null;
}

/** The page that usually holds the address, when the home page has none. */
export function contactPage(html: string, base: string): string | null {
  for (const link of dom(html).querySelectorAll("a[href]")) {
    const url = linkUrl(link.getAttribute("href"), base);
    if (url && url.hostname === new URL(base).hostname && /contact|get-in-touch/i.test(url.pathname) && url.pathname.length < 60) return url.href;
  }
  return null;
}
