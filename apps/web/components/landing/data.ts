/**
 * The landing page's words that more than one place reads. No "use client": the server page builds the FAQPage JSON-LD
 * from the same list the page shows, so the two never disagree.
 *
 * The words people search for come from DataForSEO (Google US and UK, 2026-12-26; the list and where each one goes is in
 * the internal note "17 SEO landing page").
 *
 * The page sells one thing, the Email agent, to one customer: small agencies in the US and the UK that sell to local
 * businesses (owner, 2026-12-26). Posts come with the plan. Every claim here has to be true of the code: it connects
 * Gmail only, and most sources give a business's own address, not a named decision maker's.
 */
import { AUTHORS } from "@/content/blog/authors";
import { CATEGORIES } from "@/content/blog/categories";
import { blogUrl } from "@/lib/site";

import { LUCIDE, STEP_ICON, type SocialKey } from "./icons";

/**
 * The name the landing page shows. Only the landing page uses it for now: the site-wide `SITE_NAME` (legal pages,
 * emails, the app) changes with the domain move, in one pass.
 */
export const BRAND = "Ferreto";

/** Ferreto's token on Orynth (owner, 2026-12-02). The address was checked against the Orynth project page that day. */
export const TOKEN = {
  symbol: "$FRE",
  ca: "WnHQRhuY1ehzy8n5gZQYio5MoiGKisp1gjdaVTNSory",
  url: "https://www.orynth.dev/projects/ferreto",
} as const;

/** What the plan includes, on the landing page's pricing. The app's own offer card keeps `INCLUDED`. */
export const PLAN_LINES = [
  "Local businesses to write to, up to 30 a day",
  "A first email written for each one",
  "Follow-ups, and answers drafted when they reply",
  "Every address checked before you see it",
  "A social media scheduler, with posts written for LinkedIn, X, Threads, Facebook and Reddit",
  "Full refund within 7 days of your first charge",
];

/**
 * The plan paid for several months at once, which every offer opens on: 3 months from 2026-12-01 (owner: "the best
 * offer"), a year before it. Founders already on the year keep it, so screens about their own plan still name it.
 */
export type PrepaidTerm = "quarter" | "year";

/** The prices on the page, read from the catalogue on the server and passed down (pricing.ts is server-only). `annual` is the prepaid plan's month. */
export type Prices = { monthly: number; annual: number; annualBilled: number; term: PrepaidTerm };

/** "$69", "$57.50": an annual plan's month is 690 / 12, which printed as "$57.5" on the landing page (2026-11-23). */
export function dollars(amount: number): string {
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
}

/** The prepaid plan's name on a toggle: "3 months" or "Annual". */
export function termName(term: PrepaidTerm): string {
  return term === "quarter" ? "3 months" : "Annual";
}

/** "Billed $147 every 3 months", "Billed $690 once a year". */
export function billedLine(term: PrepaidTerm, billed: number): string {
  return term === "quarter" ? `Billed $${dollars(billed)} every 3 months` : `Billed $${dollars(billed)} once a year`;
}

/** What the prepaid plan saves per billing period against paying month to month: 3 × $69 − $147 = $60. */
export function saveDollars(term: PrepaidTerm, monthly: number, billed: number): number {
  return Math.max(0, Math.round((monthly * (term === "quarter" ? 3 : 12) - billed) * 100) / 100);
}

/** What the founder juggles today. Estimates, footnoted under the pricing grid. */
export const USUAL_WAY = [
  { who: "Digging through forums and social networks by hand", cost: "1 to 3 hours a day" },
  { who: "A social listening tool", cost: "free to $150 a month" },
  { who: "An email finder", cost: "$30 to $100 a month" },
  { who: "A social media scheduler", cost: "$6 to $35 a month" },
  { who: "Writing a week of posts", cost: "an afternoon every week" },
];

