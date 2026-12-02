/**
 * Nội dung landing. Không có "use client": trang server đọc cùng mảng này để dựng
 * JSON-LD FAQPage, nên chữ trong schema và chữ trên trang không bao giờ lệch nhau.
 *
 * Copy follows the 2026-12-02 positioning (owner, research note 13): an all-in-one sales and marketing platform for
 * B2B SaaS founders. Sales, Post and Video are one workflow and are named as equals; Reddit is one source among
 * several and never leads a list. Every claim about today's product must be true (CLAUDE.md "Don't ship coming soon");
 * Sales reads exactly the platforms in `lib/cmo/social/conversations.ts` SALES_PLATFORMS. The video editor is off in
 * production, so it lives in its own "Coming soon" section and stays off Pricing.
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

/**
 * Where Sales searches: the four platforms of `SALES_PLATFORMS`, as landing logos (Hacker News is `ycombinator`).
 * Reddit comes last on purpose (owner, 2026-12-02): every tool sells "Reddit leads", and the page is not about Reddit.
 */
export const SALES_SOURCES: SocialKey[] = ["ycombinator", "threads", "facebook", "reddit"];
/** Where Post publishes the weekly plan. */
export const POST_CHANNELS: SocialKey[] = ["x", "linkedin", "threads"];

export type Beat = { num: string; title: string; body: string; logos?: SocialKey[] };

/** The story I–IV under the hero, as four numbered frames (`StoryFrames`). `*…*` marks a beat's keyword, drawn in blue. */
export const BEATS: Beat[] = [
  {
    num: "I.",
    title: "I know you built something cool and kept it quiet. Now it's *time to sell it and promote it.*",
    body: "Selling means finding buyers, writing to them, following up and posting every day. Each one is a job, and Ferreto handles half of it.",
  },
  {
    num: "II.",
    title: "Real talk: *the usual playbook is crowded.*",
    body: "Every founder drops the same launch post in the same subreddits, and buyers scroll right past. The people who'd actually pay are hanging out somewhere else, talking about their problem, not your product.",
  },
  {
    num: "III.",
    title: `${BRAND} finds them, then *finds a way in.*`,
    body: "Give it your website. It figures out what you sell, then listens across social networks and communities for people with that exact problem. For each one you get the quote that proves it, plus the best way in: a reply, a DM, or their email.",
    logos: SALES_SOURCES,
  },
  {
    num: "IV.",
    title: "Marketing runs on *the same week.*",
    body: `While you talk to buyers, ${BRAND} plans your posts for X, LinkedIn and Threads. You check it and approve it.`,
    logos: POST_CHANNELS,
  },
];

/** "Let me guesssss": the four strongest pains, in the owner's own words (note 13 §3). */
export const PAINS = [
  "You know who your buyers are (or maybe you don't), but not where they're talking right now.",
  "You found a good lead and could not find their email.",
  "Your posts get views (or no views) and no signups.",
  "Sales and marketing eat the hours you meant for the product.",
];

export const FIT = {
  good: "founders who sell software to businesses: developers, marketers, agencies, freelancers and online stores.",
  poor: "you sell a consumer app, or your buyers never connect to the internet.",
};

/**
 * The workflow, step by step. Each one is a job the product runs today, except Video, which is off in production and
 * shown only in `EditorSection` under a "Coming soon" label. The names carry the keywords people search for
 * (DataForSEO, 2026-12-02): social listening, email finder, social media scheduler, AI video editor.
 */
export const STEPS = [
  { icon: STEP_ICON.find, title: "Find (social listening)", body: `${BRAND} listens where your buyers hang out and catches the people describing the problem you solve.` },
  { icon: STEP_ICON.score, title: "Score", body: "Every person gets a score out of 100, with the quote that earned it: how bad the pain is, how well it fits what you sell, how fresh it is. No guessing." },
  { icon: STEP_ICON.reach, title: "Reach (email finder)", body: "It picks the best way in. A reply when helping fits, a DM when they asked for one, their email when it can find it. You get the idea or the draft. You hit send." },
  { icon: STEP_ICON.followUp, title: "Follow up", body: "It checks back on every conversation and drafts the follow-up when someone goes quiet. Nobody falls through the cracks." },
  { icon: STEP_ICON.post, title: "Post (social media scheduler)", body: "A week of posts for X, LinkedIn and Threads, planned from your product and your week. Check it once, approve it like a boss, done." },
  { icon: STEP_ICON.video, title: "Video (AI video editor)", body: "Coming soon. An editor for the videos you shoot yourself." },
];

