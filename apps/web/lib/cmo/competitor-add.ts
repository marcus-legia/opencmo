import { rpcOrThrow, type SupabaseClient } from "@/lib/api/handler";

import { nameFrom, offerFrom, priceFrom } from "./competitor-site";
import { readSite, SiteError, type SiteSnapshot } from "./site";

/** Reads a competitor's website and keeps it (`competitor_add`): the Competitors page and Claude's tool both add here. */
export async function addCompetitor(
  supabase: SupabaseClient,
  { url, name, via }: { url: string; name?: string; via: "url" | "chat" },
): Promise<{ id: string; name: string; site: string; read: boolean }> {
  let site: SiteSnapshot | null = null;
  try {
    site = await readSite(url);
  } catch (error) {
    // A site that will not open is still a competitor: keep the name and the address, with nothing read from it.
    if (!(error instanceof SiteError) && !(error instanceof TypeError)) throw error;
  }
  const row = await rpcOrThrow<{ id: string; name: string; site: string }>(supabase, "competitor_add", {
    p_url: site?.url ?? url,
    p_name: name ?? (site ? nameFrom(site.pages[0]?.title ?? "") : null),
    p_logo_url: site?.look?.logo_url || null,
    p_price: site ? priceFrom(site) : null,
    p_offer: site ? offerFrom(site) : null,
    p_via: via,
  });
  return { id: row.id, name: row.name, site: row.site, read: site !== null };
}
