import "server-only";

import { ApiError } from "@/lib/api/errors";
import type { SupabaseClient } from "@/lib/api/handler";
import { readPrices } from "@/lib/outreach/book";

import { readSignals, type WatchChange, type WatchCustomer, type WatchIdea, type WatchView } from "./view";

type PageRow = { competitor_id: string; last_read_at: string | null; last_error: string | null };
type CustomerRow = {
  id: string; competitor_id: string; name: string; site: string | null; how: WatchCustomer["how"]; evidence: string; evidence_url: string;
  signals: unknown; email: string | null; read_at: string | null; gone_at: string | null;
};
type EventRow = { id: string; competitor_id: string; kind: WatchChange["kind"]; text: string; url: string; site: string | null; created_at: string };

/** A database answer holds a thousand rows at most (`max_rows`): these lists can be longer, so they are read in parts. */
async function whole<T>(part: (from: number, to: number) => PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>, most: number) {
  const data: T[] = [];
  for (let from = 0; from < most; from += 1000) {
    const r = await part(from, from + 999);
    if (r.error) return { data, error: r.error };
    const rows = (r.data ?? []) as T[];
    data.push(...rows);
    if (rows.length < 1000) break;
  }
  return { data, error: null };
}

/** The Competitors page, read as the founder (RLS keeps every row theirs, and closed until there are credits). */
export async function loadWatch(supabase: SupabaseClient, userId: string): Promise<WatchView> {
  const [open, competitors, pages, customers, events, ideas, blocks, prices] = await Promise.all([
    supabase.rpc("outreach_open"),
    supabase.from("competitors").select("id, name, site, price, offer").eq("user_id", userId).order("created_at", { ascending: false }).limit(20),
    supabase.from("competitor_pages").select("competitor_id, last_read_at, last_error").eq("user_id", userId).limit(200),
    whole<CustomerRow>(
      (from, to) =>
        supabase
          .from("competitor_customers")
          .select("id, competitor_id, name, site, how, evidence, evidence_url, signals, email, read_at, gone_at")
          .eq("user_id", userId)
          .is("hidden_at", null)
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to),
      2000,
    ),
    supabase.from("competitor_events").select("id, competitor_id, kind, text, url, site, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(100),
    supabase.rpc("competitor_ideas"),
    whole<{ value: string }>((from, to) => supabase.from("outreach_blocks").select("value").eq("user_id", userId).order("value").range(from, to), 5000),
    supabase.rpc("outreach_book_prices"),
  ]);
  const customerRows = customers.data;
  const sites = [...new Set(customerRows.flatMap((c) => (c.site ? [c.site] : [])))];
  // In parts: a thousand sites in one address line is too long for the gateway.
  const parts = Array.from({ length: Math.ceil(sites.length / 100) }, (_, i) => sites.slice(i * 100, i * 100 + 100));
  const people = await Promise.all(parts.map((some) => supabase.from("outreach_people").select("site").eq("user_id", userId).neq("state", "dropped").in("site", some)));
  for (const r of [open, competitors, pages, customers, events, ideas, blocks, prices, ...people]) {
    if (!r.error) continue;
    console.error("[watch] not read", r.error.code ?? r.error.message);
    throw new ApiError(500, "Could not read your competitors. Refresh to try again.");
  }
  const list = (competitors.data ?? []) as { id: string; name: string; site: string; price: string | null; offer: string | null }[];
  const name = new Map(list.map((c) => [c.id, c.name]));
  const onList = new Set(people.flatMap((r) => ((r.data ?? []) as { site: string }[]).map((p) => p.site)));
  const blocked = new Set(blocks.data.map((b) => b.value));
  const pageRows = (pages.data ?? []) as PageRow[];
  return {
    open: open.data === true,
    addPrice: readPrices(prices.data)?.add ?? null,
    competitors: list.map((c) => {
      const own = pageRows.filter((p) => p.competitor_id === c.id);
      const read = own.flatMap((p) => (p.last_read_at ? [p.last_read_at] : [])).sort();
      return {
        ...c,
        customers: customerRows.filter((x) => x.competitor_id === c.id && !x.gone_at).length,
        pages: read.length,
        readAt: read.at(-1) ?? null,
        problem: read.length ? null : (own.find((p) => p.last_error)?.last_error ?? null),
      };
    }),
    customers: customerRows.map((c) => ({
      id: c.id,
      competitorId: c.competitor_id,
      competitor: name.get(c.competitor_id) ?? "a competitor",
      name: c.name,
      site: c.site,
      how: c.how,
      evidence: c.evidence,
      evidenceUrl: c.evidence_url,
      signals: readSignals(c.signals),
      hasEmail: c.email !== null,
      read: c.read_at !== null && c.site !== null,
      goneAt: c.gone_at,
      onList: c.site !== null && onList.has(c.site),
      blocked: (c.site !== null && blocked.has(c.site)) || (c.email !== null && blocked.has(c.email)),
    })),
    changes: ((events.data ?? []) as EventRow[]).map((e) => ({
      id: e.id, competitorId: e.competitor_id, competitor: name.get(e.competitor_id) ?? "A competitor", kind: e.kind, text: e.text, url: e.url, site: e.site, at: e.created_at,
    })),
    ideas: ((ideas.data ?? []) as WatchIdea[]).map((i) => ({ site: i.site, name: i.name, businesses: i.businesses, examples: i.examples })),
  };
}
