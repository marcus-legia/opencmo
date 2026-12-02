import type { Metadata } from "next";

import { BRAND, faqs } from "@/components/landing/data";
import { FirstTouch } from "@/components/FirstTouch";
import { DeletedNotice } from "@/components/landing/DeletedNotice";
import { FaqSection } from "@/components/landing/FaqSection";
import { HelloSection } from "@/components/landing/Hello";
import { StoryFrames } from "@/components/landing/Frames";
import { Hero } from "@/components/landing/Hero";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { LandingMotion } from "@/components/landing/LandingMotion";
import { LandingNav } from "@/components/landing/LandingNav";
import { PricingSection } from "@/components/landing/PricingSection";
import { BossSection, EditorSection, FitSection, StepsSection } from "@/components/landing/Sections";
import { JsonLd } from "@/components/seo/JsonLd";
import { offerPrices, plansOnSale, type SellablePlan } from "@/lib/billing-catalog";
import { SITE_NAME, SITE_URL, absoluteUrl } from "@/lib/site";
import { currentUser } from "@/lib/supabase/user";

// The sentence from research note 13 (Meta), ~160 characters, built from the keywords with the most searches.
const DESCRIPTION = `The all-in-one sales and marketing platform for B2B SaaS: social listening, an email finder and a social media scheduler in one. Automate 50%, approve as a boss.`;

export const metadata: Metadata = {
  title: { absolute: `${BRAND}: All-in-One Sales and Marketing Platform for B2B SaaS` },
  description: DESCRIPTION,
  alternates: { canonical: "/" },
};

// Ai/cái gì/giá bao nhiêu — ba thứ máy trả lời câu hỏi cần để nhắc tới Ferreto
// đúng. `offers` và FAQ đọc cùng nguồn với trang: giá và câu trả lời không lệch nhau.
function landingLd(faq: { q: string; a: string }[], plans: SellablePlan[]) {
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
      mainEntity: faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })),
    },
  ];
}

export default async function LandingPage() {
  const user = await currentUser();
  const [prices, plans] = await Promise.all([offerPrices(), plansOnSale()]);
  const faq = faqs(prices);
  // Ô WEBSITE (không phải link video): onboarding đọc nó để dựng chiến lược
  // (docs/cmo/san-pham.md §3.1). `site` đi qua đăng nhập tới app.
  const action = user ? "/app" : "/login";

  // Footer nằm NGOÀI <main>: footer trong main không phải landmark contentinfo, nên
  // trình đọc màn hình (và người duyệt Creem dùng nó) không tìm thấy bốn link pháp lý.
  return (
    <div className="landing">
      <LandingMotion />
      <FirstTouch />
      <JsonLd data={landingLd(faq, plans)} />
      <DeletedNotice />
      <LandingNav user={!!user} />
      <main>
        <Hero action={action} />
        <StoryFrames />
        <FitSection />
        <StepsSection />
        <EditorSection />
        <BossSection />
        <HelloSection />
        {/* No catalogue row, no price (cmo-review-2 S2.7): the section waits for the catalogue rather than guess. */}
        {prices ? (
          <PricingSection prices={prices} action={action} />
        ) : (
          <section id="pricing" aria-labelledby="pricing-title" className="lv-panel-section is-pricing">
            <div className="lv-container lv-stack-16">
              <p className="lv-eyebrow">Pricing</p>
              <h2 id="pricing-title" className="lv-h2">One plan. The whole thing.</h2>
              <p className="lv-lede">It starts with a 3-day free trial: you see the first people asking, in their own words, then add a card and pay nothing for 3 days. You see the plans and their prices after you sign in.</p>
            </div>
          </section>
        )}
        <FaqSection items={faq} />
      </main>
      <LandingFooter />
    </div>
  );
}
