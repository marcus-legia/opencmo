import "server-only";

import { ApiError } from "@/lib/api/errors";
import type { SupabaseClient } from "@/lib/api/handler";
import { servicesOf } from "@/lib/cmo/services";

import { readSending } from "./health";
import { readMoney, readNumbers } from "./numbers";
import type { Conversation, ConversationState } from "./replies";
import {
  DEFAULT_SETTINGS,
  isUnconfirmed,
  type NotFitReason,
  type RadarPerson,
  type RadarPlace,
  type RadarSettings,
  type RadarView,
  type RadarZone,
} from "./view";

/** People read for the Drafts tab, newest first; the filters work on these (spec 03). Everyone written to is read on
 * their own for the Replies tab (spec 06), so weeks of sending never push the people still waiting off the list. */
const PEOPLE_SHOWN = 500;
const CONVERSATIONS_SHOWN = 200;
const DRAFT_STATES: RadarPerson["state"][] = [
  "unchecked",
  "waiting",
  "set_aside",
  "dropped",
  "skipped",
  "not_fit",
];
const CONVERSATION_STATES: ConversationState[] = [
  "sent",
  "replied",
  "not_now",
  "won",
  "declined",
  "bounced",
  "done",
];

type SettingsRow = {
  enabled: boolean;
  per_day: number;
  location: string | null;
  status: RadarSettings["status"];
  status_detail: RadarSettings["detail"] | null;
  zones_edited_at: string | null;
  signature: string | null;
  postal_address: string | null;
  reply_alerts: boolean;
  scope: string[] | null;
};
type ZoneRow = Omit<RadarZone, "scope"> & { scope: string[] | null };
type PlaceRow = {
  id: string;
  name: string;
  level: RadarPlace["level"];
  country: string;
  parent: string | null;
};

/**
 * Names for place ids, as the picker shows them: "Austin, Texas", "England, United Kingdom", "United States". Ids
 * that are gone (none should be) are dropped.
 */
export async function placeLabels(
  supabase: SupabaseClient,
  ids: string[],
): Promise<Map<string, RadarPlace>> {
  const out = new Map<string, RadarPlace>();
  const want = [...new Set(ids)].slice(0, 200);
  if (want.length === 0) return out;
  const rows = await supabase
    .from("geo_places")
    .select("id, name, level, country, parent")
    .in("id", want);
  if (rows.error)
    throw new ApiError(
      500,
      "Could not read your places. Refresh to try again.",
    );
  const places = (rows.data ?? []) as PlaceRow[];
  const parents = [
    ...new Set(places.flatMap((p) => (p.parent ? [p.parent] : []))),
  ];
  const up = parents.length
    ? await supabase
        .from("geo_places")
        .select("id, name, level, country, parent")
        .in("id", parents)
    : { data: [] as PlaceRow[], error: null };
  if (up.error)
    throw new ApiError(
      500,
      "Could not read your places. Refresh to try again.",
    );
  const name = new Map(
    ((up.data ?? []) as PlaceRow[]).map((p) => [p.id, p.name]),
  );
  for (const p of places) {
    const above = p.parent ? name.get(p.parent) : undefined;
    out.set(p.id, {
      id: p.id,
      name: p.name,
      level: p.level,
      label: above ? `${p.name}, ${above}` : p.name,
    });
  }
  return out;
}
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
  about: string | null;
  why: string | null;
  fit_reason: string | null;
};

/**
 * Sixteen reads go out at once for one page. A gateway hiccup (an error with no Postgres code, such as "An invalid
 * response was received from the upstream server", seen in e2e on 24/12) is read once more before the page says it
 * failed; a Postgres error is not, as it would only fail again.
 */
