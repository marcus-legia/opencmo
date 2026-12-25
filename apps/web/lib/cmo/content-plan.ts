/**
 * The content plan's text: the template onboarding writes it from, and its parts as Post > What to write and Context show
 * them (owner, 2026-12-25). It stays one text, which every agent reads as it is. A change on the page replaces its own
 * lines and leaves the others where they are, so nothing the founder wrote is lost. Pure, so the browser uses it too.
 */

import { dayAsks } from "./day-asks";
import { clampDocument } from "./documents";

/**
 * The first content plan (owner, 2026-11-27; full template 2026-11-30): written by code from the topics and rhythm the
 * onboarding made, never by the model reading the website, so it holds only what the founder will see in the other
 * fields. It follows the owner's own plan: the weekly mix, voice, hook and what never to write. It says the mix, not how
 * many posts a day: the count is the posting plan's number (decision 2), and a number here would go stale the day they
 * change it. It named X News posts until 2026-12-22, when the owner dropped them.
 */
export type PlanFields = {
  topics?: string[];
  rhythm?: string;
  pillars?: readonly { name?: string; promise?: string; proof?: string; product?: string }[];
};

export function firstContentPlan(postPlan: PlanFields): string {
  return contentPlanWith(postPlan, HOOK, NEVER, "scheduled");
}

/** As onboarding wrote it on 2026-12-22 and 23, with posts from what a Sales scan found. */
export function firstContentPlan20261223(postPlan: PlanFields): string {
  return contentPlanWith(postPlan, HOOK, NEVER, "any business");
}

/** The first content plan as onboarding wrote it on 2026-12-22, before the owner opened Ferreto to every trade. */
export function firstContentPlan20261222(postPlan: PlanFields): string {
  return contentPlanWith(postPlan, HOOK, NEVER, "founders");
}

/** The first content plan as onboarding wrote it from 2026-12-12 to 2026-12-22 (with X News posts). */
export function firstContentPlan20261212(postPlan: PlanFields): string {
  return contentPlanWith(postPlan, HOOK, NEVER);
}

/**
 * The first line as the plan asks for it (2026-12-01): the plainest true thing. "A sharp claim" pulled the writer
 * toward the growth-account openers the no-ai-slop guide refuses, so it is gone; the line keeps the owner's label.
 */
const HOOK = "Hook: the first line carries the most specific thing the post has — a number, a name, a moment, or something to go and do — and the post delivers it. A first line that states a general truth is the one people scroll past, however true it is. No stock formulas, no hype words, no clickbait.";
/** The hook line as the plan asked for it from 2026-12-01 to 2026-12-12: "the plainest true thing", which with material from a website came back as a general truth every time. */
const HOOK_2026_12_01 = "Hook: the first line says the plainest true thing: a concrete number from the story or thread, or a cost the reader recognizes. The post delivers what the first line says. No stock formulas, no hype words, no clickbait.";
const HOOK_2026_11_30 = "Hook: the first line is a specific, sharp claim, a concrete number from the story or thread, or a cost the reader recognizes. The post delivers what the first line promises. No stock formulas, no hype words, no clickbait.";

/** The first content plan as onboarding wrote it from 2026-11-30 to 2026-12-01, so re-onboarding still knows it was never edited. */
export function firstContentPlan20261130(postPlan: PlanFields): string {
  return contentPlanWith(postPlan, HOOK_2026_11_30, NEVER_2026_12_01);
}

/**
 * The "Never" line as written until 2026-12-08. It forbade steps and lists, which turned out to rule out three
 * of the hook shapes measured in `writer/hooks.ts` (named deliverable, counted set, one instruction) and the
 * step and list post shapes with them. The code gate never refused lists: `slop.ts` excludes `LIST_ITEM` lines
 * from both `lineSpam` and `fragmentStack`, so this one prompt line was the whole block.
 */
