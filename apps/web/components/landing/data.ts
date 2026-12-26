/**
 * The landing page's words that more than one place reads. No "use client": the server page builds the FAQPage JSON-LD
 * from the same list the page shows, so the two never disagree.
 *
 * The words people search for come from DataForSEO (Google US and UK, 2026-12-26; the list and where each one goes is in
 * the internal note "17 SEO landing page").
 *
 * The page sells one thing, the Email agent, to one customer: small agencies in the US and the UK that sell to local
 * businesses (owner, 2026-12-26). Posts come with it. Every claim here has to be true of the code: it connects
 * Gmail only, and most sources give a business's own address, not a named decision maker's.
 */
import { AUTHORS } from "@/content/blog/authors";
import { CATEGORIES } from "@/content/blog/categories";
import { GUIDE_LIST } from "@/lib/guides";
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

/** What the credits work on, on the landing page's pricing and in llms.txt. */
export const PLAN_LINES = [
  "Local businesses to write to, every day",
  "A first email written for each one",
  "Follow-ups, and answers drafted when they reply",
  "Every address checked before you see it",
  "A social media scheduler, with posts written for LinkedIn, X, Threads, Facebook and Reddit",
];

/** The questions on the page and in its FAQPage JSON-LD (app/page.tsx), from one list. */
export const FAQS: { q: string; a: string }[] = [
  { q: `Does ${BRAND} send emails without me?`, a: "No. Each email waits until you read it and press Send, and it leaves from your own Gmail. Follow-ups wait for you too." },
  { q: "Where do the businesses come from?", a: `From public pages, mostly their own websites. You choose the places, in the US and the UK, and ${BRAND} keeps looking there. It doesn't sell you a list. When a business clearly isn't a fit, it's set aside with the reason.` },
  { q: "Is cold email legal?", a: `In the US you can email a business that hasn't asked, if you follow CAN-SPAM: an honest subject, a postal address and a way to say no. In the UK you can email companies, but sole traders and some partnerships have to agree first. ${BRAND} won't send without your signature and address, and it never writes again to someone who says no. You're responsible for who you email, and this isn't legal advice.` },
  { q: "Will it hurt my domain?", a: "Any cold email carries some risk. You send one at a time to addresses that were checked, and when an address can't be confirmed, the card says so. If your mailbox has never sent cold email, start with a few a day." },
  { q: `Is ${BRAND} an email finder?`, a: `Yes, and it finds the business first. You choose the places, ${BRAND} looks for businesses that could use your work, finds an email address for each one and checks it. Most are the business's own address, like hello@, rather than a named person's.` },
  { q: "How do I get clients for a web design agency?", a: `Most agencies wait for referrals: 85% get clients that way and 33% write to businesses first, in AgencyAnalytics' 2026 survey of 494 agency people. ${BRAND} is for the second way. It looks for businesses whose site has something you could fix, and writes the first email about that.` },
  { q: `Is ${BRAND} a social media scheduler too?`, a: `Yes, on the same credits. Five agents write posts for LinkedIn, X, Threads, Facebook and Reddit. Approve them and the first four go out at your hours, from the accounts you connect. Reddit posts are yours to copy and paste.` },
  { q: "Who is it for?", a: "Agencies of one to five people that sell websites, ads or SEO to local businesses. It's a poor fit if you sell to consumers, or outside the US and the UK." },
  { q: `How much does ${BRAND} cost?`, a: "You add credits when you need them, starting with $10. 1 credit is $1, there is no subscription, and credits don't expire. The calculator on this page shows what a month of emails and posts comes to, and the app shows the price of each piece of work." },
  { q: "What happens when my credits run out?", a: "New work stops until you add more. You keep reading, editing and copying everything you have, and work that fails is given back." },
  { q: "Can I get a refund?", a: "Yes, for the credits you haven't used, within 7 days of adding them." },
  { q: "What does early access mean?", a: "We're setting up the first agencies one by one. Leave your email and website, and Marcus, who builds Ferreto, writes back. You don't need a card to ask." },
];

export type FootLink = { t: string; href: string; social?: SocialKey };

const fl = (t: string, href: string, social?: SocialKey): FootLink => ({ t, href, social });

/**
 * The columns of the footer on the blog, the legal pages and the 404 (the home page has its own short one). Product
 * leads back to the home page's sections; Blog links each category; Founder is the person and the token. Legal (four
 * links Creem requires while logged out) and the support email live outside these columns.
 * Guides are the search pages (`lib/guides.ts`).
 *
 * Only pages that exist. An About, Changelog or Status link to a page we have not built costs trust and crawl budget.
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
  { title: "Guides", links: GUIDE_LIST.map((g) => fl(g.name, g.path)) },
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
