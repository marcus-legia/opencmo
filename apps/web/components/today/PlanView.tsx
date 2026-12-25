"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Skeleton } from "@/components/clipping/Skeleton";
import { useShellState } from "@/components/shell-v2/ShellState";
import { useScreen } from "@/components/screens/useScreen";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { disclosure } from "@/components/shadcn/classes";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { Textarea } from "@/components/shadcn/textarea";
import { Tabs } from "@/components/ui/Tabs";
import { planParts, withPlanParts, type PlanFields, type PlanParts } from "@/lib/cmo/content-plan";
import { dayAsks, dayLine, everyText } from "@/lib/cmo/day-asks";
import type { DocumentKind } from "@/lib/cmo/documents";
import { shelfName } from "@/lib/cmo/ingredients";
import type { CmoState, DocumentRow } from "@/lib/cmo/state";
import type { WeekTopics } from "@/lib/cmo/week-topics";
import { cn } from "@/lib/utils";

import { PageHeader } from "./PageHeader";
import { EditableRow, PlanCard, PlanRow, Unset } from "./PlanRow";
import { PostingPlanPanel } from "./PostingPlanPanel";
import { planSummary } from "./plan-summary";

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const postsText = (n: number) => `${n} ${n === 1 ? "post" : "posts"} this week`;

type Body = Record<string, unknown>;
type Topic = { name: string; promise: string };

/** The topics of a Post plan document, defensively: a founder can edit this body by hand. */
function readTopics(value: unknown): Topic[] {
  return (Array.isArray(value) ? value : []).flatMap((row) => {
    const name = text((row as Body | null)?.name);
    return name ? [{ name, promise: text((row as Body).promise) }] : [];
  });
}

export type PlanTab = "write" | "context";
const TABS = [
  { id: "write", label: "What to write" },
  { id: "context", label: "Context" },
] as const satisfies readonly { id: PlanTab; label: string }[];

/** What Ferreto knows of the business, each kept in the document it came from. */
const FACTS = [
  { kind: "product", key: "one_liner", label: "What you sell" },
  { kind: "product", key: "audience", label: "Who buys it" },
  { kind: "strategy", key: "icp", label: "Who you write for" },
] as const satisfies readonly { kind: DocumentKind; key: string; label: string }[];

const RULES = [
  { key: "voice", label: "How it sounds", empty: "No rule yet. Ferreto writes plainly." },
  { key: "language", label: "Language", empty: "Not set. Ferreto writes in English." },
  { key: "never", label: "Never write", empty: "Nothing yet. Say what must never be in a post." },
  { key: "rules", label: "Your own rules", empty: "Anything else a post must follow, in your own words." },
] as const satisfies readonly { key: keyof PlanParts; label: string; empty: string }[];

/**
 * Posts (owner, 2026-12-25): the Post plan on two tabs. What to write is this week's subjects: the topics, and the posts
 * asked for on a set day. Context is what holds for every post: who the business is and how it writes. It was one form
 * with the whole content plan in a text box, where a founder could not tell one from the other. The plan is still one
 * document and one text (`content-plan.ts`); each row saves its own part of it.
 *
 * `version`: raised when something else wrote the document, to read it again. `week`: this week's numbers, left out when
 * they could not be read. `tab` and `onTab`: for a page that keeps the tab in its address. `context`: more cards under Context.
 */