const NEVER_2026_12_01 = "Never: how-to steps or step-by-step lessons, pitching the product in a community that bans self-promotion, saying anything is automated, invented numbers or customers.";
const NEVER = "Never: pitching the product in a community that bans self-promotion, saying anything is automated, invented numbers or customers, or promising something in the first line that the post does not hand over.";

/** The first content plan as onboarding wrote it from 2026-12-01 to 2026-12-08 (the old "Never" line). */
export function firstContentPlan20261201(postPlan: PlanFields): string {
  return contentPlanWith(postPlan, HOOK_2026_12_01, NEVER_2026_12_01);
}

/** The first content plan as onboarding wrote it from 2026-12-08 to 2026-12-12 (the old "Hook" line). */
export function firstContentPlan20261208(postPlan: PlanFields): string {
  return contentPlanWith(postPlan, HOOK_2026_12_01, NEVER);
}

/**
 * The weekly mix. With content pillars (2026-12-09) most of the week is pillar posts: the founder's own material, which
 * is the only kind that is always there, and the only one that can teach something. Without pillars this is the mix as
 * it was written until then, unchanged — so a founder who never had pillars keeps the plan they read, and
 * `keepFounderContentPlan` can still tell an untouched plan from one they edited.
 */
function contentPlanWith(postPlan: PlanFields, hook: string, never: string, written: "with news" | "founders" | "any business" | "scheduled" = "with news"): string {
  const withNews = written === "with news";
  const anyBusiness = written === "any business" || written === "scheduled";
  const topics = (postPlan.topics ?? []).map((t) => t.trim()).filter(Boolean);
  const rhythm = postPlan.rhythm?.trim();
  const pillars = namedPillars(postPlan);
  // Kept for the older plans only, so an untouched one is still recognised; no post rides the news since 2026-12-22.
  const news =
    "- X News posts. On news days, the first post opens from a fresh story on that day's X News about AI, SaaS or B2B. Share what happened and our view on it, as a founder talking to other founders. Never reuse a story already posted this week. If no story fits honestly, write a conversation post instead.";
  // The mix the week's schedule follows (`week-schedule.ts`, 2026-12-23).
  const mix = written === "scheduled"
    ? [
        `- Four posts in five each teach one idea from my Library, ${pillars.length ? "shared evenly over my pillars below" : "on one of the subjects below"}: say the thing plainly, then what the reader can do with it. Never the same idea twice in a week.`,
        "- One post in five is about the business: what we do and how, from our website.",
      ]
    : pillars.length
    ? [
        "- Pillar posts, most of the week. Each one takes a single piece of evidence from one of my pillars below and teaches it: say the thing plainly, then what the reader can do with it. Never the same piece of evidence twice in a week.",
        ...(withNews ? [news] : []),
        "- Conversation posts, when a Sales scan has found something. Each takes one problem people raised in the threads. Share how they are handling it, with a detail from the thread, then what we think of that approach and why.",
        `- Product posts, at most one in ten: something we ${anyBusiness ? "did or learned in our work" : "shipped or learned building the product"}, tied to a pillar below.`,
      ]
    : [
        ...(withNews ? [news] : []),
        "- Conversation posts. Each takes one problem people raised in the threads my Sales scans found this week. Share how they are handling it, with a detail from the thread, then what we think of that approach and why.",
        `- Product posts, at most one a week: something we ${anyBusiness ? "did or learned in our work" : "shipped or learned building the product"}, tied to a problem above.`,
      ];
  const about = pillars.length
    ? [
        "My pillars (the evidence for each one is in the Post plan, and a post may state those lines as fact):",
        ...pillars.map(pillarLine),
      ]
    : ["Write about:", ...(topics.length ? topics.map((t) => `- ${t}`) : ["- What my product does and who it helps"])];
  return [
    "Language: English.",
    "",
    "Weekly mix (how many posts a day is set on Post > Plan):",
    ...mix,
    "",
    ...about,
    ...(rhythm ? ["", `Rhythm: ${rhythm}`] : []),
    "",
    `Voice: plain, direct, written ${anyBusiness ? "for the people who buy from us, not for others in our trade" : "by a founder for founders"}. State a view and back it with a fact${withNews ? " from the story or the thread" : ""}. It is fine to disagree with ${withNews ? "a story or with " : ""}a common approach.`,
    "",
    hook,
    "",
    never,
  ].join("\n");
}

