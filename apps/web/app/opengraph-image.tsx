import { BRAND } from "@/components/landing/data";
import { OG_SIZE, ogCard } from "@/lib/og/card";

export const alt = `${BRAND}: AI marketing agents that handle half your sales and marketing`;
export const size = OG_SIZE;
export const contentType = "image/png";

// The footer stays on the live domain until the move to ferre.to.
export default function Image() {
  return ogCard({ kicker: "All-in-one sales and marketing platform for B2B SaaS", title: "AI marketing agents that handle half your sales and marketing.", footer: "ferreto.io" });
}
