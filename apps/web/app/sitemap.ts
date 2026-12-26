import type { MetadataRoute } from "next";

import { blogSitemap } from "@/lib/blog-sitemap";
import { guideSitemap } from "@/lib/guides";
import { absoluteUrl } from "@/lib/site";

/** Public pages with content only, the blog's included (it is a path of the site, `lib/site.ts` `blogBase`). */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: absoluteUrl("/"), changeFrequency: "weekly", priority: 1 },
    ...guideSitemap(),
    ...["/terms", "/privacy", "/acceptable-use", "/refund"].map((path) => ({ url: absoluteUrl(path), changeFrequency: "yearly" as const, priority: 0.2 })),
    ...blogSitemap(),
  ];
}
