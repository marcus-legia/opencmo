"use client";

/**
 * The Settings tab of one channel agent (owner, 2026-12-17: "ở từng page agent có thể điều chỉnh được post plan, content
 * plan, số lượng bài 1 ngày hoặc 1 tuần chứ không phải chỉnh ở ngoài trang feed").
 *
 * The Feed only reads; everything that changes an agent is here: whether it runs, how often it posts, whether it
 * writes its own posts, and where its plan and its account live.
 *
 * All three switches do something. Active/paused: a paused channel's count reads as 0 in the running plan
 * (`activeOnly`), so nothing is planned, drafted or posted for it, and a Reddit post asked for by hand is refused.
 * Writes its own posts: the channel leaves the day's shared slot and takes slots of its own (`dayTargets`), so the
 * week plan writes it an idea of its own and it costs its own draft; the week already on the calendar is retargeted
 * when the switch moves (SQL `retarget_planned_posts`). Reddit counts by week PER COMMUNITY, because that
 * is the unit the communities' rules use, so it gets a different stepper and a different sentence under it.
 */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useMemo, useState, type ReactNode } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Skeleton } from "@/components/clipping/Skeleton";
import { useDashboard } from "@/components/dashboard/useDashboard";
import { Button } from "@/components/shadcn/button";
import { Card, CardContent } from "@/components/shadcn/card";
import { Separator } from "@/components/shadcn/separator";
import { Switch } from "@/components/shadcn/switch";
import { useOptionalShellState } from "@/components/shell-v2/ShellState";
import { Count } from "./motion";
import { PostingDays } from "./PostingDays";
import { RedditSubs } from "./RedditSubs";
import { ALWAYS_OWN, REDDIT_PER_WEEK_MAX, TEXT_MAX, type PostingPlan, type TextPlatform } from "@/lib/cmo/posting-plan";
import type { AgentChannel } from "@/lib/cmo/agent-flags";
import { agentTabHref } from "@/lib/cmo/agent-tabs";
import { PLATFORM_LABEL } from "@/lib/screens/common";
import { cn } from "@/lib/utils";
import type { AgentCard } from "@/lib/screens/dashboard";

/** What each channel's page says about the limit the founder cannot change, under its stepper. */
const CEILING: Record<AgentChannel, string> = {
  x: "Two a day is about the most that still reads as a person rather than a feed.",
  threads: "A chain counts as one post, however many parts it goes out in.",
  linkedin: "LinkedIn refuses a post that repeats one you already published, even weeks later.",
  facebook: "Posts go out to the Facebook Page you connect. Meta lets nothing post to a personal profile or a group.",
  reddit: "A community's own rules can cap this lower — most allow one self-post a week.",
};

/** One setting: its name and sentence on the left, its control on the right. */
function Row({
  title,
  line,
  hideLine,
  stacked,
  children,
}: {
  title: string;
  line: ReactNode;
  hideLine?: boolean;
  /** The control is wide: it goes under the name where there is no room beside it. */
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex min-h-14 items-center justify-between gap-x-4 gap-y-2.5 py-3", stacked && "flex-wrap")}>
      <div className="min-w-0 max-w-[60ch]">
        <p className="text-sm font-medium text-foreground">{title}</p>
        {hideLine ? null : <p className="text-[13px] leading-snug text-muted-foreground">{line}</p>}
      </div>
      <div className={stacked ? "min-w-0 max-w-full" : "flex-none"}>{children}</div>
    </div>
  );
}

/**
 * `compact` is the panel at the head of the right column on every tab of the agent (owner, 2026-12-20: "panel hiện ở
 * mỗi page agent"), so the founder changes the cadence or pauses the agent while looking at its drafts. The same
 * switches, without the sentences that explain them; the Settings tab is the full version.
 */
