import type { Metadata } from "next";

import { FirstTouch } from "@/components/FirstTouch";
import { BRAND, FAQS } from "@/components/landing/data";
import { DeletedNotice } from "@/components/landing/DeletedNotice";
import { AfterSection, ClosingFooter, FaqSection, Hero, HowSection, IconSprite, LandingNav, PostsSection } from "@/components/landing/LandingSections";
import { MoneySection } from "@/components/landing/MoneySection";
import { PricingSection } from "@/components/landing/PricingSection";
import { JsonLd } from "@/components/seo/JsonLd";
import type { TopUp } from "@/lib/billing/credits";
import { priceList, topUpsOnSale } from "@/lib/billing-catalog";
import { SITE_NAME, SITE_URL, absoluteUrl } from "@/lib/site";
import { currentUser } from "@/lib/supabase/user";
import "@/styles/landing-home.css";

const DESCRIPTION = "An email finder for agencies: Ferreto finds local businesses that need your work and writes each cold email. Comes with a social media scheduler.";

export const metadata: Metadata = {
  title: { absolute: `Email Finder and AI Email Writer for Agencies | ${BRAND}` },
  description: DESCRIPTION,
  alternates: { canonical: "/" },
};

// Ai/cái gì/giá bao nhiêu — ba thứ máy trả lời câu hỏi cần để nhắc tới Ferreto
// đúng. `offers` và FAQ đọc cùng nguồn với trang: giá và câu trả lời không lệch nhau.
function landingLd(topUps: TopUp[]) {
  return [
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: SITE_NAME,
      url: SITE_URL,
      logo: absoluteUrl("/icon-512.png"),
    },
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: SITE_NAME,
      url: SITE_URL,
      publisher: { "@id": `${SITE_URL}/#organization` },
    },
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: BRAND,
      url: SITE_URL,
      description: DESCRIPTION,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      offers: topUps.map((t) => ({ "@type": "Offer", name: `$${t.dollars} of credits`, price: t.dollars, priceCurrency: "USD" })),
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQS.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
  ];
}

export default async function LandingPage() {
  const user = await currentUser();
  const [topUps, prices] = await Promise.all([topUpsOnSale(), priceList()]);

  return (
    <div className="ln" id="top">
      <IconSprite />
      <FirstTouch />
      <JsonLd data={landingLd(topUps)} />
      <DeletedNotice />
      <LandingNav user={!!user} />
      <main>
        <Hero />
        <HowSection />
        <AfterSection />
        <MoneySection prices={prices} />
        <PostsSection />
        {/* No catalogue row, no price (cmo-review-2 S2.7): the section waits for the catalogue rather than guess. */}
        {topUps[0] ? (
          <PricingSection from={topUps[0].dollars} prices={prices} />
        ) : (
          <section id="pricing" aria-labelledby="pricing-title"><div className="ln-wrap ln-head">
            <h2 id="pricing-title">No subscription.</h2>
            <p className="ln-lede">You add credits when you need them. We tell you the amounts before you add a card.</p>
          </div></section>
        )}
        <FaqSection />
      </main>
      <ClosingFooter />
    </div>
  );
}