export function PlanView({
  embedded = false,
  cadence = true,
  version = 0,
  week = null,
  tab,
  onTab,
  onSaved,
  context,
}: {
  embedded?: boolean;
  cadence?: boolean;
  version?: number;
  week?: WeekTopics | null;
  tab?: PlanTab;
  onTab?: (tab: PlanTab) => void;
  onSaved?: () => void;
  context?: ReactNode;
} = {}) {
  const [state, reload] = useScreen("schedule");
  const { toast } = useShellState();
  const data = state.status === "ready" ? state.data : null;
  const live = state.status === "ready" && state.live.postingPlan;

  const [docs, setDocs] = useState<CmoState["documents"] | null>(null);
  const [docFailed, setDocFailed] = useState(false);
  const [ownTab, setOwnTab] = useState<PlanTab>("write");
  const [adding, setAdding] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = tab ?? ownTab;

  useEffect(() => {
    let alive = true;
    api<CmoState>("/cmo/documents")
      .then((s) => alive && (setDocs(s.documents), setDocFailed(false)))
      .catch(() => alive && setDocFailed(true));
    return () => {
      alive = false;
    };
  }, [version]);

  const plan: Body = docs?.post_plan?.body ?? {};
  const planText = text(plan.content_plan);
  const topics = readTopics(plan.pillars);
  const parts = planParts(planText, plan as PlanFields);
  const asks = parts.days.map((line) => ({ line, ask: dayAsks(line)[0] ?? null }));
  // Ferreto wrote this plan from the website and nobody has said whether it is right yet. The mark is this page's
  // own: `created_by` reads as the founder's on every account, because onboarding's last step writes the document
  // through their session (production, 2026-12-13).
  const unreviewed = docs !== null && topics.length > 0 && !text(plan.reviewed_at);

  // Saves run one after the other, and each reads the document again first: a save is a whole new version, so one that
  // started from an older copy would undo the save before it, or the pillars a scan wrote meanwhile (2026-12-12).
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  function save(kind: DocumentKind, change: (latest: Body) => Body): Promise<void> {
    const work = async () => {
      const latest = await api<CmoState>("/cmo/documents");
      const saved = await api<DocumentRow>(`/cmo/documents/${kind}`, jsonBody({ body: change(latest.documents[kind]?.body ?? {}) }, "PUT"));
      setDocs({ ...latest.documents, [kind]: saved });
      onSaved?.();
    };
    const run = queue.current.then(work);
    queue.current = run.catch(() => {});
    return run;
  }
  // A person looked at this plan: what stops the reminder, whatever they changed.
  const savePlan = (change: (latest: Body) => Body) => save("post_plan", (latest) => ({ ...change(latest), reviewed_at: new Date().toISOString() }));
  const savePart = (change: (was: PlanParts) => PlanParts) =>
    savePlan((latest) => {
      const now = text(latest.content_plan);
      return { ...latest, content_plan: withPlanParts(now, latest as PlanFields, change(planParts(now, latest as PlanFields))) };
    });
  const said = () => toast("Saved. The next drafts follow it.");

  async function saveTopic(was: Topic, next: Topic) {
    const name = next.name.replace(/\s+/g, " ").trim();
    if (!name) throw new Error("Give the topic a name.");
    if (topics.some((t) => t.name !== was.name && shelfName(t.name).toLowerCase() === shelfName(name).toLowerCase())) throw new Error("You already have a topic with this name.");
    await savePlan((latest) => {
      const rows = (Array.isArray(latest.pillars) ? latest.pillars : []) as Body[];
      // By its name, never by position: a plan written meanwhile holds other topics. The rest of the row (evidence,
      // proof, sources) is not on this page and stays as it is.
      if (!rows.some((row) => text(row?.name) === was.name)) throw new Error("This topic changed while you were editing. Reload the page and try again.");
      return { ...latest, pillars: rows.map((row) => (text(row?.name) === was.name ? { ...row, name, promise: next.promise.replace(/\s+/g, " ").trim() } : row)) };
    });
    said();
  }

  async function saveDay(was: string | null, next: DayDraft) {
    if (!next.days.length) throw new Error("Pick at least one day.");
    const line = dayLine(next.days, next.idea);
    if (!line) throw new Error("Say what the post is about in three words or more. A thing not to write goes under Never write, in Context.");
    await savePart((parts) => ({ ...parts, days: was !== null && parts.days.includes(was) ? parts.days.map((d) => (d === was ? line : d)) : [...parts.days, line] }));
    said();
  }

  async function looksRight() {
    setChecking(true);
    setError(null);
    try {
      await savePlan((latest) => latest);
      toast("Thanks. Your posts follow this plan.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Not saved. Please try again.");
    } finally {
      setChecking(false);
    }
  }

  const Frame = cadence ? "main" : "div";
  return (
    <div className="flex min-h-full max-[1000px]:flex-wrap text-sm leading-normal text-foreground [&_:is(h1,h2,h3)]:[font-family:inherit] [&_p]:m-0" data-testid="v2-plan">
      <Frame className={cn("flex min-w-0 flex-auto flex-col gap-4", cadence && "max-w-[760px] px-6 pt-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8")}>
        <PageHeader
          className="mb-0 max-sm:mb-0"
          id="plan-title"
          title={cadence ? "Plan" : "Posts"}
          status={data ? <span data-testid="plan-summary">{cap(planSummary(data.postingPlan, data.accounts))}</span> : state.status === "loading" ? "Loading your plan…" : null}
        />

        {cadence && data ? (
          <PostingPlanPanel initial={data.postingPlan} accounts={data.accounts} live={live} onSaved={reload} />
        ) : cadence && state.status === "error" ? (
          <p role="alert">Your posting plan could not be read. Reload the page to try again.</p>
        ) : null}

        <Tabs label="Posts" items={[...TABS]} value={open} onChange={onTab ?? setOwnTab} idBase="plan" />

        <div id="plan-panel" role="tabpanel" aria-labelledby={`plan-${open}`} className="flex min-w-0 flex-col gap-4" data-testid="plan-write">
          {docFailed ? (
            <p role="alert">Your plan could not be read. Reload the page to try again.</p>
          ) : !docs ? (
            <div className="flex flex-col gap-3" role="status" aria-label="Loading your plan" aria-busy="true">
              <Skeleton height={300} radius={12} />
              <Skeleton height={140} radius={12} />
            </div>
          ) : (
            <>
              {/* Both stay on the page: an edit left open on one tab is still there when the founder comes back to it. */}
              <div className="flex min-w-0 flex-col gap-4" hidden={open !== "write"}>
                <p className="text-muted-foreground">
                  What your posts are about.{week?.posts ? ` ${postsText(week.posts)}, shared over your topics.` : " Every post stays on one of your topics."}
                </p>
                <PlanCard title="Your topics">
                  {topics.length ? (
                    topics.map((topic, i) => (
                      <TopicRow key={topic.name} number={i + 1} topic={topic} week={week?.topics[shelfName(topic.name)]} keepOnLeave={embedded} onSave={(next) => saveTopic(topic, next)} />
                    ))
                  ) : (
                    <p className="border-t py-4 text-muted-foreground">No topics yet. Read your website again and Ferreto picks three, or ask for them in the chat.</p>
                  )}
                </PlanCard>

                <PlanCard title="Also in your week">
                  <PlanRow side={<Badge variant="secondary">{week?.business ? postsText(week.business) : "One post in five"}</Badge>}>
                    <p className="font-semibold">About your business</p>
                    <p className="text-muted-foreground">What you do and how, from your website.</p>
                  </PlanRow>
                  {asks.map(({ line, ask }) => (
                    <EditableRow<DayDraft>
                      key={line}
                      name={ask ? `the ${everyText(ask.days).replace("Every ", "")} post` : "this post"}
                      side={<Badge variant="secondary" className="shrink whitespace-normal">{ask ? everyText(ask.days) : "Set day"}</Badge>}
                      value={{ days: ask?.days ?? [], idea: ask?.idea ?? line }}
                      keepOnLeave={embedded}
                      onSave={(next) => saveDay(line, next)}
                      onRemove={async () => {
                        await savePart((parts) => ({ ...parts, days: parts.days.filter((d) => d !== line) }));
                        said();
                      }}
                      form={dayForm}
                      data-testid="plan-day"
                    >
                      <p className="font-semibold">{ask?.idea ?? line}</p>
                      <p className="text-muted-foreground">You asked for this one.</p>
                    </EditableRow>
                  ))}
                  {adding ? (
                    <EditableRow<DayDraft>
                      name="New post for a set day"
                      side="New post"
                      value={{ days: [], idea: "" }}
                      startOpen
                      addLabel="Add post"
                      keepOnLeave={embedded}
                      onSave={(next) => saveDay(null, next)}
                      onClose={() => setAdding(false)}
                      form={dayForm}
                      data-testid="plan-day-new"
                    >
                      {null}
                    </EditableRow>
                  ) : (
                    <div className="border-t py-4">
                      <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => setAdding(true)}>
                        Add a post for a set day
                      </Button>
                    </div>
                  )}
                </PlanCard>
              </div>

              <div className="flex min-w-0 flex-col gap-4" hidden={open !== "context"} data-testid="plan-context">
                <p className="text-muted-foreground">Who you are and how you write. Ferreto reads this before every post, whatever its topic.</p>
                <PlanCard title="Who you are">
                  {FACTS.map((fact) => {
                    const value = text(docs[fact.kind]?.body[fact.key]);
                    return (
                      <TextRow
                        key={fact.key}
                        label={fact.label}
                        value={value}
                        max={1000}
                        keepOnLeave={embedded}
                        onSave={async (next) => {
                          await save(fact.kind, (latest) => ({ ...latest, [fact.key]: next.trim() }));
                          said();
                        }}
                        data-testid={`plan-fact-${fact.key}`}
                      />
                    );
                  })}
                </PlanCard>
                <PlanCard title="Rules for every post">
                  {RULES.map((rule) => (
                    <TextRow
                      key={rule.key}
                      label={rule.label}
                      value={parts[rule.key]}
                      empty={rule.empty}
                      line={rule.key === "language"}
                      max={rule.key === "language" ? 60 : rule.key === "rules" ? 3000 : 1000}
                      keepOnLeave={embedded}
                      onSave={async (next) => {
                        await savePart((parts) => ({ ...parts, [rule.key]: next.trim() }));
                        said();
                      }}
                      data-testid={`plan-rule-${rule.key}`}
                    />
                  ))}
                </PlanCard>
                {context}
                {planText ? (
                  <details className={disclosure}>
                    <summary>See the whole plan Ferreto reads</summary>
                    <p className="rounded-lg bg-muted px-4 py-3 text-[13px] whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]" data-testid="plan-text">
                      {planText}
                    </p>
                  </details>
                ) : null}
              </div>

              {unreviewed ? (
                <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-xl bg-primary-wash px-5 py-4 max-sm:px-4">
                  <p className="min-w-[200px] flex-1">Ferreto wrote both tabs from your website. Is it right?</p>
                  <Button type="button" className="pointer-coarse:h-11" disabled={checking} onClick={() => void looksRight()} data-testid="plan-save">
                    {checking ? "Saving…" : "Looks right"}
                  </Button>
                </div>
              ) : null}
              {error ? (
                <p role="alert" className="text-[13px] text-destructive">
                  {error}
                </p>
              ) : null}
            </>
          )}
        </div>
      </Frame>
    </div>
  );
}