export function AgentPage({ channel, compact = false }: { channel: AgentChannel; compact?: boolean }) {
  const { state, reload } = useDashboard();
  const data = state.status === "ready" ? state.data : null;
  const saved: AgentCard | null = useMemo(
    () => data?.agents.find((a) => a.channel === channel) ?? null,
    [data, channel],
  );
  // What was just pressed shows at once; the server's answer replaces it, and a refusal takes it back.
  const [wanted, setWanted] = useState<Partial<AgentCard>>({});
  const agent = useMemo(() => (saved ? { ...saved, ...wanted } : null), [saved, wanted]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Said once, right after a change: the Library has too few ideas for the posts asked for. */
  const [note, setNote] = useState<string | null>(null);
  // The calendar says it itself, for as long as it is so.
  const onCalendar = usePathname()?.endsWith("/calendar") ?? false;
  // The calendar beside this panel reads the week again.
  const workChanged = useOptionalShellState()?.workChanged;

  const send = useCallback(
    async (next: Partial<AgentCard>, run: () => Promise<unknown>) => {
      setBusy(true);
      setWanted(next);
      setError(null);
      try {
        const res = (await run()) as { note?: string | null } | undefined;
        setNote(res?.note ?? null);
        workChanged?.();
        await reload();
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "That did not save. Try again in a moment.");
      } finally {
        setWanted({});
        setBusy(false);
      }
    },
    [reload, workChanged],
  );

  const setFlag = useCallback(
    (body: { active?: boolean; ownPosts?: boolean }) =>
      void send({ ...(body.active === undefined ? {} : { state: body.active ? "active" : "paused" }), ...(body.ownPosts === undefined ? {} : { ownPosts: body.ownPosts }) }, () => api("/cmo/agent-flags", jsonBody({ channel, ...body }, "PUT"))),
    [channel, send],
  );

  /** The cadence is saved as the whole plan: read it, change this channel's number, put it back. */
  const setCadence = useCallback(
    (next: number) =>
      void send(channel === "reddit" ? { perWeekPerSub: next } : { perDay: next }, async () => {
        const { plan } = await api<{ plan: PostingPlan }>("/cmo/posting-plan");
        const changed: PostingPlan =
          channel === "reddit"
            ? { ...plan, reddit: { ...plan.reddit, perWeekPerSub: next } }
            : { ...plan, text: { ...plan.text, [channel as TextPlatform]: next } };
        return api("/cmo/posting-plan", jsonBody(changed, "PUT"));
      }),
    [channel, send],
  );

  /** The days are one setting for every channel, saved the same way. */
  const setDays = useCallback(
    (days: PostingPlan["days"]) =>
      void send({ days }, async () => {
        const { plan } = await api<{ plan: PostingPlan }>("/cmo/posting-plan");
        return api("/cmo/posting-plan", jsonBody({ ...plan, days }, "PUT"));
      }),
    [send],
  );

  const label = PLATFORM_LABEL[channel];
  const alwaysOwn = ALWAYS_OWN.includes(channel);
  const count = channel === "reddit" ? (agent?.perWeekPerSub ?? 0) : (agent?.perDay ?? 0);
  const max = channel === "reddit" ? REDDIT_PER_WEEK_MAX : TEXT_MAX[channel as TextPlatform];
  const unit = channel === "reddit" ? "Posts a week, in each community" : "Posts a day";

  // Nothing about the agent is known until it is read. Drawn with defaults, the panel said "Off", 0 posts and "Nothing
  // connected yet" about an agent that was running, and its + would have saved a 1 over the real number.
  if (!agent) {
    const loading = state.status === "loading";
    const rows = ["This agent", unit, ...(channel === "reddit" ? [] : ["Posting days"]), "Writes its own posts", "What to write about", "Account"];
    return (
      <Card className="gap-0 py-1" aria-busy={loading} data-testid={compact ? "agent-panel" : "agent-settings"}>
        <CardContent className="px-4">
          {loading ? (
            rows.map((title) => (
              <div key={title} className="flex min-h-14 items-center justify-between gap-4 border-b py-3 last:border-b-0">
                <p className="text-sm font-medium text-foreground">{title}</p>
                <span className="flex-none">
                  <Skeleton width={72} height={20} radius={10} />
                </span>
              </div>
            ))
          ) : (
            <div className="flex items-center justify-between gap-4 py-3" role="alert">
              <p className="text-sm text-muted-foreground">Could not read this agent&apos;s settings.</p>
              <Button variant="outline" size="sm" onClick={() => void reload()}>
                Try again
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      {error ? (
        <p className="text-sm text-destructive" role="alert" data-testid="agent-error">
          {error}
        </p>
      ) : null}
      {note && !onCalendar ? (
        <p className="mb-3 animate-rise text-[13px] leading-snug text-muted-foreground" role="status" data-testid="agent-note">
          {note}
        </p>
      ) : null}

      <Card
        className="gap-0 py-1"
        data-testid={compact ? "agent-panel" : "agent-settings"}
      >
        <CardContent className="px-4">
          <Row
            title="This agent"
            hideLine={compact}
            line={
              agent.state === "paused"
                ? "Paused: it drafts nothing and sends nothing."
                : agent.state === "active"
                  ? "Active: it drafts on its plan, and you approve every post."
                  : "Off: turn it on and it drafts posts for you to approve."
            }
          >
            <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Switch
                checked={agent.state === "active"}
                aria-label={agent.state === "active" ? `Pause the ${label} agent` : `Turn the ${label} agent on`}
                disabled={busy || agent.state === "off"}
                onCheckedChange={(on) => setFlag({ active: on })}
                data-testid="agent-active"
              />
              {agent.state === "active" ? "Active" : agent.state === "paused" ? "Paused" : "Off"}
            </label>
          </Row>
          <Separator />

          <Row title={unit} line={CEILING[channel]} hideLine={compact}>
            <div className="flex items-center gap-1" data-testid="agent-cadence">
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="Fewer posts"
                disabled={busy || count <= 0}
                onClick={() => setCadence(count - 1)}
              >
                &minus;
              </Button>
              <span aria-live="polite" className="min-w-8 text-center text-sm font-medium tabular-nums">
                <Count value={count} />
              </span>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label="More posts"
                disabled={busy || count >= max}
                onClick={() => setCadence(count + 1)}
              >
                +
              </Button>
            </div>
          </Row>
          <Separator />

          {channel === "reddit" ? null : (
            <>
              <Row title="Posting days" line="The same for every channel. Reddit keeps its own." hideLine={compact} stacked>
                <PostingDays days={agent.days} disabled={busy} onChange={setDays} />
              </Row>
              <Separator />
            </>
          )}

          <Row
            title="Writes its own posts"
            hideLine={compact}
            line={
              alwaysOwn
                ? `Always: ${label} posts are longer than the short one X and Threads share, so each is planned and drafted on its own.`
                : agent.ownPosts
                ? "On: this channel is planned on its own, with its own subject each day, and costs its own draft."
                : "Off: it writes this channel's version of the day's post, which is the same true thing said the way this place says it."
            }
          >
            <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Switch
                checked={alwaysOwn || agent.ownPosts === true}
                aria-label={alwaysOwn ? `The ${label} agent always writes its own posts` : `${agent.ownPosts ? "Stop" : "Let"} the ${label} agent write its own posts`}
                disabled={busy || alwaysOwn}
                onCheckedChange={(on) => setFlag({ ownPosts: on })}
                data-testid="agent-own-posts"
              />
              {alwaysOwn ? "Always" : agent.ownPosts ? "On" : "Off"}
            </label>
          </Row>

          {channel === "reddit" && !compact ? (
            <>
              <Separator />
              <RedditSubs />
            </>
          ) : null}
          <Separator />

          <Row
            title="What to write about"
            line={
              compact
                ? "Shared by every agent."
                : "Your topics and content plan belong to the business, so every agent reads the same ones."
            }
          >
            <Button asChild variant="outline" size="sm">
              <Link href="/app/business?d=post_plan" data-testid="agent-plan">
                Edit
              </Link>
            </Button>
          </Row>
          <Separator />

          <Row
            title="Account"
            line={
              agent.account ??
              (channel === "reddit" ? "Type your Reddit name in the Composer." : "Nothing connected yet.")
            }
          >
            <Button asChild variant="outline" size="sm">
              <Link
                href={channel === "reddit" ? agentTabHref("reddit", "composer") : "/app/settings"}
                data-testid="agent-account"
              >
                {agent.account ? "Change" : "Connect"}
              </Link>
            </Button>
          </Row>
        </CardContent>
      </Card>
    </>
  );
}