const TEMPLATES = [firstContentPlan, firstContentPlan20261223, firstContentPlan20261222, firstContentPlan20261212, firstContentPlan20261208, firstContentPlan20261201, firstContentPlan20261130, legacyFirstContentPlan];

/** The content plan is still one that onboarding wrote, from any of its templates: the founder never changed it. */
export function untouchedContentPlan(plan: string, postPlan: PlanFields): boolean {
  return TEMPLATES.some((write) => plan.trim() === write(postPlan).trim());
}

/** A pillar as the templates list it, also one renamed since. */
const PILLAR_LINE = /^- .+ \((?:measured|observed|reasoned)(?:, the product pillar)?\)$/;

/** Whether a line is the template's, which stays ours when the founder changes another one. */
function templateLines(postPlan: PlanFields): (line: string) => boolean {
  const ours = new Set(TEMPLATES.flatMap((write) => [...write(postPlan).split("\n"), ...write({ ...postPlan, pillars: [] }).split("\n")]).map((line) => line.trim()));
  return (line) => ours.has(line) || line === OWN_RULES || PILLAR_LINE.test(line);
}

/** Says how to write, not what about. */
const HOW_LINE = /^(?:Language|Voice|Never|Hook):/;

/** The lines of the content plan the founder wrote that a post can be about. */
export function founderPlanLines(plan: string, postPlan: PlanFields): string[] {
  const ours = templateLines(postPlan);
  return plan.split("\n").map((line) => line.trim()).filter((line) => line && !ours(line) && !HOW_LINE.test(line));
}

const pillarLine = (p: { name: string; promise: string; proof: string; product: boolean }) => `- ${p.name}${p.promise ? ` — ${p.promise}` : ""} (${p.proof}${p.product ? ", the product pillar" : ""})`;
const namedPillars = (postPlan: PlanFields) =>
  (postPlan.pillars ?? []).flatMap((p) => {
    const name = p?.name?.trim();
    return name ? [{ name, promise: p.promise?.trim() ?? "", proof: p.proof?.trim() ?? "reasoned", product: p.product === "product" }] : [];
  });

/** A plan the founder changed, with its list of pillars brought up to date: the lines we wrote for them, and no other. */
export function renamePillars(plan: string, before: PlanFields, after: PlanFields): string {
  const old = new Set(namedPillars(before).map(pillarLine));
  const now = namedPillars(after).map(pillarLine);
  const lines = plan.split("\n");
  const at = lines.findIndex((line) => old.has(line.trim()));
  if (at < 0 || !now.length) return plan;
  return lines.flatMap((line, i) => (i === at ? now : old.has(line.trim()) ? [] : [line])).join("\n");
}

/**
 * The Post plan as saved with changed pillars: a content plan the founder never touched is written again from them, so
 * it still names the right pillars and still reads as untouched. In one they changed, only our list of pillars follows.
 * `before`: the version it replaces.
 */
export function followPillars(before: Record<string, unknown> | null, after: Record<string, unknown>): Record<string, unknown> {
  const plan = typeof before?.content_plan === "string" ? before.content_plan.trim() : "";
  if (!plan || typeof after.content_plan !== "string") return after;
  const same = after.content_plan.trim() === plan;
  if (same && untouchedContentPlan(plan, before as PlanFields)) return clampDocument("post_plan", { ...after, content_plan: firstContentPlan(after as PlanFields) });
  return { ...after, content_plan: renamePillars(after.content_plan, before as PlanFields, after as PlanFields) };
}

/** The content plan as the page shows it. `days` are whole lines ("Every Friday: a lesson"); `rules` is the rest of the founder's own text. */
export type PlanParts = { language: string; voice: string; never: string; days: string[]; rules: string };

