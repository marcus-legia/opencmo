import { FooterLinks } from "./FooterLinks";

/**
 * Footer: the link grid, legal row and wordmark (`FooterLinks`, shared with the blog and the legal pages).
 *
 * No closing call to action (owner, 2026-12-02): the page asks for the website in the hero and again in the offer
 * card, and the founder's "Hello world" closes the argument above Pricing. Nothing here animates on scroll.
 */
export function LandingFooter() {
  return (
    <footer className="lv-footer">
      <FooterLinks onLanding />
    </footer>
  );
}
