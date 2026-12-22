import "server-only";

import { ApiError } from "@/lib/api/errors";
import type { SupabaseClient } from "@/lib/api/handler";

import {
  DEFAULT_SETTINGS,
  type NotFitReason,
  type RadarPerson,
  type RadarSettings,
  type RadarView,
  type RadarZone,
} from "./view";

/** People read for the Drafts tab, newest first; the filters work on these (spec 03). Sent people are read on their
 * own, so weeks of sending never push the people still waiting off the list (spec 05). */
const PEOPLE_SHOWN = 500;
const SENT_SHOWN = 100;

type SettingsRow = {
  enabled: boolean;
  per_day: number;
  location: string | null;
  status: RadarSettings["status"];
  status_detail: RadarSettings["detail"] | null;
  zones_edited_at: string | null;
  signature: string | null;
};
type PersonRow = {
  id: string;
  name: string;
  site: string;
  source_url: string | null;
  signal: string;
  person_name: string | null;
  email: string | null;
  email_label: RadarPerson["label"];
  email_source: string;
  state: RadarPerson["state"];
  drop_reason: string | null;
  zone_id: string | null;
  created_at: string;
  not_fit_reason: NotFitReason | null;
  backups: unknown;
  draft_subject: string | null;
  draft_body: string | null;
  draft_edited_at: string | null;
};

/** The Radar tab, read as the founder (RLS keeps every row theirs). */
export async function loadRadar(
  supabase: SupabaseClient,
  userId: string,
): Promise<RadarView> {
  const count = (states: RadarPerson["state"][]) =>
    supabase
      .from("outreach_people")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .in("state", states);
  const [
    settings,
    zones,
    people,
    sentPeople,
    waiting,
    sent,
    skipped,
    notFit,
    dropped,
    reading,
    drafting,
    onboard,
    mailbox,
    blocks,
    today,
  ] = await Promise.all([
    supabase
      .from("outreach_settings")
      .select(
        "enabled, per_day, location, status, status_detail, zones_edited_at, signature",
      )
      .eq("user_id", userId)
      .maybeSingle<SettingsRow>(),
    supabase
      .from("outreach_zones")
      .select("id, who, why, source, query, location, enabled")
      .eq("user_id", userId)
      .order("position"),
    supabase
      .from("outreach_people")
      .select(
        "id, name, site, source_url, signal, person_name, email, email_label, email_source, state, drop_reason, not_fit_reason, backups, zone_id, created_at, draft_subject, draft_body, draft_edited_at",
      )
      .eq("user_id", userId)
      .neq("state", "sent")
      .order("created_at", { ascending: false })
      .limit(PEOPLE_SHOWN),
    supabase
      .from("outreach_people")
      .select(
        "id, name, site, source_url, signal, person_name, email, email_label, email_source, state, drop_reason, not_fit_reason, backups, zone_id, created_at, draft_subject, draft_body, draft_edited_at",
      )
      .eq("user_id", userId)
      .eq("state", "sent")
      .order("created_at", { ascending: false })
      .limit(SENT_SHOWN),
    count(["waiting", "unchecked"]),
    count(["sent"]),
    count(["skipped"]),
    count(["not_fit"]),
    count(["dropped"]),
    supabase
      .from("cmo_runs")
      .select("id")
      .eq("user_id", userId)
      .eq("kind", "outreach_zones")
      .in("status", ["queued", "running"])
      .limit(1),
    supabase
      .from("cmo_runs")
      .select("id")
      .eq("user_id", userId)
      .eq("kind", "outreach_draft")
      .in("status", ["queued", "running"])
      .limit(1),
    supabase
      .from("cmo_runs")
      .select("input")
      .eq("user_id", userId)
      .eq("kind", "onboard")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle<{ input: { site?: unknown } | null }>(),
    supabase
      .from("outreach_mailboxes")
      .select("address, disconnected_at")
      .eq("user_id", userId)
      .maybeSingle<{ address: string; disconnected_at: string | null }>(),
    supabase
      .from("outreach_blocks")
      .select("value")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(500),
    supabase.rpc("outreach_send_today"),
  ]);
  for (const r of [
    settings,
    zones,
    people,
    sentPeople,
    waiting,
    sent,
    skipped,
    notFit,
    dropped,
    reading,
    drafting,
    onboard,
    mailbox,
    blocks,
    today,
  ]) {
    if (r.error)
      throw new ApiError(
        500,
        "Could not read your radar. Refresh to try again.",
      );
  }
  const s = settings.data;
  const zoneRows = (zones.data ?? []) as RadarZone[];
  const zoneName = new Map(zoneRows.map((z) => [z.id, z.who]));
  return {
    settings: s
      ? {
          enabled: s.enabled,
          perDay: s.per_day,
          location: s.location,
          status: s.status,
          detail: s.status_detail ?? {},
          edited: s.zones_edited_at !== null,
        }
      : DEFAULT_SETTINGS,
    zones: zoneRows,
    people: [
      ...((people.data ?? []) as PersonRow[]),
      ...((sentPeople.data ?? []) as PersonRow[]),
    ].map((p) => ({
      id: p.id,
      name: p.name,
      site: p.site,
      sourceUrl: p.source_url,
      signal: p.signal,
      personName: p.person_name,
      email: p.email,
      label: p.email_label,
      emailSource: p.email_source,
      state: p.state,
      dropReason: p.drop_reason,
      notFitReason: p.not_fit_reason,
      backups: Array.isArray(p.backups)
        ? p.backups.filter((e): e is string => typeof e === "string")
        : [],
      zoneId: p.zone_id,
      zone: p.zone_id ? (zoneName.get(p.zone_id) ?? null) : null,
      createdAt: p.created_at,
      draft:
        p.draft_subject && p.draft_body
          ? {
              subject: p.draft_subject,
              body: p.draft_body,
              edited: p.draft_edited_at !== null,
            }
          : null,
    })),
    waiting: waiting.count ?? 0,
    counts: {
      waiting: waiting.count ?? 0,
      sent: sent.count ?? 0,
      skipped: skipped.count ?? 0,
      not_fit: notFit.count ?? 0,
      dropped: dropped.count ?? 0,
    },
    reading: (reading.data ?? []).length > 0,
    drafting: (drafting.data ?? []).length > 0,
    mailbox: mailbox.data
      ? {
          address: mailbox.data.address,
          disconnected: mailbox.data.disconnected_at !== null,
        }
      : null,
    signature: s?.signature ?? null,
    blocks: ((blocks.data ?? []) as { value: string }[]).map((b) => b.value),
    sending: {
      sent: Number((today.data as { sent?: unknown } | null)?.sent ?? 0),
      cap: Number((today.data as { cap?: unknown } | null)?.cap ?? 0),
    },
    hasSite:
      typeof onboard.data?.input?.site === "string" &&
      onboard.data.input.site.trim().length > 0,
  };
}
