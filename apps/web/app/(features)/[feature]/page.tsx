import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { FEATURE_LINKS } from "@/components/features/list";
import { FEATURE_PAGES, type FeaturePage } from "@/components/features/pages";
import { FirstTouch } from "@/components/FirstTouch";
import { ClosingBand, IconSprite, LandingNav, SiteForm } from "@/components/landing/LandingSections";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { JsonLd } from "@/components/seo/JsonLd";
import { getPost } from "@/lib/blog";
import { absoluteUrl, blogUrl, OG_DEFAULTS, SITE_NAME, SITE_URL } from "@/lib/site";
import "@/styles/landing-home.css";
import "@/styles/feature-pages.css";

/** The search pages, one address each at the root of the site. Static: they do not know who is signed in. */
export const dynamicParams = false;
export const generateStaticParams = () => FEATURE_LINKS.map((f) => ({ feature: f.slug }));

type Props = { params: Promise<{ feature: string }> };

async function load({ params }: Props) {
  const { feature } = await params;
  const link = FEATURE_LINKS.find((f) => f.slug === feature);
  if (!link) notFound();
  return { link, page: FEATURE_PAGES[link.slug] as FeaturePage };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { link, page } = await load(props);
  return {
    title: { absolute: page.title },
    description: page.description,
    alternates: { canonical: `/${link.slug}` },
    openGraph: { ...OG_DEFAULTS, type: "website", url: `/${link.slug}`, title: page.title, description: page.description },
  };
}

export default async function FeaturePageRoute(props: Props) {
  const { link, page } = await load(props);
  const url = absoluteUrl(`/${link.slug}`);
  const tool = link.kind === "tool";
  const posts = page.posts.map((slug) => {
    const post = getPost(slug);
    if (!post) throw new Error(`/${link.slug} links to a blog post that does not exist: ${slug}`);
    return post;
  });
  const ld = [
    tool
      ? { "@context": "https://schema.org", "@type": "WebApplication", name: link.name, url, description: page.description, applicationCategory: "BusinessApplication", operatingSystem: "Web", isAccessibleForFree: true, publisher: { "@id": `${SITE_URL}/#organization` } }
      : { "@context": "https://schema.org", "@type": "WebPage", name: page.title, url, description: page.description, publisher: { "@id": `${SITE_URL}/#organization` } },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [{ "@type": "ListItem", position: 1, name: SITE_NAME, item: SITE_URL }, { "@type": "ListItem", position: 2, name: link.name, item: url }],
    },
    { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: page.faqs.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) },
  ];

  return (
    <div className="ln ln-feature" id="top">
      <IconSprite />
      <FirstTouch />
      <JsonLd data={ld} />
      <LandingNav home="/" />
      <main>
        <section className="ln-hero"><div className="ln-wrap">
          <h1>{page.h1}</h1>
          <p className="ln-lede">{page.lede}</p>
          {!tool && <><SiteForm id="hero-site" action="/login" /><p className="ln-fine">3 days free. $0 today.</p></>}
          <div className="ln-visual">{page.visual}</div>
        </div></section>

        {page.steps && (
          <section aria-labelledby="steps-title"><div className="ln-wrap">
            <h2 id="steps-title">{page.steps.title}</h2>
            <ol className="ln-steps">{page.steps.items.map((s) => <li key={s.name}><h3>{s.name}</h3><p>{s.text}</p></li>)}</ol>
          </div></section>
        )}

        {page.sections.map((s) => (
          <section key={s.title} className="ln-split"><div className="ln-wrap">
            <h2>{s.title}</h2>
            <div className="ln-text">{s.body}</div>
          </div></section>
        ))}

        <section className="ln-split" aria-labelledby="faq-title"><div className="ln-wrap">
          <h2 id="faq-title">Questions</h2>
          <div>{page.faqs.map((f, i) => <details key={f.q} open={i === 0}><summary>{f.q}</summary><p>{f.a}</p></details>)}</div>
        </div></section>

        <section className="ln-split" aria-labelledby="next-title"><div className="ln-wrap">
          <h2 id="next-title">Read next</h2>
          <ul className="ln-next">
            {posts.map((p) => <li key={p.slug}><a href={blogUrl(`/${p.slug}`)}><b>{p.title}</b><span>{p.description}</span></a></li>)}
          </ul>
        </div></section>

        <ClosingBand action="/login" title={page.closing.title} lede={page.closing.lede} night={false} />
      </main>
      <SiteFooter />
    </div>
  );
}
