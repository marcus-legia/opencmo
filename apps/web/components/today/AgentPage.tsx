"use client";

/**
 * One channel agent's own page (owner, 2026-12-17: "ở từng page agent có thể điều chỉnh được post plan, content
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
import { useCallback, useMemo, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { useDashboard } from "@/components/dashboard/useDashboard";
import { REDDIT_PER_WEEK_MAX, TEXT_MAX, type PostingPlan, type TextPlatform } from "@/lib/cmo/posting-plan";
import type { AgentChannel } from "@/lib/cmo/agent-flags";
import { PLATFORM_LABEL } from "@/lib/screens/common";
import type { AgentCard } from "@/lib/screens/dashboard";

import { PageHeader } from "./PageHeader";
import { PlatformBadge } from "./platform-logos";

/** What each channel's page says about the limit the founder cannot change, under its stepper. */
const CEILING: Record<AgentChannel, string> = {
  x: "Two a day is about the most that still reads as a person rather than a feed.",
  threads: "A chain counts as one post, however many parts it goes out in.",
  linkedin: "LinkedIn refuses a post that repeats one you already published, even weeks later.",
  facebook: "Nothing can go out until a Page is connected: Meta has no way to post to a personal profile.",
  reddit: "A community's own rules can cap this lower — most allow one self-post a week.",
};

