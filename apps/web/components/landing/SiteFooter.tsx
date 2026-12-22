import { FEATURE_LINKS } from "@/components/features/list";
import { AUTHORS } from "@/content/blog/authors";
import { CATEGORIES } from "@/content/blog/categories";
import { absoluteUrl, blogUrl, SUPPORT_EMAIL } from "@/lib/site";
import "@/styles/site-footer.css";

import { CopyAddress } from "./CopyAddress";
import { AGENTS, BRAND, TOKEN } from "./data";
import { LogoMark } from "./Glyphs";

type FootLink = { t: string; href: string };

const pages = (kind: "feature" | "tool"): FootLink[] => FEATURE_LINKS.filter((p) => p.kind === kind).map((p) => ({ t: p.name, href: absoluteUrl(`/${p.slug}`) }));

/** Only pages that exist: a link to a page we have not built costs trust and crawl budget. */
const COLUMNS: { title: string; links: FootLink[] }[] = [
  { title: "Features", links: [{ t: "Cold email", href: absoluteUrl("/#email") }, ...pages("feature")] },
  { title: "Free tools", links: pages("tool") },
  { title: "Blog", links: [{ t: "All posts", href: blogUrl() }, ...CATEGORIES.map((c) => ({ t: c.name, href: blogUrl(`/category/${c.slug}`) }))] },
  {
    title: BRAND,
    links: [
      { t: "Pricing", href: absoluteUrl("/#pricing") },
      { t: "FAQ", href: absoluteUrl("/#faq") },
      { t: "Log in", href: absoluteUrl("/login") },
      { t: `${AUTHORS.marcus.name} on X`, href: AUTHORS.marcus.url },
      { t: `${TOKEN.symbol} on Orynth`, href: TOKEN.url },
    ],
  },
];

const LEGAL: FootLink[] = [
  { t: "Terms", href: absoluteUrl("/terms") },
  { t: "Privacy", href: absoluteUrl("/privacy") },
  { t: "Refunds", href: absoluteUrl("/refund") },
  { t: "Acceptable Use", href: absoluteUrl("/acceptable-use") },
];

/** One of the six night-shift robots, seen from the chest up behind the horizon. */
function Robot() {
  return (
    <svg viewBox="0 0 100 104">
      <path d="M26 104V88q0-12 12-12h24q12 0 12 12v16z" fill="#d9cdbb" />
      <rect x="14" y="6" width="19" height="24" rx="9" fill="#cbb9a4" /><rect x="67" y="6" width="19" height="24" rx="9" fill="#cbb9a4" />
      <rect x="8" y="16" width="84" height="64" rx="22" fill="#efe6d8" />
      <rect x="17" y="30" width="66" height="36" rx="16" fill="#2b2723" />
      <g className="sf-eyes" fill="#ffd8a0"><rect x="33" y="39" width="9" height="15" rx="4.5" /><rect x="58" y="39" width="9" height="15" rx="4.5" /></g>
      <rect x="45" y="60" width="10" height="7" rx="3.5" fill="#ef4a1a" />
    </svg>
  );
}

/**
 * The footer of every public page: home, search pages, blog, legal and the 404. Links are absolute, so they work from
 * any path.
 *
 * The four legal links and the support email are a Creem review requirement (rule 6): always visible while logged out.
 */
export function SiteFooter() {
  return (
    <footer className="sf">
      <div className="sf-wrap">
        <div className="sf-top">
          <div className="sf-brand">
            <a className="sf-name" href={absoluteUrl("/")}><LogoMark size={34} />{BRAND}</a>
            <p>AI agents write your sales and marketing while you&rsquo;re off. You approve everything.</p>
            <a className="sf-mail" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
          </div>
          <nav aria-label="Footer" className="sf-cols">
            {COLUMNS.map((col) => (
              <div key={col.title}>
                <h2>{col.title}</h2>
                <ul>{col.links.map((l) => <li key={l.t}><a href={l.href}>{l.t}</a></li>)}</ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="sf-base">
          <p>© {new Date().getFullYear()} {BRAND}</p>
          <ul aria-label="Legal">{LEGAL.map((l) => <li key={l.t}><a href={l.href}>{l.t}</a></li>)}</ul>
          <CopyAddress symbol={TOKEN.symbol} address={TOKEN.ca} />
          <p className="sf-note">{BRAND} is independent software and is not affiliated with or endorsed by any social network it works with.</p>
        </div>
      </div>
      <div className="sf-dawn" aria-hidden="true">
        <div className="sf-crew">{AGENTS.map((a) => <Robot key={a.k} />)}</div>
        <div className="sf-ground"><span>{BRAND}</span></div>
      </div>
    </footer>
  );
}
