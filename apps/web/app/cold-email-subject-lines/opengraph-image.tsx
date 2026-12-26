import { OG_SIZE, ogCard } from "@/lib/og/card";
import { GUIDES } from "@/lib/guides";

export const alt = GUIDES.subjects.title;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogCard({ kicker: "Cold email subject lines", title: "24 examples, and a checker for yours.", footer: "ferreto.io/cold-email-subject-lines" });
}
