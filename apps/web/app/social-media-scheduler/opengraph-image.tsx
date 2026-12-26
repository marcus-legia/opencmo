import { OG_SIZE, ogCard } from "@/lib/og/card";
import { GUIDES } from "@/lib/guides";

export const alt = GUIDES.scheduler.title;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogCard({ kicker: "Social media scheduler", title: "A social media scheduler with the posts already written.", footer: "ferreto.io/social-media-scheduler" });
}
