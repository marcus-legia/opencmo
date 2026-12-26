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
    "Ferreto is software for small agencies that sell websites, ads or SEO to local businesses in the US and the UK. You enter your agency's website; Ferreto reads it and writes down what you sell and who buys it. The Email agent then looks for businesses that fit, says what each one does and why it is worth writing to, checks the email address, and writes the first email and two follow-ups. You read each email and send it yourself, from your own Gmail. When a business answers, you get an email and a draft reply; one that says \"not now\" comes back on the day you choose. Nothing is sent without you.",
    "",
    "Ferreto also writes posts for X, Threads, LinkedIn, Facebook and Reddit, which you approve before they go out. It never likes, follows or comments on its own.",
    "",
    `The Email agent is in early access: ask for it at ${absoluteUrl("/#early-access")}.`,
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
    `- [Blog](${blogUrl()}): guides on finding customers, positioning, and writing to them`,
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
