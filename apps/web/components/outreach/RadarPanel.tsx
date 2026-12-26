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
  PER_DAY_MAX,
  type RadarPlace,
  type RadarView,
} from "@/lib/outreach/view";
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
  hideLine,
  stacked,
  children,
}: {
  title: string;
  line: ReactNode;
  hideLine?: boolean;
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
        {hideLine ? null : (
          <p className="text-[13px] leading-snug text-muted-foreground">
            {line}
          </p>
        )}
      </div>
      <div className={stacked ? "w-full min-w-0" : "flex-none"}>{children}</div>
    </div>
  );
}

const ROWS = ["Radar", "Emails a day", "Where", "Gmail"];

/**
 * The Email agent's controls, at the head of the right column on its tabs, as every channel agent has (owner,
 * 2026-12-20: "panel hiện ở mỗi page agent"). Each control saves the moment it moves; there is no Save button. The
 * Radar tab shows the full panel; the others the same controls without their sentences. Marcus 2026-12-25: the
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

  const { enabled, perDay, scope, location } = view.settings;
  // Always the day's total, never a price per person.
  const person = useOptionalShellState()?.wallet.prices.outreach_radar;
  const fewer = Math.max(1, perDay - STEP);
  const more = Math.min(PER_DAY_MAX, perDay < STEP ? STEP : perDay + STEP);
  const where = scope.length
    ? scope.map((p) => p.label).join(" · ")
    : location
      ? `Around ${location}`
      : "Nowhere chosen yet";

  return (
    <Card className="gap-0 py-1" data-testid="radar-settings">
      <CardContent className="px-4">
        <Row
          title="Radar"
          hideLine={compact}
          line={
            enabled
              ? "Searches every morning on its own. Nothing is sent: you send each email from your own Gmail."
              : "Off: it finds nobody new until you turn it on."
          }
        >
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
        </Row>
        <Separator />

        <Row
          title="Emails a day"
          hideLine={compact}
          line={`About this many new people a day, less the ones still waiting for you.${person ? ` A full day uses about ${priceLabel(person * perDay)}.` : ""}`}
        >
          <div className="flex items-center gap-1" data-testid="radar-per-day">
            <Button
              variant="outline"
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
              variant="outline"
              size="icon-sm"
              aria-label="More emails a day"
              disabled={busy || perDay >= PER_DAY_MAX}
              onClick={() => save({ perDay: more })}
            >
              +
            </Button>
          </div>
        </Row>
        <Separator />

        {compact ? (
          <Row title="Where" line={where}>
            <Button asChild variant="outline" size="sm">
              <Link
                href="/app/agents/email/radar"
                data-testid="radar-where-edit"
              >
                Edit
              </Link>
            </Button>
          </Row>
        ) : (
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
              empty={location ? `Around ${location}` : "Nowhere chosen yet"}
            />
          </Row>
        )}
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
          {view.mailbox && !view.mailbox.disconnected ? (
            <Button asChild variant="outline" size="sm">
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
        </Row>
      </CardContent>
    </Card>
  );
}