/**
 * "You're the boss": what the founder gets back, as bento frames (`BossBento`). The hours are an example of a
 * founder's week, not a measured average — the page says so under the cards, and the number stays matched to the
 * hours drawn in the pains ("Let me guesssss") above it.
 */
export const BOSS = [
  {
    chip: "Every day",
    title: "Four hours of grunt work, done before you open the laptop",
    body: `Reading threads, scoring people, hunting an email, drafting the replies and the week of posts. That is the part that eats your day, and ${BRAND} has it finished by the time you sit down. What is left is the part only you can do: pick who is worth it, say it in your words, hit send.`,
  },
  {
    chip: "Your call",
    title: "Nothing leaves without your yes",
    body: "Every reply, DM, email and post waits in one queue with your name on it. Approve it, change it, or throw it out.",
  },
  {
    chip: "The week, at a glance",
    title: "You see the whole thing and decide what moves",
    body: "Who was found, who answered, who signed up, and what is sitting there waiting on you. One list, no digging through tabs to remember where a conversation stopped.",
  },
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

export function faqs(p: Prices | null): { q: string; a: string }[] {
  const price = p ? ` $${dollars(p.annual)} a month billed ${p.term === "quarter" ? "every 3 months" : "annually"}, or $${dollars(p.monthly)} month to month.` : "";
  return [
    { q: `What is ${BRAND}?`, a: "An all-in-one sales and marketing platform for B2B SaaS founders. It does the boring half: finds people with the problem you solve, shows how to reach each one by reply, DM or email, and plans a week of posts for X, LinkedIn and Threads. You approve and send, like a boss." },
    { q: "Is it a social listening tool?", a: "That's one part of it. It listens on Hacker News, Threads, Facebook groups and Reddit today, with more networks coming. The difference: it doesn't stop at a list of mentions, it shows you how to reach each person." },
    { q: "Is it an email finder?", a: "It finds an email when the person shared one: in their post, or on the site they linked. It never sends the email for you. You get the address and a draft." },
    { q: `What does "automate 50%" mean?`, a: "The searching, reading, scoring, drafting and scheduling. The other half is yours: picking who to talk to, writing in your own words and hitting send." },
    { q: `Does ${BRAND} post anything without me?`, a: "Not unless you ask it to. Every reply and post waits for you to approve, edit or skip it. If you turn on autopilot for X, Threads or LinkedIn, a single post you leave untouched goes out at the time its card shows. Replies always wait for you." },
    { q: "Is there a free trial?", a: `Yes, 3 days. Give it your website and it shows you the first people asking for what you built, each with the words they wrote, and drafts your first posts. To open all of it, start the trial: you add a card, pay $0 today, and are charged when the 3 days end unless you cancel first. We email you a day before. You send each reply yourself; nothing is posted for you.${price}` },
    { q: "Can I cancel?", a: "Yes, anytime, from Settings in the app. If it was not right for you, ask for a full refund within 7 days of your first charge." },
  ];
}

export type MenuItem = { title: string; sub: string; href: string; social?: SocialKey; icon?: string };
export type Menu = { id: string; label: string; width: number; cols: 1 | 2; items?: MenuItem[]; href?: string };

export const MENUS: Menu[] = [
  { id: "how", label: "How it works", width: 0, cols: 1, href: "#departments" },
  { id: "pricing", label: "Pricing", width: 0, cols: 1, href: "#pricing" },
  { id: "faq", label: "FAQ", width: 0, cols: 1, href: "#faq" },
  { id: "blog", label: "Blog", width: 0, cols: 1, href: blogUrl() },
];

export type FootLink = { t: string; href: string; social?: SocialKey };

const fl = (t: string, href: string, social?: SocialKey): FootLink => ({ t, href, social });

/**
 * The footer's columns. Product repeats the page for someone who read to the bottom; Blog is the only site-wide link
 * to each category, so every category page is one hop from the home page for a crawler; Founder is the person and the
 * token. Legal (four links Creem requires while logged out) and the support email live outside these columns.
 *
 * Only pages that exist. An About, Changelog or Status link to a page we have not built costs trust and crawl budget.
 * When the keyword pages of research note 13 are built (`/email-finder`, `/social-listening`), they get a Features
 * column of their own.
 */
export const FOOTER_COLUMNS: { title: string; links: FootLink[] }[] = [
  {
    title: "Product",
    links: [
      fl("How it works", "#departments"),
      fl("AI video editor", "#editor"),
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
