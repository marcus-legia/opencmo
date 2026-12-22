import "server-only";

import { ApiError } from "@/lib/api/errors";
import type { SupabaseClient } from "@/lib/api/handler";

import { DEFAULT_SETTINGS, type RadarPerson, type RadarSettings, type RadarView, type RadarZone } from "./view";

/** People shown on the tab, newest first (the full list with filters is spec 03). */
const PEOPLE_SHOWN = 200;

type SettingsRow = { enabled: boolean; per_day: number; location: string | null; status: RadarSettings["status"]; status_detail: RadarSettings["detail"] | null; zones_edited_at: string | null };
type PersonRow = {
  id: string; name: string; site: string; source_url: string | null; signal: string; person_name: string | null; email: string | null;
  email_label: RadarPerson["label"]; email_source: string; state: RadarPerson["state"]; drop_reason: string | null; zone_id: string | null; created_at: string;
};

/** The Radar tab, read as the founder (RLS keeps every row theirs). */
export async function loadRadar(supabase: SupabaseClient, userId: string): Promise<RadarView> {
  const [settings, zones, people, waiting, reading, onboard] = await Promise.all([
    supabase.from("outreach_settings").select("enabled, per_day, location, status, status_detail, zones_edited_at").eq("user_id", userId).maybeSingle<SettingsRow>(),
    supabase.from("outreach_zones").select("id, who, why, source, query, location, enabled").eq("user_id", userId).order("position"),
    supabase
      .from("outreach_people")
      .select("id, name, site, source_url, signal, person_name, email, email_label, email_source, state, drop_reason, zone_id, created_at")
      .eq("user_id", userId)
      .neq("state", "dropped")
      .order("created_at", { ascending: false })
      .limit(PEOPLE_SHOWN),
    supabase.from("outreach_people").select("id", { count: "exact", head: true }).eq("user_id", userId).in("state", ["waiting", "unchecked"]),
    supabase.from("cmo_runs").select("id").eq("user_id", userId).eq("kind", "outreach_zones").in("status", ["queued", "running"]).limit(1),
    supabase.from("cmo_runs").select("input").eq("user_id", userId).eq("kind", "onboard").order("created_at", { ascending: false }).limit(1).maybeSingle<{ input: { site?: unknown } | null }>(),
  ]);
  for (const r of [settings, zones, people, waiting, reading, onboard]) {
    if (r.error) throw new ApiError(500, "Could not read your radar. Refresh to try again.");
  }
  const s = settings.data;
  const zoneRows = (zones.data ?? []) as RadarZone[];
  const zoneName = new Map(zoneRows.map((z) => [z.id, z.who]));
  return {
    settings: s
      ? { enabled: s.enabled, perDay: s.per_day, location: s.location, status: s.status, detail: s.status_detail ?? {}, edited: s.zones_edited_at !== null }
      : DEFAULT_SETTINGS,
    zones: zoneRows,
    people: ((people.data ?? []) as PersonRow[]).map((p) => ({
      id: p.id, name: p.name, site: p.site, sourceUrl: p.source_url, signal: p.signal, personName: p.person_name, email: p.email,
      label: p.email_label, emailSource: p.email_source, state: p.state, dropReason: p.drop_reason,
      zone: p.zone_id ? (zoneName.get(p.zone_id) ?? null) : null, createdAt: p.created_at,
    })),
    waiting: waiting.count ?? 0,
    reading: (reading.data ?? []).length > 0,
    hasSite: typeof onboard.data?.input?.site === "string" && onboard.data.input.site.trim().length > 0,
  };
}
