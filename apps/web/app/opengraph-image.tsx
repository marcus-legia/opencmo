import { BRAND } from "@/components/landing/data";
import { OG_SIZE, ogCard } from "@/lib/og/card";

export const alt = `${BRAND}: the email finder for agencies that writes the email too`;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogCard({ kicker: "Agency lead generation software", title: "The email finder for agencies that writes the email too", keyword: "email finder", footer: "ferreto.io" });
}
