import type { Metadata } from "next";

import { LegalPage } from "@/components/marketing/LegalPage";
import { SUPPORT_EMAIL } from "@/lib/site";

export const metadata: Metadata = { title: "Refund Policy", alternates: { canonical: "/refund" } };

export default function RefundPage() {
  return (
    <LegalPage
      title="Refund Policy"
      intro={<p>We want you to be happy with Ferreto. If something is wrong, write to us first: most problems can be fixed quickly.</p>}
      sections={[
        {
          heading: "Nothing renews",
          body: <p>You add credits to Ferreto in one-time payments. There is no subscription, so there is nothing to cancel and you are never charged again unless you add credits yourself. Credits do not expire.</p>,
        },
        {
          heading: "Refunds",
          body: (
            <>
              <p>You can ask for a refund of the credits you have not used within 7 days of adding them. Credits already spent are not refunded, except that if Ferreto did not work as described, we will refund the credits spent on the affected work. Work that fails gives its credits back on its own.</p>
              <p>Customers in the EU and UK keep their statutory right of withdrawal where it applies.</p>
            </>
          ),
        },
        {
          heading: "How to ask",
          body: <p>Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> from your account email with the date of the payment. We reply within 2 business days. Refunds are issued by our payment provider, the merchant of record, to the original payment method.</p>,
        },
      ]}
    />
  );
}