const inlineLink = "font-medium text-primary-text underline underline-offset-4";

function TopicRow({ number, topic, week, keepOnLeave, onSave }: { number: number; topic: Topic; week?: WeekTopics["topics"][string]; keepOnLeave: boolean; onSave: (next: Topic) => Promise<void> }) {
  return (
    <EditableRow<Topic>
      name={topic.name}
      side={
        <>
          <span className="text-[13px] font-normal text-muted-foreground">Topic {number}</span>
          {week?.posts ? <Badge className="bg-primary-wash text-primary-text tabular-nums">{postsText(week.posts)}</Badge> : null}
        </>
      }
      value={topic}
      keepOnLeave={keepOnLeave}
      onSave={onSave}
      form={(draft, set, first) => (
        <>
          <Label className="flex flex-col items-stretch gap-1.5">
            Topic
            <Input ref={first} maxLength={200} value={draft.name} onChange={(e) => set({ ...draft, name: e.target.value })} />
          </Label>
          <Label className="flex flex-col items-stretch gap-1.5">
            What the reader gets
            <Textarea className="min-h-0 font-normal" rows={1} maxLength={200} value={draft.promise} onChange={(e) => set({ ...draft, promise: e.target.value.replace(/\n/g, " ") })} />
          </Label>
        </>
      )}
      data-testid="plan-pillar"
    >
      <div className="flex flex-col gap-1">
        <p className="text-[15px] font-semibold">{topic.name}</p>
        {topic.promise ? <p>The reader gets: {topic.promise}</p> : null}
        {week?.next ? <p className="text-muted-foreground">Next idea: {week.next}</p> : null}
        {week ? (
          <p>
            <Link className={inlineLink} href="/app/library">
              {week.ready ? `${week.ready} ${week.ready === 1 ? "idea" : "ideas"} ready in your Library` : "No ideas left. Add some in your Library"}
            </Link>
          </p>
        ) : null}
      </div>
    </EditableRow>
  );
}

