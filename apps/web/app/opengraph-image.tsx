import { BRAND } from "@/components/landing/data";
import { OG_SIZE, ogCard } from "@/lib/og/card";

export const alt = `${BRAND}: find your agency's next clients, with the first email already written`;
export const size = OG_SIZE;
export const contentType = "image/png";

// The footer stays on the live domain until the move to ferre.to.
export default function Image() {
  return ogCard({ kicker: "For small agencies that sell to local businesses", title: "Find your agency's next clients, with the first email already written.", footer: "ferreto.io" });
}
