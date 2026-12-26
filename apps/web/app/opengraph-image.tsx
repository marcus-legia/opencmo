import { BRAND } from "@/components/landing/data";
import { OG_SIZE, ogCard } from "@/lib/og/card";

export const alt = `${BRAND}: the email finder for agencies that writes the email too`;
export const size = OG_SIZE;
export const contentType = "image/png";

// The footer stays on the live domain until the move to ferre.to.
export default function Image() {
  return ogCard({ kicker: "Agency lead generation software", title: "The email finder for agencies that writes the email too.", footer: "ferreto.io" });
}
