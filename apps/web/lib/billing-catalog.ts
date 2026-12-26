/**
 * What is on sale, from `billing_catalog`: the one source for the prices the pages show, the checkout route charges and
 * the webhook grants. A price test changes rows, never code.
 */
import "server-only";

import { createClient } from "@supabase/supabase-js";

import { createAdminClient } from "@/lib/supabase/admin";

import type { TopUp, WorkPrice } from "./billing/credits";

export type CatalogRow = {
  slug: string;
  kind: "plan" | "pack";
  credits: number;
  price_cents: number;
};

const CACHE_MS = 60_000;
let cached: { at: number; rows: CatalogRow[] } | null = null;

/**
 * Rows on sale. Prices are public (RLS), so this needs no session and works on pages without one. An unreachable database
 * answers an empty list: a page then shows its last known numbers, but nothing can be bought, because checkout reads the
 * table itself.
 */
export async function catalogOnSale(): Promise<CatalogRow[]> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.rows;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return [];
  try {
    const { data, error } = await createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
      .from("billing_catalog")
      .select("slug, kind, credits, price_cents")
      .order("sort");
    if (error) throw error;
    cached = { at: Date.now(), rows: (data ?? []) as CatalogRow[] };
    return cached.rows;
  } catch {
    console.error("[billing] could not read the catalogue");
    return [];
  }
}

/** The amounts on sale, smallest first. A one-time payment each: nothing here renews. */
export async function topUpsOnSale(): Promise<TopUp[]> {
  return (await catalogOnSale())
    .filter((row) => row.kind === "pack")
    .map((row) => ({ slug: row.slug, dollars: row.price_cents / 100, credits: row.credits }))
    .sort((a, b) => a.dollars - b.dollars);
}

/** The price list, for pages without a session. Empty when it cannot be read: a page then shows no price, never a guess. */
export async function priceList(): Promise<WorkPrice[]> {
  try {
    const { data, error } = await createAdminClient().rpc("price_list");
    if (error) throw error;
    return (data ?? []) as WorkPrice[];
  } catch {
    console.error("[billing] could not read the price list");
    return [];
  }
}
