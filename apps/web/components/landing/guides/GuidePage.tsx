import Link from "next/link";
import type { ReactNode } from "react";

import { FirstTouch } from "@/components/FirstTouch";
import { JsonLd } from "@/components/seo/JsonLd";
import { GUIDE_LIST, type Guide } from "@/lib/guides";
import { absoluteUrl, SITE_NAME, SITE_URL } from "@/lib/site";
import "@/styles/landing-home.css";
import "@/styles/landing-guides.css";

import { ClosingFooter, LandingNav, Questions } from "../LandingSections";

type Faq = { q: string; a: string };

/**
 * The frame of a search page: the home page's bar, a heading that answers the search in its first paragraph, the page's
 * own sections, its questions (also its FAQPage data), the other guides, and the form. The page stays static: "Log in"
 * leads a signed-in visitor into the app.
 */
export function GuidePage({ guide, kicker, title, answer, faqs, closing, children }: {
  guide: Guide;
  kicker: string;
  title: ReactNode;
  /** The search answered in two or three sentences, before anything else. */
  answer: ReactNode;
  faqs: Faq[];
  closing: { title: string; line: string };
  children: ReactNode;
}) {
  return (
    <div className="ln" id="top">
      <FirstTouch />
      <JsonLd data={guideLd(guide, faqs)} />
      <LandingNav user={false} home="/" />
      <main>
        <section className="ln-hero ln-guide-hero"><div className="ln-wrap">
          <p className="ln-kicker">{kicker}</p>
          <h1>{title}</h1>
          <p className="ln-lede">{answer}</p>
        </div></section>
        {children}
        <Questions faqs={faqs} />
        <section aria-labelledby="next-title" style={{ paddingTop: 0 }}><div className="ln-wrap">
          <h2 id="next-title" className="ln-h3">Read next</h2>
          <ul className="ln-next">
            {GUIDE_LIST.filter((g) => g.path !== guide.path).map((g) => (
              <li key={g.path}><Link href={g.path}><b>{g.name}</b><span>{g.line}</span></Link></li>
            ))}
          </ul>
        </div></section>
      </main>
      <ClosingFooter home="/" title={closing.title} line={closing.line} />
    </div>
  );
}

function guideLd(guide: Guide, faqs: Faq[]) {
  const url = absoluteUrl(guide.path);
  return [
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "@id": `${url}#page`,
      url,
      name: guide.title,
      description: guide.description,
      dateModified: guide.updated,
      inLanguage: "en",
      isPartOf: { "@id": `${SITE_URL}/#website` },
      publisher: { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: SITE_NAME, url: SITE_URL },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: SITE_NAME, item: SITE_URL },
        { "@type": "ListItem", position: 2, name: guide.name, item: url },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
  ];
}

/** A section with a heading, for the guides. */
export function Part({ id, title, intro, children }: { id: string; title: ReactNode; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="ln-part"><div className="ln-wrap">
      <div className="ln-head">
        <h2 id={`${id}-title`}>{title}</h2>
        {intro ? <p className="ln-lede">{intro}</p> : null}
      </div>
      {children}
    </div></section>
  );
}

/** Where a number comes from. */
export function Source({ href, children }: { href: string; children: ReactNode }) {
  return <a className="ln-source" href={href} rel="noreferrer" target="_blank">{children}</a>;
}

/** What Ferreto does about this page's subject, on the dark panel. One a page. */
export function Pitch({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ln-part" aria-labelledby="pitch-title"><div className="ln-wrap">
      <div className="ln-pitch">
        <h2 id="pitch-title">{title}</h2>
        <div>
          {children}
          <p><a className="ln-btn ln-brand" href="#early-access">Get early access</a><Link className="ln-more" href="/#how">See how it works</Link></p>
        </div>
      </div>
    </div></section>
  );
}
