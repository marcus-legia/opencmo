/**
 * The landing page's words that more than one place reads. No "use client": the server page builds the FAQPage JSON-LD
 * from the same list the page shows, so the two never disagree.
 *
 * The page is short on purpose (owner, 2026-12-22): six agents, cold email, posts, one price, six questions. The
 * keywords it carries: all-in-one sales and marketing platform, email finder, social media scheduler. The video editor
 * is off in production, so it is not on the page.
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

/** The six agents under the hero scene, in the order their desks stand, each with how its example night ends. */
export const AGENTS: { k: SocialKey | "email"; name: string; night: string }[] = [
  { k: "email", name: "Email", night: "Sent to Dana" },
  { k: "linkedin", name: "LinkedIn", night: "Posted 07:40" },
  { k: "x", name: "X", night: "Posted 08:15" },
  { k: "threads", name: "Threads", night: "Posted 08:15" },
  { k: "facebook", name: "Facebook", night: "Goes out 12:00" },
  { k: "reddit", name: "Reddit", night: "Ready to paste" },
];

/** The buttons under the post carousel, in the order of `POSTS` in `scenes/posts.ts`. */
export const POST_PICKS: { k: SocialKey; name: string; when: string }[] = [
  { k: "x", name: "X", when: "08:15" },
  { k: "linkedin", name: "LinkedIn", when: "07:40" },
  { k: "threads", name: "Threads", when: "08:15" },
  { k: "facebook", name: "Facebook", when: "12:00" },
  { k: "reddit", name: "Reddit", when: "You paste it" },
];

/** What the plan includes, on the landing page's pricing. The app's own offer card keeps `INCLUDED`. */
export const PLAN_LINES = [
  "AI sales agent and email finder",
  "Cold emails with follow-ups",
  "Posts for X, Threads, LinkedIn, Facebook and Reddit",
  "Social media scheduler",
  "Monthly credits for the AI work",
  "Full refund within 7 days of your first charge",
];

/** The closing band's example night. */
export const HOURS = [
  { at: "23:02", what: "You close the laptop" },
  { at: "06:58", what: "Cold emails are ready for you to send" },
  { at: "07:40", what: "Your LinkedIn post goes up" },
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
  { q: `What is ${BRAND}?`, a: "An all-in-one sales and marketing platform for B2B SaaS founders. An AI sales agent finds buyers and writes cold emails. Five AI marketing agents write your posts for X, Threads, LinkedIn, Facebook and Reddit." },
  { q: `Does ${BRAND} send or post without me?`, a: "Emails, never: you press send on each one. Posts go out after you approve them. You can turn on autopilot for X, Threads or LinkedIn if you want it." },
  { q: "Who is it for?", a: "Founders and tiny teams who sell software to other businesses. It's a poor fit for consumer apps." },
  { q: `Is ${BRAND} an email finder?`, a: `Yes, and it writes the email too. ${BRAND} starts with the company, finds who owns the budget, then finds their work email and checks it. If it can't confirm one, it says so.` },
  { q: "Can it help with Reddit marketing without getting me banned?", a: `It lowers the risk, but no tool can promise you won't be banned. ${BRAND} reads each community's rules before it writes, and you decide what to post.` },
  { q: "Can I cancel?", a: "Anytime, from Settings. We email you the day before your trial ends." },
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
      fl("Cold email", "#email"),
      fl("Posts", "#posts"),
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
