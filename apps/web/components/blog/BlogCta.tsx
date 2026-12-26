import { absoluteUrl } from "@/lib/site";

/**
 * Calls to action in a post. Same promise as the landing hero, and both lead to its early-access form. The address is
 * absolute: on the blog's own host `/` is a blog address.
 *
 * `inline` sits mid-post, after the reader has learned something; `end` closes the post.
 */
export function BlogCta({ variant = "end" }: { variant?: "inline" | "end" }) {
  const id = `blog-cta-${variant}`;
  const href = absoluteUrl("/#early-access");
  if (variant === "inline") {
    return (
      // An editorial aside between two rules, not a boxed ad: it should read like a note in the margin.
      <aside className="blog-cta-inline" aria-labelledby={`${id}-title`}>
        <p className="blog-cta-inline-kicker">From Ferreto</p>
        <div>
          <p id={`${id}-title`} className="blog-cta-inline-title">Run a small agency?</p>
          <p>Ferreto finds local businesses that could use your work and writes each one a first email about something on their own site. You read it and press Send.</p>
          <a href={href} className="blog-cta-inline-link">Get early access <span aria-hidden="true">→</span></a>
        </div>
      </aside>
    );
  }
  return (
    <aside className="blog-cta" aria-labelledby={`${id}-title`}>
      <p className="blog-cta-kicker">Ferreto · for small agencies</p>
      <h2 id={`${id}-title`}>The email finder for agencies that writes the email too.</h2>
      <p>Ferreto reads your website, finds local businesses that could use your work, and writes the first email to each one. You read it and send it from your own Gmail.</p>
      <a href={href} className="blog-cta-link">Get early access</a>
    </aside>
  );
}
