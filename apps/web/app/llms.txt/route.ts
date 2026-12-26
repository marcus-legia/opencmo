import { PLAN_LINES } from "@/components/landing/data";
import { CATEGORIES } from "@/content/blog/categories";
import { getAllPosts } from "@/lib/blog";
import { priceText } from "@/lib/billing/credits";
import { priceList, topUpsOnSale } from "@/lib/billing-catalog";
import { GUIDE_LIST } from "@/lib/guides";
import { absoluteUrl, blogUrl, SITE_DESCRIPTION } from "@/lib/site";

// Prices are read at request time, like the pricing page: a build-time copy would print last month's numbers.
export const dynamic = "force-dynamic";

/**
 * `/llms.txt` (llmstxt.org): bản tóm tắt bằng Markdown cho mô hình ngôn ngữ —
 * What Ferreto is, its prices and the post index. Prices come from the catalogue, so they match the pricing page.
 */
export async function GET() {
  const posts = getAllPosts();
  // Nothing is listed when the catalogue cannot be read.
  const [topUps, prices] = await Promise.all([topUpsOnSale(), priceList()]);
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
    ...(topUps[0]
      ? [`- Just $${topUps[0].dollars} to start, no subscription. You add credits in one payment (${topUps.map((t) => `$${t.dollars}`).join(", ")}); 1 credit is $1 and credits do not expire.`]
      : [`- See ${absoluteUrl("/#pricing")} for current prices.`]),
    ...prices.map((p) => `- ${p.label}: ${priceText(p.price)} credits a ${p.unit}`),
    `- What the credits pay for: ${PLAN_LINES.join("; ")}.`,
    "- Unused credits are refunded within 7 days of adding them. Work that fails is given back.",
    "",
    "## Links",
    "",
    `- [Home](${absoluteUrl("/")}): product overview and pricing`,
    ...GUIDE_LIST.map((g) => `- [${g.name}](${absoluteUrl(g.path)}): ${g.line}`),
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
