/**
 * An `approvals` row → the `ApprovalCard` contract. Built from the row's snapshot only: the card shows exactly
 * what the founder approves (the snapshot the hash covers), never a newer version of the source row.
 *
 * Pure (no server-only): `screens.check.ts` runs it on sample rows.
 */

import { INGREDIENT_KINDS } from "@/lib/cmo/ingredients";
import { formatOf } from "@/lib/cmo/writer/formats";
import { HOOKS_PER_POST, hookNamed } from "@/lib/cmo/writer/hooks";
import { profileIdOf, profileOf } from "../cmo/platforms";
import { REACH_LEVELS, ReachCheckSchema, reachReason } from "../cmo/reach";
import { PLATFORM_LABEL as SALES_LABEL, SALES_PLATFORMS } from "../cmo/social/conversations";

import {
  FinishedVideoSnapshotSchema,
  PriceSnapshotSchema,
  ScheduleSnapshotSchema,
  ScriptSnapshotSchema,
  ShortsBatchSnapshotSchema,
  type ApprovalCard,
  type Caption,
  type CardKind,
} from "./approval-card";
import { matchLabel } from "../cmo/match";
import { salesNeeds, salesRuleKind, type Department, type ScorePart } from "./common";

/** "2026-11-16" → "16 Nov": a week's Monday as people read it on a card (E2E 2026-11-22). */
function weekLabel(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** The columns of `approvals` the app reads (RLS: the founder's own). */
export const APPROVAL_COLUMNS =
  "id, kind, department, ref_kind, ref_id, status, snapshot, content_hash, price_credits, post_at, account, expires_at, created_at, decided_at, decided_via, auto_at";

export type ApprovalRow = {
  id: string;
  kind: CardKind;
  department: Department;
  ref_kind: "content_item" | "opportunity" | "goal" | "correction" | "studio_step" | "editor_project" | "short_batch" | "schedule_slot" | "work_order";
  ref_id: string;
  status: ApprovalCard["status"];
  snapshot: Record<string, unknown>;
  content_hash: string;
  price_credits: number | null;
  post_at: string | null;
  account: string | null;
  expires_at: string | null;
  created_at: string;
  decided_at: string | null;
  decided_via: ApprovalCard["decidedVia"];
  /** Autopilot: when an untouched post card is approved for the founder; absent on rows read before it existed. */
  auto_at?: string | null;
};

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Supabase returns `timestamptz` as `2026-10-29T03:42:00.123+00:00`; the contract wants a valid ISO offset. */
const ts = (v: string | null): string | null => (v ? new Date(v).toISOString() : null);

function firstSentence(text: string): { head: string; rest: string } {
  const m = /^(.+?[.!?])(\s+|$)/.exec(text);
  if (!m || m[1]!.length > 200) return { head: clip(text, 200), rest: "" };
  return { head: m[1]!, rest: text.slice(m[0].length).trim() };
}

type Built = Pick<ApprovalCard, "title" | "summary" | "meta" | "body">;

type PostBody = Extract<ApprovalCard["body"], { kind: "post" }>;

/** A post card's time as SQL snapshots it (`post_proposal_snapshot`); anything malformed means no time on the card. */
function proposedOf(v: unknown): Pick<PostBody, "proposed"> {
  if (!v || typeof v !== "object") return {};
  const p = v as Record<string, unknown>;
  const platform = p.platform === "x" || p.platform === "threads" || p.platform === "linkedin" || p.platform === "facebook" ? p.platform : null;
  const mode = p.mode === "publish" || p.mode === "intent" ? p.mode : null;
  if (!platform || !mode || typeof p.at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(p.at)) return {};
  return {
    proposed: {
      platform,
      at: new Date(p.at).toISOString(),
      mode,
      accountId: mode === "publish" && typeof p.account_id === "string" ? p.account_id : null,
      handle: typeof p.handle === "string" ? clip(p.handle, 100) : null,
      // The founder's timezone is added on the server (`schedule-enrich.ts`); it is not part of what the card approves.
      timezone: "UTC",
    },
  };
}

const PLATFORM_NAME = { x: "X", threads: "Threads", linkedin: "LinkedIn", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube", instagram: "Instagram" } as const;

type CaptionRow = { caption_id: string; clip_id: string; profile: string; text: string; title: string | null };

/** The captions of one edit, in `platforms.json` order (the snapshot orders them the same way). */
function captionsOf(rows: CaptionRow[] | undefined, clipId: string | null): Caption[] {
  if (!rows || !clipId) return [];
  return rows.filter((c) => c.clip_id === clipId).map((c) => ({ id: c.caption_id, profile: c.profile, text: c.text, title: c.title }));
}

/** The post's X News story from its snapshot (Part B7); a malformed one is left off, never failing the card. */
function newsOf(raw: unknown): { news?: NonNullable<PostBody["news"]> } {
  const n = raw as { name?: unknown; url?: unknown; why?: unknown } | null | undefined;
  const name = clip(str(n?.name), 120);
  if (!name) return {};
  const url = str(n?.url);
  return { news: { name, url: /^https:\/\/x\.com\/i\/status\/[0-9]{1,19}$/.test(url) ? url : "", why: clip(str(n?.why), 200) } };
}

/** Where the post's idea comes from (2026-12-23); absent on a post written before the week's schedule. */
function fromOf(raw: unknown): { from?: NonNullable<PostBody["from"]> } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const f = raw as { topic?: unknown; kind?: unknown; url?: unknown };
  const url = str(f.url);
  return {
    from: {
      topic: clip(str(f.topic), 200) || null,
      kind: INGREDIENT_KINDS.find((k) => k === f.kind) ?? null,
      url: /^https:\/\/(www\.|old\.)?(reddit|youtube)\.com\//.test(url) ? url : "",
    },
  };
}

/** Each version's opening by its short name ("Belief correction"); absent on a card written before 2026-12-22. */
function openingsOf(raw: unknown, count: number): string[] | undefined {
  if (!Array.isArray(raw) || !raw.length) return undefined;
  return Array.from({ length: count }, (_, i) => {
    if (raw[i] === "") return "As written";
    const hook = typeof raw[i] === "string" ? hookNamed(raw[i]) : null;
    return hook && hook.name !== hook.pattern ? hook.name.charAt(0) + hook.name.slice(1).toLowerCase() : "";
  });
}

function build(row: ApprovalRow): Built | null {
  const s = row.snapshot;
  switch (row.kind) {
    case "post": {
      // The calendar writes labels ("X", "LinkedIn"); a label without a post profile was planned for X, as SQL's
      // `cmo_decide_post` decides it (every post before P3 was for X).
      const named = profileOf(profileIdOf(str(s.platform)) ?? "x");
      const profile = named && named.kind === "post" ? named : profileOf("x");
      // A post profile always names its platform; only `core` does not (`PlatformProfileSchema`).
      if (!profile?.platform) return null;
      const platform = profile.platform;
      const text = str(s.text);
      // Clipped to the contract: one long version or rationale must not fail the card (and with it the whole queue).
      const versions = [text, ...strings(s.alternates)].filter(Boolean).slice(0, HOOKS_PER_POST).map((v) => clip(v, 4000));
      const openings = openingsOf(s.hooks, versions.length);
      const format = formatOf(s.format)?.name;
      // An X thread (P6 W4): SQL emits it only when it is valid (5 to 8 posts, the first being `text`).
      const thread = strings(s.thread);
      const { head, rest } = firstSentence(text);
      const timed = proposedOf(s.proposed);
      // Reddit's title and its warning (2026-12-17, revised 2026-12-18). SQL carries them only for a Reddit draft
      // (`reddit_post_snapshot`), so every other card reads exactly as it did.
      const redditTitle = clip(str(s.title), 300);
      const noAi = s.no_ai === true;
      return {
        // On Reddit the title IS the post as far as the feed is concerned, so it is the line the queue collapses to.
        title: redditTitle || head || clip(str(s.idea), 200),
        summary: clip(rest || str(s.rationale) || text, 400),
        meta: `${versions.length} ${openings ? (versions.length === 1 ? "first line" : "first lines") : versions.length === 1 ? "version" : "versions"} · ${profile.label} · ${
          timed.proposed?.mode === "publish" ? "goes out from your account at its time" : "you post it on your account"
        }`,
        body: {
          kind: "post",
          platforms: [
            {
              platform,
              versions: versions.length ? versions : [str(s.idea)],
              limit: profile.limit,
              visibleBeforeMore: profile.visibleBeforeMore,
              ...(thread.length >= 5 && thread.length <= 8 && thread[0] === text && thread.every((t) => t.length <= 280) ? { thread } : {}),
              ...(redditTitle ? { title: redditTitle } : {}),
              ...(noAi ? { noAi: true } : {}),
            },
          ],
          checks: [],
          ...(format ? { format } : {}),
          ...(openings ? { openings } : {}),
          why: clip(str(s.rationale), 200) || null,
          ...timed,
          ...(row.ref_kind === "content_item" ? { itemId: row.ref_id } : {}),
          ...(strings(s.photos).length ? { photos: strings(s.photos).slice(0, 4) } : {}),
          ...newsOf(s.news),
          ...fromOf(s.from),
        },
      };
    }
    case "reply": {
      const parts = (Array.isArray(s.score_parts) ? s.score_parts : []) as Partial<ScorePart & { evidence: string }>[];
      const valid = parts.filter((p) => typeof p.label === "string" && typeof p.score === "number" && typeof p.max === "number" && p.max > 0);
      const quotes = valid.filter((p) => typeof p.evidence === "string" && p.evidence).map((p) => ({ text: clip(p.evidence!, 400), from: p.label!.toLowerCase() }));
      const platform = SALES_PLATFORMS.find((p) => p === s.platform) ?? "reddit";
      const community = clip(str(s.community) || SALES_LABEL[platform], 80);
      const score = typeof s.score === "number" ? Math.min(100, Math.max(0, Math.round(s.score))) : 0;
      return {
        // The card's head already names the platform and community: the title is the thread's own.
        title: clip(`“${str(s.title).replace(/^[\s"“”]+|[\s"“”]+$/g, "")}”`, 300),
        summary: clip(`${quotes[0] ? `“${quotes[0].text.replace(/^[\s"“”]+|[\s"“”]+$/g, "")}” ` : ""}${str(s.reply).trim() ? "A reply is drafted for you to edit and post." : "Reply not written yet."}`, 400),
        meta: `${matchLabel(score)} · you post it yourself`,
        body: {
          kind: "reply",
          community,
          threadTitle: clip(str(s.title), 300),
          threadUrl: str(s.url),
          score,
          parts: valid.map((p) => ({ label: p.label!, score: p.score!, max: p.max! })),
          quotes,
          draft: clip(str(s.reply), 10000),
          rules: "you post it yourself",
          ...(platform !== "reddit" ? { platform } : {}),
          // Cards raised before P5 have no rule; a skipped thread has no card.
          ...(typeof s.rule === "string" && s.rule !== "skip"
            ? {
                rule: {
                  kind: salesRuleKind(s.rule),
                  text: clip(str(s.rule_why), 200),
                  ...(salesNeeds(s.min_karma, s.min_account_age_days) ? { needs: salesNeeds(s.min_karma, s.min_account_age_days) } : {}),
                },
              }
            : {}),
        },
      };
    }
    case "goal": {
      const metric = str(s.metric);
      if (metric !== "posts" && metric !== "replies" && metric !== "views") return null;
      const target = typeof s.target === "number" ? s.target : 1;
      return {
        title: clip(str(s.goal), 300),
        summary: `Goal for the week of ${weekLabel(str(s.week))}: ${target} ${metric}. Approving it lets the plan aim at it.`,
        meta: `Week of ${weekLabel(str(s.week))}`,
        body: { kind: "goal", goalId: row.ref_id, week: str(s.week), goal: clip(str(s.goal), 200), metric, target, plan: [], budgetCredits: null },
      };
    }
    case "plan": {
      // cmo-review B2.1: the week's calendar items, as SQL's `plan_snapshot` wrote them.
      const raw = (Array.isArray(s.items) ? s.items : []) as Record<string, unknown>[];
      const items = raw
        .map((i) => ({
          itemId: str(i.item_id),
          department: (i.department === "sales" || i.department === "video" ? i.department : "post") as "post" | "sales" | "video",
          platform: clip(str(i.platform), 20),
          day: str(i.day),
          idea: clip(str(i.idea), 300),
          reason: clip(str(i.reason), 300),
        }))
        .filter((i) => i.itemId && /^\d{4}-\d{2}-\d{2}$/.test(i.day))
        .slice(0, 30);
      if (!items.length || !/^\d{4}-\d{2}-\d{2}$/.test(str(s.week))) return null;
      const goal = str(s.goal) ? clip(str(s.goal), 200) : null;
      const count = (d: string) => items.filter((i) => i.department === d).length;
      const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
      const parts = [count("post") && n(count("post"), "post", "posts"), count("video") && `${count("video")} for Studio`, count("sales") && n(count("sales"), "reply", "replies")].filter(Boolean);
      return {
        title: clip(`Week of ${weekLabel(str(s.week))}: ${parts.join(", ")}`, 300),
        summary: "Untick what you do not want this week; the rest goes ahead. Each post, reply and paid step still asks you on its own card.",
        meta: goal ? clip(`Goal: ${goal}`, 200) : "No goal approved for this week",
        body: { kind: "plan", week: str(s.week), goal, items },
      };
    }
    case "correction": {
      const edits = (Array.isArray(s.source_edits) ? s.source_edits : []) as { before?: unknown; after?: unknown }[];
      const examples = edits
        .filter((e) => typeof e.before === "string" && typeof e.after === "string")
        .map((e) => ({ before: clip(e.before as string, 300), after: clip(e.after as string, 300) }));
      const times = typeof s.times === "number" && Number.isInteger(s.times) && s.times >= 0 ? s.times : examples.length;
      return {
        title: clip(`“${str(s.rule)}”`, 300),
        summary: times ? `Learned from ${times} of your edits.` : "Learned from your edits and skip reasons.",
        meta: "Keep it and every draft follows it",
        // The card shows two examples; the rule itself says what repeats.
        body: { kind: "correction", correctionId: row.ref_id, rule: str(s.rule), editMode: str(s.edit_mode) || null, times, examples: examples.slice(0, 2) },
      };
    }
    // Studio (P2): the snapshot holds paths, never URLs; the screen loader signs them (`signStudioCard`), so a card built
    // here shows no pictures yet. A snapshot that does not parse is not shown rather than shown wrong.
    case "script": {
      const parsed = ScriptSnapshotSchema.safeParse(s);
      if (!parsed.success || parsed.data.beats.length === 0) return null;
      const v = parsed.data;
      // A script the founder recorded themselves (video briefs, removed in wave 4b): an old card is not shown.
      if (v.tool === "script_item") return null;
      return {
        title: clip(`Script for “${v.title}” · ${v.beats.length} ${v.beats.length === 1 ? "beat" : "beats"}`, 300),
        summary: "Approve the words and pictures; the whole video (keyframes, shots, voice-over, music) is made at the price below.",
        meta: "Nothing spent until you approve",
        body: { kind: "script", stepId: v.step_id, seconds: v.seconds, aspect: v.aspect, beats: v.beats, nextPriceCredits: v.price_credits },
      };
    }
    case "price": {
      const parsed = PriceSnapshotSchema.safeParse(s);
      if (!parsed.success || parsed.data.seconds === null) return null;
      const v = parsed.data;
      const shots = v.shots === 1 ? "1 shot" : `${v.shots} shots`;
      return {
        title: clip(`${v.title} · ${Math.round(v.seconds!)} s`, 300),
        summary: clip(`${v.what || shots}.${v.wait_minutes ? ` Ready in about ${v.wait_minutes} minutes.` : ""}`, 400),
        // A keyframe is redone in the editor now (`redo_keyframe`), not from the card (S2 review, 2026-11-08).
        meta: v.keyframes.length ? "Redo a keyframe in the editor after you approve · credits held until the video is done" : "Credits held until the video is done",
        body: {
          kind: "price",
          stepId: v.step_id,
          what: v.what,
          keyframes: v.keyframes.map((k) => ({ index: k.index, label: k.words, thumbUrl: null, garbled: k.garbled, credits: k.credits })),
          shots: v.shots,
          seconds: v.seconds!,
          readyInMinutes: v.wait_minutes,
        },
      };
    }
    case "finished_video": {
      const parsed = FinishedVideoSnapshotSchema.safeParse(s);
      if (!parsed.success || parsed.data.seconds === null) return null;
      const v = parsed.data;
      return {
        title: clip(`“${v.title || "Your video"}” is rendered · ${Math.floor(v.seconds! / 60)}:${String(Math.round(v.seconds!) % 60).padStart(2, "0")}`, 300),
        summary: "Approving marks it finished: shorts can be cut from it.",
        meta: "Open it in the editor to tweak first",
        body: {
          kind: "finished_video",
          clipId: v.clip_id,
          documentHash: v.document_hash,
          seconds: v.seconds!,
          previewUrl: null,
          frameAt: Math.min(2, v.seconds! / 2),
          captions: captionsOf(v.captions, v.clip_id),
          ...(v.look?.note ? { lookNote: v.look.note } : {}),
        },
      };
    }
    case "shorts_batch": {
      const parsed = ShortsBatchSnapshotSchema.safeParse(s);
      if (!parsed.success || parsed.data.shorts.length === 0) return null;
      const v = parsed.data;
      return {
        title: clip(`${v.shorts.length} ${v.shorts.length === 1 ? "short" : "shorts"} from “${v.title || "your video"}”`, 300),
        summary: clip(`Hooks: ${v.shorts.map((x) => x.hook).join(" · ")}.`, 400),
        meta: "Cut from a finished edit · no generation credits",
        body: {
          kind: "shorts_batch",
          batchId: v.batch_id,
          parentClipId: v.parent_clip_id,
          source: v.title,
          shorts: v.shorts.map((x) => ({
            shortClipId: x.short_clip_id,
            start: x.start,
            end: x.end,
            hook: x.hook,
            reason: x.reason,
            previewUrl: null,
            captions: captionsOf(v.captions, x.short_clip_id),
          })),
          ...(v.look?.note ? { lookNote: v.look.note } : {}),
        },
      };
    }
    case "schedule": {
      const parsed = ScheduleSnapshotSchema.safeParse(s);
      if (!parsed.success) return null;
      const v = parsed.data;
      const where = PLATFORM_NAME[v.platform];
      const what =
        v.deliverable_kind === "post"
          ? firstSentence(v.text ?? "").head || "Your post"
          : v.title || firstSentence(v.text ?? "").head || "Your short";
      return {
        title: clip(`${what} · ${where}${v.handle ? ` ${v.handle}` : ""}`, 300),
        summary: v.last_error
          ? `It did not go out: ${v.last_error}`
          : v.mode === "publish"
            ? "You approve when it posts: at this time, on your account. Changing the time or account asks you again."
            : `No ${where} account connected: at this time you copy it and post it yourself.`,
        meta: v.mode === "publish" ? `Posts from ${v.handle ?? where}` : "Copy and open",
        body: {
          kind: "schedule",
          slotId: v.slot_id,
          what: clip(what, 200),
          // Handles are up to 100 characters; the card's contract allows 80, and one bad card would empty the queue.
          where: { platform: v.platform, handle: clip(v.handle ?? "", 80) },
          accountId: v.account_id,
          avatarUrl: null,
          mode: v.mode,
          at: new Date(v.publish_at).toISOString(),
          // The founder's timezone, the avatar, the video and TikTok's creator info are added on the server
          // (`schedule-enrich.ts`): none of them is part of what the card approves.
          timezone: "UTC",
          why: null,
          preview: { text: v.text, title: v.title, videoUrl: null, ...(v.photos?.length ? { photos: v.photos } : {}) },
          options: v.options,
          tiktok: null,
          lastError: v.last_error,
          // Read from the slot on the server (`schedule-enrich.ts`): a missed card and a failed one share a snapshot
          // shape, so nothing is guessed here. Every route and loader that builds cards enriches them.
          state: "waiting",
          publishedUrl: null,
        },
      };
    }
    default:
      // Slideshow cards arrive with their phase; until then a row of that kind is not shown.
      return null;
  }
}

export function approvalToCard(row: ApprovalRow, now = new Date()): ApprovalCard | null {
  const built = build(row);
  if (!built) return null;
  const expired = row.status === "expired" || (row.status === "waiting" && row.expires_at !== null && new Date(row.expires_at) <= now);
  const elsewhere = row.status !== "waiting" && !expired && row.decided_via !== null && row.decided_via !== "app";
  return {
    id: row.id,
    kind: row.kind,
    department: row.department,
    status: row.status,
    ...built,
    priceCredits: row.price_credits,
    postAt: ts(row.post_at),
    account: built.body.kind === "schedule" ? built.body.where : null,
    raisedAt: ts(row.created_at)!,
    expiresAt: ts(row.expires_at),
    decidedAt: ts(row.decided_at),
    decidedVia: row.decided_via,
    autoAt: row.status === "waiting" ? ts(row.auto_at ?? null) : null,
    contentHash: row.content_hash,
    problem: expired
      ? { kind: "expired", text: "This card expired. A new one will ask again." }
      : elsewhere
        ? { kind: "decided_elsewhere", text: row.decided_via === "auto" ? "It went out without asking: nobody changed it in its review window." : row.decided_via === "mcp" ? "You decided this through your Claude." : "You decided this on another device." }
        : null,
  };
}

/** The columns of `opportunities` a reply card's reach is read from (RLS: the founder's own). */
export const REACH_COLUMNS = "id, reach_level, reach";
export type ReachRow = { id: string; reach_level: string | null; reach: unknown };

/**
 * Wave 4 B3: a reply card carries its person's reach level and one line, like Sales. `approvals` are the rows the
 * cards were built from (a card points at its opportunity through its row); `reach` are those opportunities. A card
 * whose opportunity is missing keeps no reach rather than a guessed one; a check that does not parse still shows the
 * level with the plain line.
 */
export function withReach(cards: ApprovalCard[], approvals: Pick<ApprovalRow, "id" | "ref_kind" | "ref_id">[], reach: ReachRow[]): ApprovalCard[] {
  const opportunityOf = new Map(approvals.filter((a) => a.ref_kind === "opportunity").map((a) => [a.id, a.ref_id]));
  const byId = new Map(reach.map((r) => [r.id, r]));
  return cards.map((card) => {
    if (card.body.kind !== "reply") return card;
    const row = byId.get(opportunityOf.get(card.id) ?? "");
    if (!row) return card;
    // Never checked (the scan's reach step has not run or failed): the column's default is not a verdict, so the card
    // shows no level, as Sales shows none for that person.
    // (`reach_level` 'reply_first' with `reach` '{}', the columns' defaults). A check saved but not readable still
    // shows its level with the plain line.
    const unchecked = row.reach_level === "reply_first" && (row.reach == null || (typeof row.reach === "object" && !Array.isArray(row.reach) && Object.keys(row.reach).length === 0));
    const level = REACH_LEVELS.find((l) => l === row.reach_level);
    if (!level || unchecked) return card;
    const check = ReachCheckSchema.safeParse(row.reach).data ?? null;
    const reason = clip(reachReason(level, check), 200);
    return { ...card, body: { ...card.body, reach: { level, reason } } };
  });
}

/** The opportunities the reply cards among `approvals` point at: what `withReach` needs read. */
export function replyOpportunityIds(approvals: Pick<ApprovalRow, "kind" | "ref_kind" | "ref_id">[]): string[] {
  return [...new Set(approvals.filter((a) => a.kind === "reply" && a.ref_kind === "opportunity").map((a) => a.ref_id))];
}
