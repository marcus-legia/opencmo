import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/site";

/** A rule matches by prefix, so `/app` also closes `/apple-icon.png`. The longer rule wins and opens it again. */
const PUBLIC = ["/", "/apple-icon.png"];
const PRIVATE = ["/app", "/editor", "/api/", "/auth/", "/login"];

/**
 * Open to EVERY bot, AI ones included (GPTBot, ClaudeBot, PerplexityBot, Google-Extended): being cited by an AI
 * assistant brings readers. Only the signed-in pages and the API are closed: there is nothing there to index.
 * No `host`: only Yandex ever read it, and Search Console warns about it.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: PUBLIC, disallow: PRIVATE },
      ...["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "PerplexityBot", "Google-Extended", "Applebot-Extended"].map(
        (userAgent) => ({ userAgent, allow: PUBLIC, disallow: PRIVATE }),
      ),
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