function TextRow({ label, value, empty, line = false, max, keepOnLeave, onSave, "data-testid": testId }: { label: string; value: string; empty?: string; line?: boolean; max: number; keepOnLeave: boolean; onSave: (next: string) => Promise<void>; "data-testid"?: string }) {
  return (
    <EditableRow<string>
      name={label}
      side={label}
      value={value}
      keepOnLeave={keepOnLeave}
      onSave={onSave}
      form={(draft, set, first) =>
        line ? (
          <Input ref={first} aria-label={label} maxLength={max} value={draft} onChange={(e) => set(e.target.value)} />
        ) : (
          <Textarea ref={first} aria-label={label} rows={3} maxLength={max} value={draft} onChange={(e) => set(e.target.value)} />
        )
      }
      data-testid={testId}
    >
      {value ? <p className="whitespace-pre-wrap">{cap(value)}</p> : <Unset>{empty}</Unset>}
    </EditableRow>
  );
}

type DayDraft = { days: number[]; idea: string };
/** Monday first, as the calendar draws a week; the numbers are the plan's (0 = Sunday). */
const WEEK = [
  [1, "Mon", "Monday"], [2, "Tue", "Tuesday"], [3, "Wed", "Wednesday"], [4, "Thu", "Thursday"], [5, "Fri", "Friday"], [6, "Sat", "Saturday"], [0, "Sun", "Sunday"],
] as const;

function dayForm(draft: DayDraft, set: (next: DayDraft) => void, first: (el: HTMLElement | null) => void) {
  return (
    <>
      <Label className="flex flex-col items-stretch gap-1.5">
        What the post is about
        <Input ref={first} className="font-normal" maxLength={280} placeholder="One lesson from a customer call" value={draft.idea} onChange={(e) => set({ ...draft, idea: e.target.value })} />
      </Label>
      <div role="group" aria-label="Days" className="grid grid-cols-7 gap-1.5 sm:flex">
        {WEEK.map(([day, short, long]) => (
          <Button
            key={day}
            type="button"
            variant="outline"
            size="sm"
            className="px-0 sm:px-2.5 pointer-coarse:h-11"
            aria-label={long}
            aria-pressed={draft.days.includes(day)}
            onClick={() => set({ ...draft, days: draft.days.includes(day) ? draft.days.filter((d) => d !== day) : [...draft.days, day].sort() })}
          >
            {short}
          </Button>
        ))}
      </div>
    </>
  );
}