async function readTwice<T extends readonly unknown[]>(
  read: () => Promise<T>,
): Promise<T> {
  const first = await read();
  const hiccup = first.some((r) => {
    const error = (r as { error?: { code?: string } | null } | null)?.error;
    return Boolean(error) && !error!.code;
  });
  return hiccup ? read() : first;
}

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
    conversations,
    waiting,
    setAside,
    skipped,
    notFit,
    dropped,
    reading,
    drafting,
    onboard,
    mailbox,
    blocks,
    today,
    numbers30,
    numbersAll,
    firstsGoingOut,
    product,
  ] = await readTwice(() =>
    Promise.all([
      supabase
        .from("outreach_settings")
        .select(
          "enabled, per_day, location, scope, status, status_detail, zones_edited_at, signature, postal_address, reply_alerts",
        )
        .eq("user_id", userId)
        .maybeSingle<SettingsRow>(),
      supabase
        .from("outreach_zones")
        .select("id, who, why, plans, scope, enabled")
        .eq("user_id", userId)
        .order("position"),
      supabase
        .from("outreach_people")
        .select(
          "id, name, site, source_url, signal, person_name, email, email_label, email_source, state, drop_reason, not_fit_reason, backups, zone_id, created_at, draft_subject, draft_body, draft_edited_at, about, why, fit_reason",
        )
        .eq("user_id", userId)
        .in("state", DRAFT_STATES)
        .order("created_at", { ascending: false })
        .limit(PEOPLE_SHOWN),
      loadConversations(supabase, userId),
      count(["waiting", "unchecked"]),
      count(["set_aside"]),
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
        // Follow-ups are written by the same job; the Drafts tab waits for first emails only.
        .is("input->follow_ups", null)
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
      supabase.rpc("outreach_numbers", { p_days: 30 }),
      supabase.rpc("outreach_numbers", { p_days: 0 }),
      supabase
        .from("outreach_messages")
        .select("person_id, status, created_at")
        .eq("user_id", userId)
        .eq("kind", "first")
        .eq("status", "sending")
        .limit(PEOPLE_SHOWN),
      supabase
        .from("marketing_documents_latest")
        .select("body")
        .eq("user_id", userId)
        .eq("kind", "product")
        .maybeSingle<{ body: Record<string, unknown> }>(),
    ]),
  );
  for (const r of [
    settings,
    zones,
    people,
    waiting,
    setAside,
    skipped,
    notFit,
    dropped,
    reading,
    drafting,
    onboard,
    mailbox,
    blocks,
    today,
    numbers30,
    numbersAll,
    firstsGoingOut,
    product,
  ]) {
    if (r.error) {
      console.error(
        "[outreach] radar not read",
        r.error.code ?? r.error.message,
      );
      throw new ApiError(
        500,
        "Could not read your radar. Refresh to try again.",
      );
    }
  }
  const s = settings.data;
  const rawZones = (zones.data ?? []) as ZoneRow[];
  const labels = await placeLabels(supabase, [
    ...(s?.scope ?? []),
    ...rawZones.flatMap((z) => z.scope ?? []),
  ]);
  const placesOf = (ids: string[]) => ids.flatMap((id) => labels.get(id) ?? []);
  const zoneRows: RadarZone[] = rawZones.map((z) => ({
    ...z,
    plans: Array.isArray(z.plans) ? z.plans : [],
    scope: z.scope ? placesOf(z.scope) : null,
  }));
  const unconfirmed = new Set(
    (
      (firstsGoingOut.data ?? []) as {
        person_id: string;
        status: string;
        created_at: string;
      }[]
    )
      .filter((m) => isUnconfirmed(m))
      .map((m) => m.person_id),
  );
  // Demo mode: row security hides the people until the first top-up. What the free look found comes with each address
  // hidden (`outreach_demo_people`); a founder who paid reads their rows above and this finds nothing new to say.
  let rows = (people.data ?? []) as PersonRow[];
  if (rows.length === 0) {
    const { data: open } = await supabase.rpc("outreach_open");
    if (open === false) {
      const demo = await supabase.rpc("outreach_demo_people");
      if (demo.error) console.warn("[outreach] demo people not read", demo.error.message);
      rows = (demo.data ?? []) as PersonRow[];
    }
  }
  const zoneName = new Map(zoneRows.map((z) => [z.id, z.who]));
  return {
    settings: s
      ? {
          enabled: s.enabled,
          perDay: s.per_day,
          location: s.location,
          scope: placesOf(s.scope ?? []),
          status: s.status,
          detail: s.status_detail ?? {},
          edited: s.zones_edited_at !== null,
        }
      : DEFAULT_SETTINGS,
    zones: zoneRows,
    people: rows.map((p) => ({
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
      about: p.about,
      why: p.why,
      fitReason: p.fit_reason,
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
      unconfirmed: unconfirmed.has(p.id),
    })),
    waiting: waiting.count || rows.filter((p) => p.state === "waiting" || p.state === "unchecked").length,
    counts: {
      waiting: waiting.count || rows.filter((p) => p.state === "waiting" || p.state === "unchecked").length,
      set_aside: setAside.count ?? 0,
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
    postalAddress: s?.postal_address ?? null,
    replyAlerts: s?.reply_alerts ?? true,
    blocks: ((blocks.data ?? []) as { value: string }[]).map((b) => b.value),
    sending: readSending(today.data),
    conversations,
    numbers: {
      "30": readNumbers(numbers30.data),
      all: readNumbers(numbersAll.data),
    },
    hasSite:
      typeof onboard.data?.input?.site === "string" &&
      onboard.data.input.site.trim().length > 0,
    needsServices: product.data !== null && servicesOf(product.data.body).length === 0,
  };
}

