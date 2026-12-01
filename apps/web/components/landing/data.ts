/**
 * Nội dung landing. Không có "use client": trang server đọc cùng mảng này để dựng
 * JSON-LD FAQPage, nên chữ trong schema và chữ trên trang không bao giờ lệch nhau.
 *
 * Copy follows the 2026-11-17 positioning (owner): one audience (founders selling software to businesses), Sales
 * leads, Post comes with it; the video editor is off in production for now and not on the page. Every claim here must be true of the product today (CLAUDE.md
 * "Don't ship coming soon"); Sales reads exactly the platforms in `lib/cmo/social/conversations.ts` SALES_PLATFORMS.
 */
import { blogUrl } from "@/lib/site";

import { LUCIDE, STEP_ICON, type SocialKey } from "./icons";

/**
 * The name the landing page shows. Only the landing page uses it for now: the site-wide `SITE_NAME` (legal pages,
 * emails, the app) changes with the domain move, in one pass.
 */
export const BRAND = "Ferreto";

/** Where Sales searches: the four platforms of `SALES_PLATFORMS`, as landing logos (Hacker News is `ycombinator`). */
export const SALES_SOURCES: SocialKey[] = ["reddit", "ycombinator", "threads", "facebook"];
/** Where Post publishes the weekly plan. */
export const POST_CHANNELS: SocialKey[] = ["x", "linkedin", "threads"];

export type Beat = { num: string; title: string; body: string; logos?: SocialKey[] };

/** The story I–IV under the hero, darkened word by word as the reader scrolls (ScrollEssay). `*…*` marks a beat's keyword, drawn in blue. */
export const BEATS: Beat[] = [
  { num: "I.", title: "You built it, then *waited a hundred years.*", body: "You posted on X every day for a month and got views but no signups." },
  { num: "II.", title: "Someone is *asking for it today.*", body: "A founder on Reddit wants a tool like yours. Someone on Hacker News is comparing alternatives. By the time you find the thread by hand, it is two days old." },
  {
    num: "III.",
    title: `${BRAND} *finds them first.*`,
    body: "It reads your website, learns what you sell and who buys it, and checks Reddit, Hacker News, Threads and Facebook groups through the week. Each person comes with the quote that shows they need it.",
    logos: SALES_SOURCES,
  },
  {
    num: "IV.",
    title: "You reach out *as yourself.*",
    body: "It suggests what to say in a reply that helps first, checked against the community's rules, and drafts a DM or an email when someone is ready for one. You write the reply in your own words and send everything from your account. Then it plans your posts for the week on X, LinkedIn and Threads.",
    logos: POST_CHANNELS,
  },
];

/** "If this sounds like your week": the four strongest pains from the 2026-11 founder research. */
export const PAINS = [
  "You scroll Reddit for an hour looking for someone who needs your product.",
  "Your posts get views and no signups.",
  "You'd rather ship a feature than write a LinkedIn post.",
  "A subreddit removed your post for mentioning your own product.",
];

export const FIT = {
  good: "founders who sell to developers, marketers, agencies, freelancers and online stores.",
  poor: "you sell a consumer app, or your customers never write about their problems online.",
};

/** From a thread to a conversation. Each step is a job the product runs today. */
export const STEPS = [
  { icon: STEP_ICON.find, title: "Find", body: "Through the week, or whenever you ask, it searches Reddit, Hacker News, Threads and Facebook groups for people describing the problem you solve." },
  { icon: STEP_ICON.score, title: "Score", body: "Each thread gets a score out of 100, with the quote that earned it: the pain, the fit with what you sell, how fresh it is." },
  { icon: STEP_ICON.reach, title: "Reach", body: "It gives you the idea for a reply that helps first, using what it knows about your product, and tells you when a community allows no self-promotion. You write it in your own words and send it yourself. When someone is ready, it drafts a DM or an email." },
  { icon: STEP_ICON.followUp, title: "Follow up", body: "Once you reply, it rereads the thread to see if they answered, and you mark who signed up or became a customer. If they go quiet for four days, it drafts one short follow-up." },
  { icon: STEP_ICON.post, title: "Post", body: "It plans a week of posts for X, LinkedIn and Threads. You approve the week once." },
];

