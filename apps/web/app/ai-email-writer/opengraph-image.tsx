import { OG_SIZE, ogCard } from "@/lib/og/card";
import { GUIDES } from "@/lib/guides";

export const alt = GUIDES.writer.title;
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogCard({ kicker: "AI email writer", title: "The AI email writer that reads their website first.", footer: "ferreto.io/ai-email-writer" });
}
