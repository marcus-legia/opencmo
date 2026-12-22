import { FEATURE_LINKS } from "@/components/features/list";
import { PLAN_LINES } from "@/components/landing/data";
import { CATEGORIES } from "@/content/blog/categories";
import { getAllPosts } from "@/lib/blog";
import { plansOnSale } from "@/lib/billing-catalog";
import { absoluteUrl, blogUrl, SITE_DESCRIPTION } from "@/lib/site";

// Prices are read at request time, like the pricing page: a build-time copy would print last month's numbers.
export const dynamic = "force-dynamic";

/**
 * `/llms.txt` (llmstxt.org): bản tóm tắt bằng Markdown cho mô hình ngôn ngữ —
 * What Ferreto is, its prices and the post index. Prices come from the catalogue, so they match the pricing page.
 */
export async function GET() {
  const posts = getAllPosts();
  // Only plans with a catalogue row have a price; none listed when the catalogue cannot be read.
  const paid = (await plansOnSale()).filter((plan) => plan.slug);
  const lines = [
    "# Ferreto",
    "",
    `> ${SITE_DESCRIPTION}`,
    "",
    "Ferreto is an all-in-one sales and marketing platform for B2B SaaS founders: an email finder and a social media scheduler that also write the emails and the posts. You enter your website; Ferreto reads it and writes down what you sell and who buys it. The Email agent looks for companies with a reason to buy, finds who decides, checks their work email, and writes the first email and the follow-ups; when it cannot confirm an address, it says so. You send every email yourself, from your own Gmail or Outlook. Five more agents write posts for X, Threads, LinkedIn, Facebook and Reddit. Posts go out at your hours after you approve them, only to accounts you connect; autopilot is optional, for X, Threads and LinkedIn. Reddit posts are written after reading the community's rules, and you paste them yourself. Ferreto never likes, follows or comments on its own.",
    "",
    "Every plan starts with a 3-day free trial: a card is required, nothing is charged for 3 days, and you can cancel anytime before then.",
    "",
    "## Pricing",
    "",
    ...paid.map((plan) => `- ${plan.name}: $${plan.price}/month${plan.interval === "year" ? ` (billed $${plan.billedPrice} yearly)` : plan.interval === "quarter" ? ` (billed $${plan.billedPrice} every 3 months)` : ""}`),
    ...(paid.length ? [] : [`- See ${absoluteUrl("/#pricing")} for current prices.`]),
    `- Every plan includes: ${PLAN_LINES.join("; ")}.`,
    "- The AI work spends the plan's monthly credits, shown in the app.",
    "",
    "## Links",
    "",
    `- [Home](${absoluteUrl("/")}): product overview and pricing`,
    ...FEATURE_LINKS.map((f) => `- [${f.name}](${absoluteUrl(`/${f.slug}`)}): ${f.summary}`),
    `- [Blog](${blogUrl()}): guides on finding customers, positioning, launching and posting, for founders`,
    "",
    ...CATEGORIES.flatMap((category) => {
      const inCategory = posts.filter((post) => post.category === category.slug);
      if (inCategory.length === 0) return [];
      return [
        `## ${category.name}`,
        "",
        ...inCategory.map((post) => `- [${post.title}](${blogUrl(`/${post.slug}`)}): ${post.description}`),
        "",
      ];
    }),
  ];
  return new Response(lines.join("\n"), { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
