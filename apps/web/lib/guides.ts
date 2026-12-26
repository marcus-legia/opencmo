import type { MetadataRoute } from "next";

import { absoluteUrl, OG_DEFAULTS } from "./site";

/**
 * The pages people reach from a search, each a path of the site and each answering one search (DataForSEO, Google US;
 * the numbers and the words left out are in the internal note "17 SEO landing page"). The footer, the sitemap,
 * `llms.txt` and the pages' own metadata all read this list, so a page cannot be built and then never linked.
 *
 * Before adding one, check that no page here, no blog post and not the home page already answers that search: the home
 * page holds "email finder".
 */
export type Guide = {
  path: `/${string}`;
  /** In the footer and under "Read next". */
  name: string;
  /** What the page gives, in one line. */
  line: string;
  title: string;
  description: string;
  /** The day its words last changed. */
  updated: string;
};

export const GUIDES = {
  followUp: {
    path: "/cold-email-follow-up",
    name: "Cold email follow-up",
    line: "When to write again, what to say, and when to stop.",
    title: "Cold Email Follow-Up: When to Send It, With Templates",
    description: "How long to wait before a cold email follow-up, how many to send, and six templates to copy. Pick the day you sent yours and see the dates.",
    updated: "2026-12-26",
  },
  templates: {
    path: "/cold-email-templates",
    name: "Cold email templates",
    line: "Nine emails for agencies that sell websites, ads or SEO.",
    title: "Cold Email Templates for Web, Ads and SEO Agencies",
    description: "Nine cold email templates for agencies that sell websites, ads or SEO to local businesses. Each one comes blank and filled in, ready to copy.",
    updated: "2026-12-26",
  },
  subjects: {
    path: "/cold-email-subject-lines",
    name: "Cold email subject lines",
    line: "24 examples, and a checker for yours.",
    title: "Cold Email Subject Lines: 24 Examples and a Checker",
    description: "24 cold email subject lines for agencies writing to local businesses, a checker for your own, and what three large studies agree and disagree on.",
    updated: "2026-12-26",
  },
  writer: {
    path: "/ai-email-writer",
    name: "AI email writer",
    line: "It reads the business's website before it writes.",
    title: "AI Email Writer That Reads Their Website First",
    description: "An AI email writer for agencies. It reads a local business's website, writes a short cold email about what's on it, and waits for you to press Send.",
    updated: "2026-12-26",
  },
  scheduler: {
    path: "/social-media-scheduler",
    name: "Social media scheduler",
    line: "The posts come written. You approve them.",
    title: "Social Media Scheduler That Writes the Posts Too",
    description: "A social media scheduler for small agencies. It writes your posts for LinkedIn, X, Threads, Facebook and Reddit, and you approve each one.",
    updated: "2026-12-26",
  },
} satisfies Record<string, Guide>;

export const GUIDE_LIST: Guide[] = Object.values(GUIDES);

/** A guide's `metadata`: its own title, not the site's "%s · Ferreto", which would push it past what Google shows. */
export function guideMetadata({ title, description, path }: Guide) {
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: path },
    openGraph: { ...OG_DEFAULTS, type: "website" as const, title, description, url: path },
  };
}

export const guideSitemap = (): MetadataRoute.Sitemap =>
  GUIDE_LIST.map((g) => ({ url: absoluteUrl(g.path), lastModified: g.updated, changeFrequency: "monthly" as const, priority: 0.8 }));
