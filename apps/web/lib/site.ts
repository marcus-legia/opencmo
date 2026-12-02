/**
 * Địa chỉ gốc của site — một chỗ cho canonical, sitemap, RSS, JSON-LD.
 *
 * Mặc định `https://ferreto.io`: build preview của Vercel không đặt biến này
 * thì canonical vẫn trỏ về domain thật, không để Google index bản preview.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://ferreto.io").replace(/\/$/, "");

export const SITE_NAME = "Ferreto";

/**
 * Where the blog lives: a path of the site, `ferreto.io/blog` (owner, 2026-12-01, back from `blog.ferreto.io`, so the
 * posts build the main domain's ranking instead of a subdomain's). Locally, in e2e and CI it is `<site>/blog`; on a
 * Vercel preview it is plain `/blog`, whose own address is not the site's, so a reviewer clicking through stays on the
 * preview.
 */
export function blogBase(siteUrl: string, vercelEnv?: string): string {
  return vercelEnv === "preview" ? "/blog" : `${siteUrl}/blog`;
}

export const BLOG_URL = blogBase(SITE_URL, process.env.NEXT_PUBLIC_VERCEL_ENV);

/**
 * The blog's own host from 2026-11-20 to 2026-12-01. It stays attached to the project so its addresses keep working:
 * every one 308s to the same page under `/blog` (`next.config.ts` `redirects`).
 */
export const LEGACY_BLOG_HOST = "blog.ferreto.io";

/** An absolute blog address: `blogUrl("/write-x-thread")`, `blogUrl()` for the index. */
export function blogUrl(path = "/"): string {
  return path === "/" ? BLOG_URL : `${BLOG_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

export const SITE_DESCRIPTION =
  "Ferreto is the all-in-one sales and marketing platform for B2B SaaS founders: it finds people describing the problem you solve across social networks and communities, hands you the way in by reply, DM or email, and plans a week of posts for X, LinkedIn and Threads. You approve and send.";

/** Email hỗ trợ — phải TRÙNG email khai với bên thanh toán (Creem đối chiếu khi duyệt). */
export const SUPPORT_EMAIL = "support@ferreto.io";

export function absoluteUrl(path = "/"): string {
  return `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * `openGraph` của một trang THAY HẲN bản của layout (Next không gộp sâu), nên
 * trang nào khai `openGraph` phải trải lại các trường chung này.
 */
export const OG_DEFAULTS = { siteName: SITE_NAME, locale: "en_US" } as const;
