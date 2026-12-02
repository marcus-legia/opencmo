import { dollars } from "@/components/landing/data";
import { offerPrices } from "@/lib/billing-catalog";
import { absoluteUrl } from "@/lib/site";

/**
 * Calls to action in a post. Same promise and form as the landing hero: the website goes through sign-in to
 * onboarding, which reads it. The sign-in address is absolute: on the blog's own host `/login` is a blog address.
 *
 * `inline` sits mid-post, after the reader has learned something; `end` closes the post.
 */
export async function BlogCta({ variant = "end" }: { variant?: "inline" | "end" }) {
  const prices = await offerPrices();
  const id = `blog-cta-${variant}`;
  if (variant === "inline") {
    return (
      // An editorial aside between two rules, not a boxed ad: it should read like a note in the margin.
      <aside className="blog-cta-inline" aria-labelledby={`${id}-title`}>
        <p className="blog-cta-inline-kicker">From Ferreto</p>
        <div>
          <p id={`${id}-title`} className="blog-cta-inline-title">Want sales and marketing to run without you?</p>
          <p>Ferreto reads your website, finds people describing the problem you solve across social networks and communities, hands you the way in by reply, DM or email, and plans your week of posts. You approve and send.</p>
          <a href={absoluteUrl("/login")} className="blog-cta-inline-link">Start with your website <span aria-hidden="true">→</span></a>
        </div>
      </aside>
    );
  }
  return (
    <aside className="blog-cta" aria-labelledby={`${id}-title`}>
      <p className="blog-cta-kicker">Ferreto · for B2B SaaS founders</p>
      <h2 id={`${id}-title`}>Automate half of your sales and marketing.</h2>
      <p>Ferreto finds the people with the problem you solve, hands you the way in, and plans your week of posts. Each one comes with the words they wrote, and you send it from your own account. Try it free for 3 days.</p>
      <form action={absoluteUrl("/login")} className="blog-cta-form">
        <label htmlFor={`${id}-site`} className="sr-only">Your website</label>
        <input id={`${id}-site`} name="site" type="text" inputMode="url" autoComplete="url" required placeholder="yourcompany.com" />
        <button type="submit">Start with your website</button>
      </form>
      {prices ? (
        <p className="blog-cta-fine">
          ${dollars(prices.annual)} a month, billed {prices.term === "quarter" ? "every 3 months" : "annually"} · cancel anytime
        </p>
      ) : null}
    </aside>
  );
}
