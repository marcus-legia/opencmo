"use client";

import { useState } from "react";

import { absoluteUrl, SUPPORT_EMAIL } from "@/lib/site";

import { BRAND, FOOTER_COLUMNS, TOKEN } from "./data";
import { LogoMark, SocialTile } from "./Glyphs";

/**
 * The footer's link grid, legal row and wordmark on the blog, the legal pages and the 404 (`.site`). The home page has
 * its own short footer (`LandingSections`). Every site link is absolute, in-page anchors included.
 *
 * The four legal links + support email are a Creem review requirement (rule 6): always visible while logged out.
 */
export function FooterLinks() {
  return (
    <>
      <div className="lv-glass">
        <div className="lv-glass-inner">
          <div className="lv-foot-top">
            <div className="lv-foot-brand">
              <span><LogoMark size={30} /><span>{BRAND}</span></span>
              <p>Automates half of your sales and marketing. You approve everything and send it as a boss.</p>
              <TokenAddress />
            </div>
            <p className="lv-foot-support">
              <span className="lv-mono-eyebrow">Questions or billing</span>
              <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
            </p>
          </div>
          <nav aria-label="Footer" className="lv-foot-cols">
            {FOOTER_COLUMNS.map((col) => (
              <div key={col.title}>
                <h3>{col.title}</h3>
                <ul>
                  {col.links.map((l) => (
                    <li key={l.t}>
                      <a href={/^[#/]/.test(l.href) ? absoluteUrl(l.href) : l.href}>
                        {l.social && <SocialTile k={l.social} size={20} radius={6} title={false} />}
                        {l.t}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <div className="lv-foot-bottom">
            <p>{BRAND} is independent software and is not affiliated with or endorsed by any social network it works with.</p>
            <div className="lv-foot-legal">
              <a href={absoluteUrl("/privacy")}>Privacy</a>
              <a href={absoluteUrl("/terms")}>Terms</a>
              <a href={absoluteUrl("/acceptable-use")}>Acceptable Use</a>
              <a href={absoluteUrl("/refund")}>Refunds</a>
              <a href={absoluteUrl("/llms.txt")}>llms.txt</a>
            </div>
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="lv-wordmark">{BRAND}</div>
    </>
  );
}

/** The token's contract address with a copy button. The named link to Orynth is in the Founder column. */
function TokenAddress() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(TOKEN.ca);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard can be blocked (insecure origin, permissions); the address stays selectable.
    }
  };
  return (
    <p className="lv-foot-token">
      <span className="lv-foot-token-ca">
        <span className="lv-mono-eyebrow">{TOKEN.symbol} CA</span>
        <code>{TOKEN.ca}</code>
        <button type="button" onClick={copy} aria-label="Copy contract address">{copied ? "Copied" : "Copy"}</button>
      </span>
    </p>
  );
}