/** The scroll-darkened walkthrough that replaced the demo videos: Sales, then Post. The editor is off for now (`lib/editor-flag.ts`). */
export const SHOWCASE: Beat[] = [
  { num: "Sales", title: "The people who *need what you built.*", body: "Sales searches Reddit, Hacker News, Threads and Facebook groups and brings back the people who need what you built, with the quote and an idea for your reply.", logos: SALES_SOURCES },
  { num: "Post", title: "Posts about *what people asked.*", body: "The questions Sales found become the week's posts for X, LinkedIn and Threads, each citing the conversations behind it. You approve the week once.", logos: POST_CHANNELS },
];

/** What the product never does: assist, never act (CLAUDE.md "Product rules"). */
export const PROMISES = [
  `${BRAND} suggests replies and drafts posts. You write, edit and post from your own accounts.`,
  "It never likes, follows, comments or replies on its own, and never uses extra accounts.",
  "It tells you when a subreddit bans self-promotion, so you help instead of pitch.",
  "We don't promise a number of customers. You see every conversation it found and what came of it.",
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

/** The usual way, by hand. Estimates, footnoted under the pricing grid. */
export const USUAL_WAY = [
  { who: "Scrolling Reddit and Hacker News by hand", cost: "1 to 3 hours a day" },
  { who: "A keyword alert or social listening tool", cost: "free to $150 a month" },
  { who: "A scheduler for X, LinkedIn and Threads", cost: "$6 to $35 a month" },
  { who: "Writing a week of posts", cost: "an afternoon every week" },
];

export const INCLUDED = [
  { icon: STEP_ICON.find, title: "Searches on four platforms", body: "Reddit, Hacker News, Threads and Facebook groups" },
  { icon: STEP_ICON.score, title: "Scored threads", body: "Each with the quote that shows why" },
  { icon: STEP_ICON.reach, title: "Reply ideas, DMs and emails", body: "An idea for each reply you write yourself, and drafted DMs and emails, from your business plan and each community's rules" },
  { icon: STEP_ICON.post, title: "A week of posts", body: "For X, LinkedIn and Threads, approved in one go" },
  { icon: LUCIDE.wand, title: "A fair-use allowance", body: "One monthly allowance, shown as a bar in the app, no per-click prices" },
];

export function faqs(p: Prices | null): { q: string; a: string }[] {
  const price = p ? ` $${dollars(p.annual)} a month billed ${p.term === "quarter" ? "every 3 months" : "annually"}, or $${dollars(p.monthly)} month to month.` : "";
  return [
    { q: `What does ${BRAND} do?`, a: `${BRAND} reads your website, then searches Reddit, Hacker News, Threads and Facebook groups for people describing the problem you solve. Each one comes with the quote that shows why, and an idea for your reply based on your business plan, which you write in your own words; when someone is ready for more, a drafted DM or email too. You send it from your own account. It also plans a week of posts for X, LinkedIn and Threads from what those people asked.` },
    { q: `Does ${BRAND} post anything without me?`, a: "Not unless you ask it to. Every reply and post waits for you to approve, edit or skip it. If you turn on autopilot for X, Threads or LinkedIn, a single post you leave untouched goes out at the time its card shows. Replies always wait for you." },
    { q: "Which platforms does Sales search?", a: "Reddit, Hacker News, Threads and Facebook groups. It suggests what to say; you write the reply and post it yourself." },
    { q: "Will it like, follow or DM people for me?", a: `No. There are no automated likes, follows, DMs or replies. ${BRAND} suggests what to say in a reply, and drafts a DM or an email when someone is ready for one; you write it, and you decide what to send and where.` },
    { q: "Is there a free trial?", a: `Yes, 3 days. Give it your website and it shows you the first people asking for what you built, each with the words they wrote, and drafts your first posts. To open all of it, start the trial: you add a card, pay $0 today, and are charged when the 3 days end unless you cancel first. We email you a day before. You post each reply yourself; nothing is posted for you.${price}` },
    { q: "What does the plan include?", a: `The searches, the reply ideas and the weekly posts, under a fair-use allowance. A bar in the app shows how much of this month's allowance you used. If it runs out, new searches pause until it resets; your drafts and posts keep working.${price}` },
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

export const FOOTER_COLUMNS: { title: string; links: FootLink[] }[] = [
  { title: "Product", links: [fl("How it works", "#departments"), fl("Pricing", "#pricing"), fl("FAQ", "#faq")] },
  { title: "Resources", links: [fl("Blog", blogUrl())] },
];
