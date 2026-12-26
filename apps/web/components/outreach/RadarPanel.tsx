"use client";

import { useOptionalShellState } from "@/components/shell-v2/ShellState";
import { priceLabel } from "@/lib/billing/credits";
import Link from "next/link";
import type { ReactNode } from "react";

import { Skeleton } from "@/components/clipping/Skeleton";
import { Button } from "@/components/shadcn/button";
import { Card, CardContent } from "@/components/shadcn/card";
import { Separator } from "@/components/shadcn/separator";
import { Switch } from "@/components/shadcn/switch";
import { Count } from "@/components/today/motion";
import {
  ANYWHERE,
  type RadarPlace,
  type RadarView,
  whereLabel,
} from "@/lib/outreach/view";
import { MAILBOX_MAX } from "@/lib/outreach/health";
import { cn } from "@/lib/utils";

import { PlacePicker } from "./PlacePicker";

/** What a press of − or + changes the number of emails a day by. */
const STEP = 5;

export type RadarChange = {
  enabled?: boolean;
  perDay?: number;
  scope?: RadarPlace[];
};

/** One setting, as on the channel agents' panel (main, 2026-12-24): its name and sentence on the left, its control on the right. */
function Row({
  title,
  line,
  stacked,
  children,
}: {
  title: string;
  line: ReactNode;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-14 items-center justify-between gap-x-4 gap-y-2.5 py-3",
        stacked && "flex-wrap",
      )}
    >
      <div className="min-w-0 max-w-[60ch]">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="text-[13px] leading-snug text-muted-foreground">{line}</p>
      </div>
      <div className={stacked ? "w-full min-w-0" : "flex-none"}>{children}</div>
    </div>
  );
}

/** One control of the bar: its name, then the control. */
function Item({ title, line, quiet, children }: { title: string; line?: string; /** The line is left out while the bar is narrow, so the bar stays one row. */ quiet?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-h-11 min-w-0 items-center gap-2 px-3 max-sm:w-full max-sm:px-4 max-sm:justify-between">
      <p className="m-0 min-w-0 text-[13px]">
        <span className="font-medium">{title}</span>
        {line ? <span className={cn("ml-1.5 inline-block max-w-[17ch] @min-[1000px]:max-w-[26ch] truncate align-bottom text-muted-foreground max-sm:max-w-[20ch]", quiet && "sm:hidden @min-[1000px]:inline-block")} title={line}>{line}</span> : null}
      </p>
      <div className="flex-none">{children}</div>
    </div>
  );
}

const ROWS = ["Radar", "Emails a day", "Where", "Gmail"];

/**
 * The Email agent's controls, on each of its tabs as every channel agent has (owner, 2026-12-20: "panel hiện ở mỗi page
 * agent"): the full panel on Radar, one slim bar on the others, so the emails get the page's width (2026-12-26). Each control saves the moment it moves; there is no Save button. Marcus 2026-12-25: the
 * founder picks only where to look; Ferreto picks the ways to search.
 */
