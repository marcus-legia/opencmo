import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { PostBody } from "@/components/blog/Blocks";
import { BlogCta } from "@/components/blog/BlogCta";
import { Breadcrumbs } from "@/components/blog/BlogChrome";
import { PostCard } from "@/components/blog/PostCard";
import { ReadingProgress, Toc } from "@/components/blog/ReadingAids";
import { JsonLd } from "@/components/seo/JsonLd";
import { AUTHORS } from "@/content/blog/authors";
import { findCategory } from "@/content/blog/categories";
import { formatDate, getAllPosts, getPost, getRelatedPosts } from "@/lib/blog";
import { absoluteUrl, blogUrl, OG_DEFAULTS, SITE_NAME, SITE_URL } from "@/lib/site";

export const dynamicParams = false;
// The closing call to action prints the plan's price from the catalogue: rebuilt every 10 minutes, not frozen at build.
export const revalidate = 600;

export function generateStaticParams() {
  return getAllPosts().map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const post = getPost((await params).slug);
  if (!post) return {};
  const author = AUTHORS[post.author];
  return {
    title: post.title,
    description: post.description,
    keywords: post.keywords,
    authors: [{ name: author.name, url: author.url }],
    alternates: { canonical: blogUrl(`/${post.slug}`) },
    openGraph: {
      ...OG_DEFAULTS,
      type: "article",
      title: post.title,
      description: post.description,
      url: blogUrl(`/${post.slug}`),
      publishedTime: post.date,
      modifiedTime: post.updated,
      authors: [author.name],
      section: findCategory(post.category)?.name,
      tags: post.keywords,
      // Named on the blog's own host: the file-convention address resolves against the site, a 308 away.
      images: [{ url: blogUrl(`/${post.slug}/opengraph-image`), width: 1200, height: 630 }],
    },
    twitter: { card: "summary_large_image", title: post.title, description: post.description, images: [{ url: blogUrl(`/${post.slug}/opengraph-image`), width: 1200, height: 630 }] },
  };
}

export default async function PostPage({ params }: { params: Promise<{ slug: string }> }) {
  const post = getPost((await params).slug);
  if (!post) notFound();
  const category = findCategory(post.category)!;
  const author = AUTHORS[post.author];
  const url = blogUrl(`/${post.slug}`);
  const related = getRelatedPosts(post);
  const toc = post.toc.filter((item) => item.level === 2);

  const ld: Record<string, unknown>[] = [
    {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      "@id": `${url}#article`,
      headline: post.title,
      description: post.description,
      abstract: post.answer,
      url,
      mainEntityOfPage: url,
      image: blogUrl(`/${post.slug}/opengraph-image`),
      datePublished: post.date,
      dateModified: post.updated,
      author: author.type === "Organization"
        ? { "@type": "Organization", name: author.name, url: author.url }
        : { "@type": "Person", name: author.name, jobTitle: author.role, url: author.url },
      publisher: { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: SITE_NAME, logo: absoluteUrl("/icon-512.png") },
      articleSection: category.name,
      keywords: post.keywords.join(", "),
      wordCount: post.words,
      inLanguage: "en",
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Blog", item: blogUrl() },
        { "@type": "ListItem", position: 2, name: category.name, item: blogUrl(`/category/${category.slug}`) },
        { "@type": "ListItem", position: 3, name: post.title, item: url },
      ],
    },
  ];
  if (post.faq.length > 0) {
    ld.push({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: post.faq.map((item) => ({
        "@type": "Question",
        name: item.q,
        acceptedAnswer: { "@type": "Answer", text: item.a },
      })),
    });
  }

  return (
    <main className="blog-main">
      <ReadingProgress />
      <JsonLd data={ld} />
      <article className="blog-article">
        <header className="blog-article-header">
          <Breadcrumbs items={[{ name: "Blog", href: blogUrl() }, { name: category.name, href: blogUrl(`/category/${category.slug}`) }, { name: post.title }]} />
          <Link href={blogUrl(`/category/${category.slug}`)} className="blog-article-category">{category.name}</Link>
          <h1>{post.title}</h1>
          <p className="blog-article-dek">{post.description}</p>
          <div className="blog-byline">
            {"x" in author ? (
              <a className="blog-xcard" href={author.url} rel="author noopener" target="_blank" aria-label={`${author.name} (@${author.x}) on X`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a 36px local file; next/image adds nothing here */}
                <img className="blog-byline-avatar" src={author.avatar} alt="" width={36} height={36} />
                <span className="blog-xcard-id">
                  <strong>{author.name}</strong>
                  <span>@{author.x} · {author.role}</span>
                </span>
                <span className="blog-xcard-follow" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117l11.966 15.644Z" /></svg>
                  Follow
                </span>
              </a>
            ) : (
              <>
                <span className="blog-byline-avatar" aria-hidden="true">{author.name.charAt(0)}</span>
                <span>
                  <strong>{author.name}</strong>
                  <span>{author.role}</span>
                </span>
              </>
            )}
            <span className="blog-byline-meta">
              <time dateTime={post.date}>{formatDate(post.date)}</time>
              {post.updated !== post.date && (
                <> · Updated <time dateTime={post.updated}>{formatDate(post.updated)}</time></>
              )}
              {" · "}{post.readingMinutes} min read
            </span>
          </div>
        </header>

        <div className="blog-article-layout">
          <div className="blog-article-main">
            {/* Màn hẹp: mục lục gập trên đầu bài. Màn rộng: rail dính bên phải. */}
            {toc.length > 1 && (
              <details className="blog-toc-mobile">
                <summary>On this page</summary>
                <Toc items={toc} />
              </details>
            )}

            <section className="blog-answer" aria-label="Short answer">
              <p className="blog-answer-label">Short answer</p>
              <p>{post.answer}</p>
            </section>

            <PostBody segments={post.segments} />

            {post.faq.length > 0 && (
              <section className="blog-faq" aria-labelledby="faq">
                <h2 id="faq">Frequently asked questions</h2>
                {post.faq.map((item) => (
                  <details key={item.q}>
                    <summary>{item.q}</summary>
                    <p>{item.a}</p>
                  </details>
                ))}
              </section>
            )}

            <BlogCta />
          </div>

          {toc.length > 1 && (
            <aside className="blog-toc" aria-label="On this page">
              <p className="blog-toc-title">On this page</p>
              <Toc items={toc} />
            </aside>
          )}
        </div>
      </article>

      {related.length > 0 && (
        <section className="blog-related" aria-labelledby="related-title">
          <h2 id="related-title">Keep reading</h2>
          <div className="post-grid">
            {related.map((p) => <PostCard key={p.slug} post={p} />)}
          </div>
        </section>
      )}
    </main>
  );
}
