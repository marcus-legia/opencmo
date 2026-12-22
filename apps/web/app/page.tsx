import type { Metadata } from "next";

import { FirstTouch } from "@/components/FirstTouch";
import { BRAND, FAQS } from "@/components/landing/data";
import { DeletedNotice } from "@/components/landing/DeletedNotice";
import { ClosingBand, EmailSection, FaqSection, Hero, IconSprite, LandingNav, PostsSection } from "@/components/landing/LandingSections";
import { PricingSection } from "@/components/landing/PricingSection";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { JsonLd } from "@/components/seo/JsonLd";
import { offerPrices, plansOnSale, type SellablePlan } from "@/lib/billing-catalog";
import { SITE_NAME, SITE_URL, absoluteUrl } from "@/lib/site";
import { currentUser } from "@/lib/supabase/user";
import "@/styles/landing-home.css";

// About 155 characters, built from the keywords with the most searches (research note 13).
const DESCRIPTION = "The all-in-one sales and marketing platform for B2B SaaS: an email finder that writes the cold email, and a social media scheduler with the posts written.";

export const metadata: Metadata = {
  title: { absolute: `${BRAND}: All-in-One Sales and Marketing Platform for B2B SaaS` },
  description: DESCRIPTION,
  alternates: { canonical: "/" },
};

// Ai/cái gì/giá bao nhiêu — ba thứ máy trả lời câu hỏi cần để nhắc tới Ferreto
// đúng. `offers` và FAQ đọc cùng nguồn với trang: giá và câu trả lời không lệch nhau.
function landingLd(plans: SellablePlan[]) {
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
      offers: plans.filter((plan) => plan.slug).map((plan) => ({
        "@type": "Offer",
        name: plan.name,
        price: plan.billedPrice,
        priceCurrency: "USD",
        category: "subscription",
        priceSpecification: { "@type": "UnitPriceSpecification", price: plan.billedPrice, priceCurrency: "USD", unitCode: plan.interval === "year" ? "ANN" : "MON", billingDuration: plan.interval === "quarter" ? 3 : 1 },
      })),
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
  const [prices, plans] = await Promise.all([offerPrices(), plansOnSale()]);
  // Where the website forms go: `site` travels through sign-in to onboarding, which reads it.
  const action = user ? "/app" : "/login";

  return (
    <div className="ln" id="top">
      <IconSprite />
      <FirstTouch />
      <JsonLd data={landingLd(plans)} />
      <DeletedNotice />
      <LandingNav user={!!user} />
      <main>
        <Hero action={action} />
        <EmailSection />
        <PostsSection />
        {/* No catalogue row, no price (cmo-review-2 S2.7): the section waits for the catalogue rather than guess. */}
        {prices ? (
          <PricingSection prices={prices} action={action} />
        ) : (
          <section id="pricing" aria-labelledby="pricing-title"><div className="ln-wrap ln-head">
            <h2 id="pricing-title">One plan, all six agents</h2>
            <p className="ln-lede">Start with 3 days free. You see the plans and their prices after you sign in, before you add a card.</p>
          </div></section>
        )}
        <FaqSection />
        <ClosingBand action={action} />
      </main>
      <SiteFooter />
    </div>
  );
}
