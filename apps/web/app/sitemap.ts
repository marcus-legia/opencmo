import type { MetadataRoute } from "next";

import { FEATURE_LINKS } from "@/components/features/list";
import { blogSitemap } from "@/lib/blog-sitemap";
import { absoluteUrl } from "@/lib/site";

/** Public pages with content only, the blog's included (it is a path of the site, `lib/site.ts` `blogBase`). */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: absoluteUrl("/"), changeFrequency: "weekly", priority: 1 },
    ...FEATURE_LINKS.map((f) => ({ url: absoluteUrl(`/${f.slug}`), changeFrequency: "monthly" as const, priority: 0.8 })),
    ...["/terms", "/privacy", "/acceptable-use", "/refund"].map((path) => ({ url: absoluteUrl(path), changeFrequency: "yearly" as const, priority: 0.2 })),
    ...blogSitemap(),
  ];
}
