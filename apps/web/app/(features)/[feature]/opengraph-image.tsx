import { FEATURE_LINKS } from "@/components/features/list";
import { OG_SIZE, ogCard } from "@/lib/og/card";

export const alt = "Ferreto";
export const size = OG_SIZE;
export const contentType = "image/png";
export const dynamicParams = false;
export const generateStaticParams = () => FEATURE_LINKS.map((f) => ({ feature: f.slug }));

export default async function Image({ params }: { params: Promise<{ feature: string }> }) {
  const { feature } = await params;
  const link = FEATURE_LINKS.find((f) => f.slug === feature);
  return ogCard({ kicker: link?.kind === "tool" ? "Free tool" : "For B2B founders", title: link?.name ?? "Ferreto", footer: "ferreto.io" });
}
