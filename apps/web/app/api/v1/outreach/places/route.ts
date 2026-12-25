import { rpcOrThrow, withApi } from "@/lib/api/handler";
import type { RadarPlace } from "@/lib/outreach/view";

export const dynamic = "force-dynamic";

type Row = {
  id: string;
  level: RadarPlace["level"];
  name: string;
  country: string;
  label: string;
};

/**
 * The Radar tab's place picker (cold outreach spec 08 §3): countries, regions and cities the radar searches, best
 * match first. Only the countries open to the radar come back (the United States and the United Kingdom for now).
 */
export const GET = withApi({}, async ({ request, supabase }) => {
  const q = (new URL(request.url).searchParams.get("q") ?? "")
    .trim()
    .slice(0, 80);
  if (!q) return { places: [] };
  const rows = await rpcOrThrow<Row[]>(supabase, "geo_places_search", {
    p_q: q,
    p_limit: 12,
  });
  const places: RadarPlace[] = (rows ?? []).map((r) => ({
    id: r.id,
    name: r.name,
    level: r.level,
    label: r.label,
  }));
  return { places };
});
