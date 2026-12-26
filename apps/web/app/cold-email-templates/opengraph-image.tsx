import { OG_SIZE, ogCard } from "@/lib/og/card";
import { GUIDES } from "@/lib/guides";

export const alt = GUIDES.templates.title;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogCard({ kicker: "Cold email templates", title: "Nine emails for agencies that sell websites, ads or SEO.", footer: "ferreto.io/cold-email-templates" });
}
