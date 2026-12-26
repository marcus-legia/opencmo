"use client";

import { creditsText, priceLabel, priceText } from "@/lib/billing/credits";
import { Fragment, useState } from "react";

import { Button, Chip, TableWrap, type ChipTone } from "@/components/ui";
import type { BrainScreen as Data, Learned, Measure, OrderRow } from "@/lib/screens/brain";
import { DEPARTMENT_LABEL } from "@/lib/screens/common";
import { cn } from "@/lib/utils";

import { shortDate } from "../format";
import { Panel } from "../parts";
import { TeamSteps } from "../studio/StudioScreen";

/** The Brain's three views, shown as panes of the Context drawer (`components/today/panes.tsx`). */
export type Tab = "week" | "memory" | "past";

const KIND_LABEL: Record<Learned["kind"], string> = {
  lesson: "Lesson",
  rule: "Rule",
  skip_reason: "Skip reason",
  goal_result: "Goal",
  memory: "Memory",
};

const STATE_TONE: Record<OrderRow["state"], ChipTone> = {
  queued: "idle",
  running: "running",
  waiting_founder: "waiting",
  waiting_order: "idle",
  deferred: "idle",
  done: "posted",
  failed: "stuck",
  cancelled: "idle",
};

export function BrainBody({ data, tab }: { data: Data; tab: Tab }) {
  // Deleting a note waits for the corrections RPC (brain B0); until then it only hides the row.
  const [learned, setLearned] = useState(data.learned);
  const forget = (id: string) => setLearned((all) => all.filter((note) => note.id !== id));
  const { week } = data;
  const checkAt = week.nextCheckAt
    ? new Date(week.nextCheckAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : null;

  if (tab === "week") {
    return (
      <div className="flex flex-wrap items-start gap-5" data-split>
        <Panel id="brain-orders"
          className="min-w-0 flex-[999_1_600px]"
          title={week.goal ? `Orders · goal: ${week.goal}` : "Orders"}
          actions={
            <span className="text-[13px] text-muted-foreground">
              {week.done} of {week.total} done · {creditsText(week.credits.used)} of {priceLabel(week.credits.budget)}
            </span>
          }
          foot={`${checkAt ? `The daily check runs at ${checkAt}. ` : ""}Only a stuck order costs a replan.`}
        >
          {data.orders.length ? (
            <OrdersTable orders={data.orders} />
          ) : (
            <p className="px-[18px] py-4 text-muted-foreground">No orders yet. The Brain plans the week on Monday, or when you set a goal.</p>
          )}
        </Panel>
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
          <Panel id="brain-measures" title="Measures" sub="This week, against last week. A dash: nothing to count yet.">
            <MeasureList measures={data.measures} />
          </Panel>
          <Panel id="brain-learned-lately" title="Learned lately" sub="Each note shows where it came from. Delete any.">
            <MemoryList notes={learned.slice(0, 4)} onForget={forget} />
          </Panel>
        </div>
      </div>
    );
  }

  if (tab === "memory") {
    return (
      <Panel id="brain-memory"
        title="Memory"
        sub="Lessons from results, rules from your edits, reasons you skipped things. Newer notes win; delete any you don't agree with."
      >
        {learned.length ? (
          <MemoryList notes={learned} onForget={forget} />
        ) : (
          <p className="px-[18px] py-4 text-muted-foreground">Nothing learned yet. Notes appear after your first week of approvals.</p>
        )}
      </Panel>
    );
  }

  return (
    <Panel id="brain-past-weeks" title="Past weeks" sub="Each Sunday the Brain closes the week against its goal.">
      {data.pastWeeks.length ? (
        <TableWrap label="Past weeks">
          <table className="w-full border-collapse text-[13px] [&_th]:text-left [&_th]:align-bottom [&_th]:text-[12.5px] [&_th]:font-medium [&_th]:text-subtle [&_td]:border-t [&_td]:align-top [&_tr[data-stuck]_td]:bg-destructive-wash [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-5 min-w-[620px] [&_th]:px-2 [&_th]:py-2.5 [&_td]:px-2 [&_td]:py-3">
            <thead>
              <tr>
                <th>Week of</th>
                <th>Goal</th>
                <th>Orders done</th>
                <th>Credits</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {data.pastWeeks.map((w) => (
                <tr key={w.week}>
                  <td className="font-mono tabular-nums">{shortDate(`${w.week}T12:00:00Z`)}</td>
                  <td>
                    <b className="font-semibold">{w.goal ?? "No goal set"}</b>
                  </td>
                  <td className="font-mono tabular-nums">
                    {w.done} / {w.total}
                  </td>
                  <td className="font-mono tabular-nums">
                    {creditsText(w.credits.used)} / {creditsText(w.credits.budget)}
                  </td>
                  <td>{w.result}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      ) : (
        <p className="px-[18px] py-4 text-muted-foreground">Your first week closes on Sunday.</p>
      )}
    </Panel>
  );
}

function due(order: OrderRow): string {
  if (order.dueText) return order.dueText;
  if (!order.dueAt) return "—";
  return new Date(order.dueAt).toLocaleDateString("en-GB", { weekday: "short" });
}

/** Parents come before their children in `orders`; depth comes from following `parentId`. */
function OrdersTable({ orders }: { orders: OrderRow[] }) {
  const byParent = new Map<string | null, OrderRow[]>();
  for (const order of orders) {
    const list = byParent.get(order.parentId) ?? [];
    list.push(order);
    byParent.set(order.parentId, list);
  }
  const ids = new Set(orders.map((o) => o.id));
  // An order whose parent is not in the list (a filtered view) shows at the top level.
  const roots = orders.filter((o) => o.parentId === null || !ids.has(o.parentId));
  const rows = (list: OrderRow[], depth: number): React.ReactNode =>
    list.map((order) => {
      const stuck = order.state === "failed";
      return (
        <Fragment key={order.id}>
          <tr data-stuck={stuck || undefined}>
            <td>
              <span className={depth ? "inline-block" : "font-semibold"} style={depth ? { paddingLeft: depth * 20 } : undefined}>
                {depth ? <span aria-hidden="true">↳ </span> : null}
                {depth ? <span className="sr-only">Part of the order above: </span> : null}
                {order.title}
              </span>
              {order.steps?.length ? <TeamSteps steps={order.steps} compact /> : null}
            </td>
            <td>{DEPARTMENT_LABEL[order.department]}</td>
            <td className="font-mono tabular-nums">{due(order)}</td>
            <td className={cn("font-mono tabular-nums", stuck && "text-destructive")} data-label="credits">
              {order.credits.used} / {order.credits.budget}
            </td>
            <td>
              <span className="inline-flex items-center gap-2.5">
                <Chip tone={STATE_TONE[order.state]}>{order.stateText}</Chip>
                {order.approvalId && (order.state === "failed" || order.state === "waiting_founder") && (
                  <a href={`/app/inbox/${encodeURIComponent(order.approvalId)}`}>Open</a>
                )}
              </span>
            </td>
          </tr>
          {rows(byParent.get(order.id) ?? [], depth + 1)}
        </Fragment>
      );
    });
  return (
    <TableWrap label="Orders this week">
      <table className="w-full border-collapse text-[13px] [&_th]:text-left [&_th]:align-bottom [&_th]:text-[12.5px] [&_th]:font-medium [&_th]:text-subtle [&_td]:border-t [&_td]:align-top [&_tr[data-stuck]_td]:bg-destructive-wash [&_:is(th,td):first-child]:pl-5 [&_:is(th,td):last-child]:pr-5 min-w-[620px] [&_th]:px-2 [&_th]:py-2.5 [&_td]:px-2 [&_td]:py-3 [&_td:first-child]:min-w-[260px] max-[600px]:min-w-0 max-[600px]:[&_thead]:sr-only max-[600px]:[&_tr]:grid max-[600px]:[&_tr]:grid-cols-[auto_auto_auto_1fr] max-[600px]:[&_tr]:items-center max-[600px]:[&_tr]:gap-x-3 max-[600px]:[&_tr]:gap-y-1 max-[600px]:[&_tr]:border-t max-[600px]:[&_tr]:border-muted max-[600px]:[&_tr]:px-5 max-[600px]:[&_tr]:py-3 max-[600px]:[&_tbody_tr:first-child]:border-t-0 max-[600px]:[&_tr[data-stuck]]:bg-destructive-wash max-[600px]:[&_tr[data-stuck]_td]:bg-transparent max-[600px]:[&_td]:border-0 max-[600px]:[&_td]:p-0! max-[600px]:[&_td]:text-[13px] max-[600px]:[&_td:first-child]:col-span-full max-[600px]:[&_td:first-child]:min-w-0 max-[600px]:[&_td:first-child]:text-sm max-[600px]:[&_td:is(:nth-child(2),:nth-child(3))]:text-muted-foreground max-[600px]:[&_td:is(:nth-child(2),:nth-child(3),:nth-child(4))]:whitespace-nowrap max-[600px]:[&_td[data-label]]:after:ml-1 max-[600px]:[&_td[data-label]]:after:text-muted-foreground max-[600px]:[&_td[data-label]]:after:content-[attr(data-label)] max-[600px]:[&_td:last-child]:justify-self-end max-[600px]:[&_td:last-child>span]:flex-wrap max-[600px]:[&_td:last-child>span]:justify-end">
        <thead>
          <tr>
            <th>Order</th>
            <th>Who</th>
            <th>Due</th>
            <th>Credits</th>
            <th>State</th>
          </tr>
        </thead>
        <tbody>{rows(roots, 0)}</tbody>
      </table>
    </TableWrap>
  );
}

function MemoryList({ notes, onForget }: { notes: Learned[]; onForget: (id: string) => void }) {
  return (
    <div className="[&>*+*]:border-t">
      {notes.map((note) => (
        <div key={note.id} className="flex flex-col gap-0.5 px-5 py-3.5 group/memory relative pr-5 [&_b]:font-semibold [@media(hover:none)]:pr-[88px]">
          <span className="text-[12.5px] text-subtle">
            {KIND_LABEL[note.kind]} · {note.scope}
          </span>
          <b>{note.text}</b>
          <span className="text-[13px] text-muted-foreground">{note.source}</span>
          {note.deletable && (
            <Button compact variant="quiet" className="absolute top-2 right-2 opacity-0 group-hover/memory:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100" aria-label={`Delete note: ${note.text}`} onClick={() => onForget(note.id)}>
              Delete
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

const MEASURE_LABEL: Record<Measure["key"], string> = {
  plan_accepted: "Plans accepted as is",
  drafts_as_is: "Drafts approved as is",
  orders_on_time: "Orders on time",
  credits_per_approved: "Credits per approved",
  replans: "Replans",
};

function measureValue(m: Measure): string | null {
  if (m.value === null) return null;
  return m.unit === "percent" ? `${m.value}%` : m.unit === "credits" ? priceText(m.value) : String(m.value);
}

/** Up is good for every measure but credits and replans, where falling is the target. */
function measureDelta(m: Measure): { label: string; direction: "up" | "down" | "flat" } | null {
  if (m.change === null) return null;
  const sign = m.change > 0 ? "+" : m.change < 0 ? "−" : "±";
  const size = Math.abs(m.change);
  const label = `${sign}${m.unit === "percent" ? `${size} pts` : m.unit === "credits" ? priceText(size) : size} vs last week`;
  const better = m.key === "credits_per_approved" || m.key === "replans" ? m.change < 0 : m.change > 0;
  return { label, direction: m.change === 0 ? "flat" : better ? "up" : "down" };
}

function MeasureList({ measures }: { measures: Measure[] }) {
  return (
    <div className="[&>*+*]:border-t" data-testid="brain-measures">
      {measures.map((m) => {
        const delta = measureDelta(m);
        return (
          <div key={m.key} className="flex flex-col gap-0.5 px-5 py-3.5">
            <span className="text-[12.5px] text-subtle">{MEASURE_LABEL[m.key]}</span>
            <span>
              <b>{measureValue(m) ?? "–"}</b>
              {m.note ? <span className="text-[13px] text-muted-foreground"> · {m.note}</span> : null}
            </span>
            <span className="text-[13px] text-muted-foreground">
              {delta ? <span className={delta.direction === "up" ? "text-xs text-success" : delta.direction === "down" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{delta.label}</span> : null}
              {delta ? " · " : ""}Target: {m.target.toLowerCase()}
            </span>
          </div>
        );
      })}
    </div>
  );
}
