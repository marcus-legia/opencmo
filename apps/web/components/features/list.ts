/**
 * The search pages, one keyword each. Names and addresses only, so the footer, the sitemap and llms.txt can list them
 * without loading their content (`pages.tsx`). A page is here only when the feature it describes is live.
 */
export type FeatureLink = { slug: string; name: string; kind: "feature" | "tool"; summary: string };

export const FEATURE_LINKS = [
  { slug: "social-media-scheduler", name: "Social media scheduler", kind: "feature", summary: "A week of posts for X, Threads, LinkedIn and Facebook, written and scheduled after you approve them." },
  { slug: "linkedin-post-scheduler", name: "LinkedIn post scheduler", kind: "feature", summary: "Writes LinkedIn posts with the point before the fold, and publishes them at your hours." },
  { slug: "threads-scheduler", name: "Threads scheduler", kind: "feature", summary: "Writes Threads posts, and cuts one over 500 characters into a chain." },
  { slug: "reddit-marketing-tool", name: "Reddit marketing tool", kind: "feature", summary: "Reads a community's rules, then writes a post for it that you paste yourself." },
  { slug: "social-media-character-counter", name: "Character counter", kind: "tool", summary: "Counts one post the way X, Threads, LinkedIn, Facebook and Reddit do, and cuts it into a thread. Free, no sign-up." },
  { slug: "cold-email-checker", name: "Cold email checker", kind: "tool", summary: "Checks a cold email for length, links, stock phrases and leftover placeholders. Free, no sign-up." },
] as const satisfies readonly FeatureLink[];

export type FeatureSlug = (typeof FEATURE_LINKS)[number]["slug"];