export const INCLUDED = [
  { icon: STEP_ICON.find, title: "Social listening", body: "People found and scored, with the quote that shows why" },
  { icon: STEP_ICON.reach, title: "Email finder and outreach", body: `Reply ideas, DMs, follow-ups, and emails when ${BRAND} finds the address` },
  { icon: STEP_ICON.post, title: "Social media scheduler", body: "A week of posts for X, LinkedIn and Threads, approved in one go" },
  { icon: LUCIDE.wand, title: "Monthly credits for the AI work", body: "One monthly allowance, shown as a bar in the app, no per-click prices" },
];

/** The questions on the page and in its FAQPage JSON-LD (app/page.tsx), from one list. */
export const FAQS: { q: string; a: string }[] = [
  { q: `Does ${BRAND} send emails without me?`, a: "No. Each email waits until you read it and press Send, and it leaves from your own Gmail. Follow-ups wait for you too." },
  { q: "Where do the businesses come from?", a: `From public pages, mostly their own websites. You choose the places, in the US and the UK, and ${BRAND} keeps looking there. It doesn't sell you a list. When a business clearly isn't a fit, it's set aside with the reason.` },
  { q: "Is cold email legal?", a: `In the US you can email a business that hasn't asked, if you follow CAN-SPAM: an honest subject, a postal address and a way to say no. In the UK you can email companies, but sole traders and some partnerships have to agree first. ${BRAND} won't send without your signature and address, and it never writes again to someone who says no. You're responsible for who you email, and this isn't legal advice.` },
  { q: "Will it hurt my domain?", a: "Any cold email carries some risk. You send one at a time to addresses that were checked, and when an address can't be confirmed, the card says so. If your mailbox has never sent cold email, start with a few a day." },
  { q: `Is ${BRAND} an email finder?`, a: `Yes, and it finds the business first. You choose the places, ${BRAND} looks for businesses that could use your work, finds an email address for each one and checks it. Most are the business's own address, like hello@, rather than a named person's.` },
  { q: "How do I get clients for a web design agency?", a: `Most agencies wait for referrals: 85% get clients that way and 33% write to businesses first, in AgencyAnalytics' 2026 survey of 494 agency people. ${BRAND} is for the second way. It looks for businesses whose site has something you could fix, and writes the first email about that.` },
  { q: `Is ${BRAND} a social media scheduler too?`, a: `Yes, it's in the same plan. Five agents write posts for LinkedIn, X, Threads, Facebook and Reddit. Approve them and the first four go out at your hours, from the accounts you connect. Reddit posts are yours to copy and paste.` },
  { q: "Who is it for?", a: "Agencies of one to five people that sell websites, ads or SEO to local businesses. It's a poor fit if you sell to consumers, or outside the US and the UK." },
  { q: "What does early access mean?", a: "We're setting up the first agencies one by one. Leave your email and website, and Marcus, who builds Ferreto, writes back. You don't need a card to ask." },
];

export type FootLink = { t: string; href: string; social?: SocialKey };

const fl = (t: string, href: string, social?: SocialKey): FootLink => ({ t, href, social });

/**
 * The columns of the footer on the blog, the legal pages and the 404 (the home page has its own short one). Product
 * leads back to the home page's sections; Blog links each category; Founder is the person and the token. Legal (four
 * links Creem requires while logged out) and the support email live outside these columns.
 *
 * Only pages that exist. An About, Changelog or Status link to a page we have not built costs trust and crawl budget.
 * When the keyword pages of research note 13 are built (`/email-finder`, `/social-media-scheduler`), they get a Features
 * column of their own.
 */
export const FOOTER_COLUMNS: { title: string; links: FootLink[] }[] = [
  {
    title: "Product",
    links: [
      fl("How it works", "#how"),
      fl("Pricing", "#pricing"),
      fl("FAQ", "#faq"),
      fl("Log in", "/login"),
    ],
  },
  {
    title: "Blog",
    links: [
      fl("All posts", blogUrl()),
      ...CATEGORIES.map((category) => fl(category.name, blogUrl(`/category/${category.slug}`))),
      fl("RSS", blogUrl("/rss.xml")),
    ],
  },
  {
    title: "Founder",
    links: [
      fl(`${AUTHORS.marcus.name} on X`, AUTHORS.marcus.url, "x"),
      fl(`${TOKEN.symbol} on Orynth`, TOKEN.url),
    ],
  },
];
