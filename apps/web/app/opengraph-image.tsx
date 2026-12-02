import { BRAND } from "@/components/landing/data";
import { OG_SIZE, ogCard } from "@/lib/og/card";

export const alt = `${BRAND}: automate 50% of sales and marketing for B2B SaaS`;
export const size = OG_SIZE;
export const contentType = "image/png";

// The footer stays on the live domain until the move to ferre.to.
export default function Image() {
  return ogCard({ kicker: "All-in-one sales and marketing platform for B2B SaaS", title: "Automate 50% of sales and marketing for B2B SaaS.", footer: "ferreto.io" });
}
