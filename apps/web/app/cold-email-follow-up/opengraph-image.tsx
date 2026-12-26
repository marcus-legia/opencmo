import { OG_SIZE, ogCard } from "@/lib/og/card";
import { GUIDES } from "@/lib/guides";

export const alt = GUIDES.followUp.title;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogCard({ kicker: "Cold email follow-up", title: "When to write again, what to say, and when to stop.", footer: "ferreto.io/cold-email-follow-up" });
}