/** Opens the founder's own rules, so they are not read as part of what stands above them. */
const OWN_RULES = "My own rules:";
const LABELS = { language: "Language:", voice: "Voice:", never: "Never:" } as const;
type Label = keyof typeof LABELS;

/** Which part each line belongs to; null for the template's own lines and the blank ones. */
function partsOf(plan: string, postPlan: PlanFields): { line: string; part: Label | "days" | "rules" | null }[] {
  const ours = templateLines(postPlan);
  const days = new Set(dayAsks(plan).map((ask) => ask.line));
  // A bare "Never:" is a heading: the lines right under it are what never to write.
  let under = false;
  return plan.split("\n").map((line) => {
    const text = line.trim();
    const label = (Object.keys(LABELS) as Label[]).find((key) => text.startsWith(LABELS[key]));
    if (label) {
      under = label === "never" && text === LABELS.never;
      return { line, part: label };
    }
    if (under && text && !/:$/.test(text)) return { line, part: "never" };
    if (!text) return { line, part: null };
    under = false;
    return { line, part: days.has(line) ? "days" : ours(text) ? null : "rules" };
  });
}

export function planParts(plan: string, postPlan: PlanFields): PlanParts {
  const rows = partsOf(plan, postPlan);
  const of = (part: string) => rows.filter((row) => row.part === part).map((row) => row.line.trim());
  const said = (key: Label) => of(key).map((line) => (line.startsWith(LABELS[key]) ? line.slice(LABELS[key].length).trim() : line)).filter(Boolean).join("\n");
  return { language: said("language"), voice: said("voice"), never: said("never"), days: of("days"), rules: of("rules").join("\n") };
}

/** The content plan with the parts that changed written in, every other line left as it is. */
export function withPlanParts(plan: string, postPlan: PlanFields, next: PlanParts): string {
  const was = planParts(plan, postPlan);
  const rows = partsOf(plan, postPlan);
  const changed = (part: keyof PlanParts) => JSON.stringify(was[part]) !== JSON.stringify(next[part]);
  const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ").trim();
  let lines = rows.filter((row) => row.part === null || !changed(row.part)).map((row) => row.line);
  for (const key of ["language", "voice", "never"] as const) {
    if (!changed(key)) continue;
    // Back in its place; at the end when the plan had none.
    const first = rows.findIndex((row) => row.part === key);
    const above = first < 0 ? lines.length : rows.slice(0, first).filter((row) => row.part === null || !changed(row.part)).length;
    const text = oneLine(next[key]);
    if (!text) continue;
    const done = (["language", "voice", "never"] as const).filter((other) => other !== key && changed(other) && oneLine(next[other]) && rows.findIndex((row) => row.part === other) >= 0 && rows.findIndex((row) => row.part === other) < first).length;
    lines = first < 0 ? [...lines, "", `${LABELS[key]} ${text}`] : [...lines.slice(0, above + done), `${LABELS[key]} ${text}`, ...lines.slice(above + done)];
  }
  if (changed("rules")) {
    lines = lines.filter((line) => line.trim() !== OWN_RULES);
    if (next.rules.trim()) lines = [...lines, "", OWN_RULES, next.rules.trim()];
  }
  // On top, where no heading of the plan ("Never:") can take them for its own.
  if (changed("days")) lines = [...next.days, "", ...lines];
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The first content plan as onboarding wrote it until 2026-11-30, so re-onboarding still knows it was never edited. */
export function legacyFirstContentPlan(postPlan: PlanFields): string {
  const topics = (postPlan.topics ?? []).map((t) => t.trim()).filter(Boolean);
  const rhythm = postPlan.rhythm?.trim();
  return [
    "Each day: one post opens from today's tech news when a story fits; the others come from what people asked in my Sales conversations.",
    "",
    "Write about:",
    ...(topics.length ? topics.map((t) => `- ${t}`) : ["- What my product does and who it helps"]),
    ...(rhythm ? ["", `Rhythm: ${rhythm}`] : []),
    "",
    "Never:",
  ].join("\n");
}