type ConversationRow = {
  id: string;
  name: string;
  site: string;
  person_name: string | null;
  email: string | null;
  state: ConversationState;
  followups: number;
  next_followup_at: string | null;
  followup_draft_step: number | null;
  followup_draft: string | null;
  return_at: string | null;
  won_cents: number | null;
  won_currency: string | null;
  updated_at: string;
};
type MessageRow = {
  person_id: string;
  kind: "first" | "follow_up" | "answer";
  subject: string;
  body: string;
  status: "sending" | "sent" | "failed" | "unknown";
  thread_id: string | null;
  sent_at: string | null;
  created_at: string;
};
type ReplyRow = {
  id: string;
  person_id: string;
  from_email: string | null;
  body: string | null;
  received_at: string | null;
  answer_draft: string | null;
  answer_at: string | null;
};

/** Spec 06: everyone written to, with what was sent and their latest real reply (auto-replies left out). */
async function loadConversations(
  supabase: SupabaseClient,
  userId: string,
): Promise<Conversation[]> {
  const fail = (e?: { code?: string; message?: string } | null): never => {
    console.error("[outreach] conversations not read", e?.code ?? e?.message);
    throw new ApiError(500, "Could not read your radar. Refresh to try again.");
  };
  const { data: rows, error } = await supabase
    .from("outreach_people")
    .select(
      "id, name, site, person_name, email, state, followups, next_followup_at, followup_draft_step, followup_draft, return_at, won_cents, won_currency, updated_at",
    )
    .eq("user_id", userId)
    .in("state", CONVERSATION_STATES)
    .order("updated_at", { ascending: false })
    .limit(CONVERSATIONS_SHOWN);
  if (error) fail(error);
  const people = (rows ?? []) as ConversationRow[];
  if (people.length === 0) return [];
  const ids = people.map((p) => p.id);
  const [messages, replies, writing] = await readTwice(() =>
    Promise.all([
      supabase
        .from("outreach_messages")
        .select(
          "person_id, kind, subject, body, status, thread_id, sent_at, created_at",
        )
        .eq("user_id", userId)
        .in("person_id", ids)
        .in("status", ["sending", "sent", "unknown"])
        .order("created_at", { ascending: true })
        .limit(2000),
      supabase
        .from("outreach_inbox")
        .select("id, person_id, from_email, body, received_at, answer_draft, answer_at")
        .eq("user_id", userId)
        .in("person_id", ids)
        .eq("event", "reply")
        .eq("status", "done")
        .eq("kind", "reply")
        .order("received_at", { ascending: false })
        .limit(1000),
      supabase
        .from("cmo_runs")
        .select("input")
        .eq("user_id", userId)
        .eq("kind", "outreach_reply")
        .in("status", ["queued", "running"])
        .limit(100),
    ]),
  );
  if (messages.error || replies.error || writing.error)
    fail(messages.error ?? replies.error ?? writing.error);
  const beingAnswered = new Set(
    ((writing.data ?? []) as { input: { reply?: unknown } | null }[]).map((r) => r.input?.reply),
  );
  const byPerson = new Map<string, MessageRow[]>();
  for (const m of (messages.data ?? []) as MessageRow[]) {
    byPerson.set(m.person_id, [...(byPerson.get(m.person_id) ?? []), m]);
  }
  const latestReply = new Map<string, ReplyRow>();
  for (const r of (replies.data ?? []) as ReplyRow[]) {
    if (!latestReply.has(r.person_id)) latestReply.set(r.person_id, r);
  }
  return people.map((p) => {
    const mine = byPerson.get(p.id) ?? [];
    const first = mine.find((m) => m.kind === "first");
    const reply = latestReply.get(p.id);
    return {
      id: p.id,
      name: p.name,
      site: p.site,
      personName: p.person_name,
      email: p.email,
      state: p.state,
      followups: p.followups,
      nextFollowupAt: p.next_followup_at,
      followUpDraft: p.followup_draft_step === p.followups + 1 ? p.followup_draft : null,
      returnAt: p.return_at,
      subject: first?.subject ?? "",
      threadId: first?.thread_id ?? null,
      messages: mine.map((m) => ({
        kind: m.kind,
        body: m.body,
        at: m.created_at,
        sentAt: m.sent_at,
        sending: m.status !== "sent",
        unconfirmed: isUnconfirmed(m),
      })),
      reply: reply
        ? {
            id: reply.id,
            from: reply.from_email,
            body: reply.body ?? "",
            receivedAt: reply.received_at,
            draft:
              reply.answer_draft && reply.answer_at
                ? { body: reply.answer_draft, at: reply.answer_at }
                : null,
            writing: beingAnswered.has(reply.id),
          }
        : null,
      worth: readMoney(p.won_cents, p.won_currency),
      updatedAt: p.updated_at,
    };
  });
}