export function RadarPanel({
  view,
  busy,
  compact,
  save,
  connectGmail,
}: {
  view: RadarView | null;
  busy: boolean;
  compact: boolean;
  save: (change: RadarChange) => void;
  connectGmail: () => void;
}) {
  // Always the day's total, never a price per person.
  const shell = useOptionalShellState();
  const person = shell?.wallet.prices.outreach_radar;
  // Before the first credits nothing searches in the morning, whatever the saved switch says.
  const demo = shell?.demo ?? false;
  if (!view && compact) {
    return <div className="h-[46px] animate-pulse rounded-lg border bg-card motion-reduce:animate-none" aria-busy="true" data-testid="radar-settings" />;
  }
  if (!view) {
    return (
      <Card
        className="gap-0 py-1"
        aria-busy="true"
        data-testid="radar-settings"
      >
        <CardContent className="px-4">
          {ROWS.map((title) => (
            <div
              key={title}
              className="flex min-h-14 items-center justify-between gap-4 border-b py-3 last:border-b-0"
            >
              <p className="text-sm font-medium text-foreground">{title}</p>
              <span className="flex-none">
                <Skeleton width={72} height={20} radius={10} />
              </span>
            </div>
          ))}
        </CardContent>
      </Card>
    );
  }

  const { perDay, scope, location } = view.settings;
  const enabled = view.settings.enabled && !demo;
  const fewer = Math.max(1, perDay - STEP);
  const more = Math.min(MAILBOX_MAX, perDay < STEP ? STEP : perDay + STEP);
  const where = whereLabel(view);
  // A mailbox still building its record sends fewer, and the radar looks for no more than it can send.
  const held = view.sending.ramp !== null && view.sending.ramp < perDay ? view.sending.ramp : null;
  const today = held ?? Math.min(perDay, MAILBOX_MAX);

  const toggle = (
          <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <Switch
              checked={enabled}
              aria-label={enabled ? "Turn the radar off" : "Turn the radar on"}
              disabled={busy}
              onCheckedChange={(on) => save({ enabled: on })}
              data-testid="radar-switch"
            />
            {enabled ? "On" : "Off"}
          </label>
  );
  const stepper = (
          <div className="flex items-center gap-1" data-testid="radar-per-day">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Fewer emails a day"
              disabled={busy || perDay <= 1}
              onClick={() => save({ perDay: fewer })}
            >
              &minus;
            </Button>
            <span
              aria-live="polite"
              className="min-w-8 text-center text-sm font-medium tabular-nums"
            >
              <Count value={perDay} />
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="More emails a day"
              disabled={busy || perDay >= MAILBOX_MAX}
              onClick={() => save({ perDay: more })}
            >
              +
            </Button>
          </div>
  );
  const gmail = (
    <>
          {view.mailbox && !view.mailbox.disconnected ? (
            <Button asChild variant="ghost" size="sm">
              <Link href="/app/agents/email/settings" data-testid="radar-gmail">
                Change
              </Link>
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={connectGmail}
              data-testid="radar-gmail"
            >
              Connect
            </Button>
          )}
    </>
  );

  if (compact) {
    return (
      <div className="flex flex-wrap items-center rounded-lg border bg-card px-1 py-px max-sm:order-last max-sm:px-0 sm:divide-x" data-testid="radar-settings">
        <Item title="Radar">{toggle}</Item>
        <Item title="Emails a day">{stepper}</Item>
        <Item title="Where" line={where}>
            <Button asChild variant="ghost" size="sm">
              <Link
                href="/app/agents/email/radar"
                data-testid="radar-where-edit"
              >
                Edit
              </Link>
            </Button>
        </Item>
        <Item title="Gmail" quiet={Boolean(view.mailbox && !view.mailbox.disconnected)} line={view.mailbox ? (view.mailbox.disconnected ? "Lost its connection" : view.mailbox.address) : undefined}>
          {gmail}
        </Item>
      </div>
    );
  }

  return (
    <Card className="gap-0 py-1" data-testid="radar-settings">
      <CardContent className="px-4">
        <Row
          title="Radar"
          line={
            demo
              ? "Searches every morning once you add credits. Nothing is sent: you send each email from your own Gmail."
              : enabled
              ? "Searches every morning on its own. Nothing is sent: you send each email from your own Gmail."
              : "Off: it finds nobody new until you turn it on."
          }
        >
          {toggle}
        </Row>
        <Separator />

        <Row
          title="Emails a day"
          line={`About this many new people a day, less the ones still waiting for you.${held ? ` Your Gmail sends ${held} a day for now, so the radar finds ${held}.` : ""}${person ? ` A full day uses about ${priceLabel(person * today)}.` : ""}`}
        >
          {stepper}
        </Row>
        <Separator />

          <Row
            title="Where"
            stacked
            line="A country, a state or a city. The radar goes city by city inside it, the nearest first. US and UK for now."
          >
            <PlacePicker
              id="radar-where"
              value={scope}
              onChange={(next) => save({ scope: next })}
              disabled={busy}
              empty={location ? `Around ${location}` : `${ANYWHERE} until you choose`}
            />
          </Row>
        <Separator />

        <Row
          title="Gmail"
          line={
            view.mailbox
              ? view.mailbox.disconnected
                ? `${view.mailbox.address}: connect it again to send.`
                : view.mailbox.address
              : "Not connected yet."
          }
        >
          {gmail}
        </Row>
      </CardContent>
    </Card>
  );
}