export function AgentPage({ channel }: { channel: AgentChannel }) {
  const { state, reload } = useDashboard();
  const data = state.status === "ready" ? state.data : null;
  const agent: AgentCard | null = useMemo(() => data?.agents.find((a) => a.channel === channel) ?? null, [data, channel]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = useCallback(
    async (run: () => Promise<unknown>) => {
      setBusy(true);
      setError(null);
      try {
        await run();
        await reload();
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "That did not save. Try again in a moment.");
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const setFlag = useCallback(
    (body: { active?: boolean; ownPosts?: boolean }) => void send(() => api("/cmo/agent-flags", jsonBody({ channel, ...body }, "PUT"))),
    [channel, send],
  );

  /** The cadence is saved as the whole plan: read it, change this channel's number, put it back. */
  const setCadence = useCallback(
    (next: number) =>
      void send(async () => {
        const { plan } = await api<{ plan: PostingPlan }>("/cmo/posting-plan");
        const changed: PostingPlan =
          channel === "reddit"
            ? { ...plan, reddit: { perWeekPerSub: next } }
            : { ...plan, text: { ...plan.text, [channel as TextPlatform]: next } };
        await api("/cmo/posting-plan", jsonBody(changed, "PUT"));
      }),
    [channel, send],
  );

  const label = PLATFORM_LABEL[channel];
  const count = channel === "reddit" ? (agent?.perWeekPerSub ?? 0) : (agent?.perDay ?? 0);
  const max = channel === "reddit" ? REDDIT_PER_WEEK_MAX : TEXT_MAX[channel as TextPlatform];
  const unit = channel === "reddit" ? "Posts a week, in each community" : "Posts a day";

  return (
    <main className="mid" data-testid={`agent-${channel}`}>
      <div className="fd-page">
        <PageHeader
          title={
            <span className="row" style={{ gap: "var(--sp-3)", alignItems: "center" }}>
              <PlatformBadge platform={channel} size={28} label={label} />
              <span>{label}</span>
            </span>
          }
          status={
            state.status === "loading"
              ? "Loading this agent…"
              : !agent
                ? "This agent could not be read. Refresh to try again."
                : agent.state === "off"
                  ? channel === "facebook"
                    ? "Off: Facebook needs a Page. Drafts are kept and nothing goes out."
                    : "Off: no account is connected yet."
                  : `${agent.waiting} ${agent.waiting === 1 ? "draft waits" : "drafts wait"} on you · ${agent.account ?? "no account yet"}`
          }
          actions={
            <Link href="/app" className="ui-btn ui-btn--quiet" data-testid="agent-back">
              Feed
            </Link>
          }
        />

        {error ? (
          <p className="ui-t-sm" role="alert" data-testid="agent-error" style={{ color: "var(--danger)" }}>
            {error}
          </p>
        ) : null}

        <div className="td-box" data-testid="agent-settings">
          <div className="item">
            <div className="row" style={{ justifyContent: "space-between", gap: "var(--sp-3)", flexWrap: "wrap" }}>
              <span>
                <b>This agent</b>
                <span className="meta" style={{ display: "block" }}>
                  {agent?.state === "paused" ? "Paused: it drafts nothing and sends nothing." : "Active: it drafts on its plan, and you approve every post."}
                </span>
              </span>
              <button
                type="button"
                className="ag-toggle"
                role="switch"
                aria-checked={agent?.state === "active"}
                aria-label={agent?.state === "active" ? `Pause the ${label} agent` : `Turn the ${label} agent on`}
                disabled={busy || !agent || agent.state === "off"}
                onClick={() => setFlag({ active: agent?.state !== "active" })}
                data-testid="agent-active"
              >
                <span className="ag-toggle-track"></span>
                <span className="meta">{agent?.state === "active" ? "Active" : agent?.state === "paused" ? "Paused" : "Off"}</span>
              </button>
            </div>
          </div>

          <div className="item">
            <div className="row" style={{ justifyContent: "space-between", gap: "var(--sp-3)", flexWrap: "wrap" }}>
              <span>
                <b>{unit}</b>
                <span className="meta" style={{ display: "block" }}>
                  {CEILING[channel]}
                </span>
              </span>
              <span className="ag-step" data-testid="agent-cadence">
                <button type="button" aria-label="Fewer posts" disabled={busy || count <= 0} onClick={() => setCadence(count - 1)}>
                  &minus;
                </button>
                <span aria-live="polite">{count}</span>
                <button type="button" aria-label="More posts" disabled={busy || count >= max} onClick={() => setCadence(count + 1)}>
                  +
                </button>
              </span>
            </div>
          </div>

          <div className="item">
            <div className="row" style={{ justifyContent: "space-between", gap: "var(--sp-3)", flexWrap: "wrap" }}>
              <span>
                <b>Writes its own posts</b>
                <span className="meta" style={{ display: "block" }}>
                  {agent?.ownPosts
                    ? "On: this channel is planned on its own, with its own subject each day, and costs its own draft."
                    : "Off: it writes this channel's version of the day's post, which is the same true thing said the way this place says it."}
                </span>
              </span>
              <button
                type="button"
                className="ag-toggle"
                role="switch"
                aria-checked={agent?.ownPosts === true}
                aria-label={`${agent?.ownPosts ? "Stop" : "Let"} the ${label} agent write its own posts`}
                disabled={busy || !agent}
                onClick={() => setFlag({ ownPosts: !agent?.ownPosts })}
                data-testid="agent-own-posts"
              >
                <span className="ag-toggle-track"></span>
                <span className="meta">{agent?.ownPosts ? "On" : "Off"}</span>
              </button>
            </div>
          </div>

          <div className="item">
            <div className="row" style={{ justifyContent: "space-between", gap: "var(--sp-3)", flexWrap: "wrap" }}>
              <span>
                <b>Post plan and content plan</b>
                <span className="meta" style={{ display: "block" }}>
                  Which days it posts, and the pillars it writes from.
                </span>
              </span>
              <Link href="/app/plan" className="ui-btn ui-btn--quiet" data-testid="agent-plan">
                Open the plan
              </Link>
            </div>
          </div>

          <div className="item">
            <div className="row" style={{ justifyContent: "space-between", gap: "var(--sp-3)", flexWrap: "wrap" }}>
              <span>
                <b>Account</b>
                <span className="meta" style={{ display: "block" }}>
                  {agent?.account ?? (channel === "reddit" ? "Type your Reddit name in the Composer." : "Nothing connected yet.")}
                </span>
              </span>
              <Link href={channel === "reddit" ? "/app/compose?platform=reddit" : "/app/settings"} className="ui-btn ui-btn--quiet" data-testid="agent-account">
                {agent?.account ? "Change" : "Connect"}
              </Link>
            </div>
          </div>
        </div>

        <div className="sec">
          <h2>What it wrote</h2>
          <span className="meta">
            <Link href="/app/writer" data-testid="agent-drafts">
              Open Post →
            </Link>
          </span>
        </div>
        <div className="td-box">
          <div className="item">
            <div className="row" style={{ color: "var(--muted)" }}>
              {agent && agent.waiting > 0
                ? `${agent.waiting} ${agent.waiting === 1 ? "draft is" : "drafts are"} waiting for you in Post.`
                : "Nothing waiting. The next post is written on its day."}
            </div>
          </div>
        </div>

        {channel === "reddit" ? (
          <>
            <div className="sec">
              <h2>Communities</h2>
              <span className="meta">
                <Link href="/app/agents/reddit/rules" data-testid="agent-rules">
                  Rules library →
                </Link>
              </span>
            </div>
            <div className="td-box">
              <div className="item">
                <div className="row" style={{ color: "var(--muted)" }}>
                  A community&apos;s rules decide what this agent may write there, and a community that forbids AI-written
                  posts gets a draft with a warning on its card. Nothing posts to Reddit for you: you copy the post and
                  post it yourself.
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </main>
  );
}
