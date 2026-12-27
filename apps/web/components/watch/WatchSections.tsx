"use client";

import { useState, type ReactNode } from "react";

import { Icon } from "@/components/icons";
import { ago } from "@/components/screens/format";
import { Button } from "@/components/shadcn/button";
import { cardSurfaceClassName } from "@/components/shadcn/card";
import { chip } from "@/components/shadcn/classes";
import { useShellState } from "@/components/shell-v2/ShellState";
import { CompanyLogo } from "@/components/today/company-logo";
import { priceLabel } from "@/lib/billing/credits";
import { cn } from "@/lib/utils";
import { CHANGE_LABEL, signalText, whyLine, worthWriting, type WatchChange, type WatchCustomer, type WatchIdea, type WatchView } from "@/lib/watch/view";

import type { WatchAction } from "./useWatch";

type Props = { view: WatchView; busy: ReadonlySet<string>; run: (body: WatchAction, done?: string) => void };

const FEW = 6;
const LINK = "text-inherit underline decoration-border underline-offset-2 hover:decoration-current";

/** A titled card with rows, the first few until the founder asks for all. */
function Rows<T>({ id, title, note, items, row, empty, testId }: { id: string; title: string; note: string; items: T[]; row: (item: T) => ReactNode; empty: string; testId: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, FEW);
  return (
    <section aria-labelledby={id} className={cn(cardSurfaceClassName, "min-w-0 overflow-hidden")} data-testid={testId}>
      <div className="flex flex-col gap-0.5 border-b px-5 py-4 max-sm:px-4">
        <h2 id={id} className="m-0 flex items-baseline gap-2 text-base leading-snug font-semibold tracking-tight">
          {title}
          {items.length ? <span className="text-[13px] font-normal text-muted-foreground tabular-nums">{items.length}</span> : null}
        </h2>
        <p className="m-0 text-[13px] leading-normal text-muted-foreground">{note}</p>
      </div>
      {items.length ? (
        <ul className="m-0 list-none divide-y p-0">{shown.map(row)}</ul>
      ) : (
        <p className="m-0 px-5 py-8 text-center text-sm text-balance text-muted-foreground max-sm:px-4">{empty}</p>
      )}
      {items.length > FEW ? (
        <div className="border-t p-1.5 text-center">
          <Button variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show all ${items.length}`}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function CustomerRow({ c, busy, run }: { c: WatchCustomer; busy: boolean; run: Props["run"] }) {
  return (
    <li className="flex items-start gap-3.5 px-5 py-4 max-sm:flex-wrap max-sm:px-4" data-testid="watch-customer">
      <CompanyLogo name={c.name} site={c.site} size={36} />
      <div className="flex min-w-0 flex-auto flex-col gap-1.5 max-sm:basis-[calc(100%-50px)]">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="text-sm font-semibold [overflow-wrap:anywhere]">{c.name}</span>
          {c.site && c.site !== c.name ? (
            <a className={cn(LINK, "text-[13px] text-muted-foreground")} href={`https://${c.site}`} target="_blank" rel="noopener noreferrer nofollow">
              {c.site}
            </a>
          ) : null}
        </div>
        <p className="m-0 text-[13px] leading-snug text-muted-foreground">
          <a className={LINK} href={c.evidenceUrl} target="_blank" rel="noopener noreferrer nofollow" title={c.evidence}>
            {whyLine(c)}
          </a>
          {c.goneAt ? `, noticed ${ago(c.goneAt)}` : ""}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {c.goneAt ? (
            <span className={chip} data-tone="accent">
              Name removed
            </span>
          ) : null}
          {c.signals.map((s) => (
            <span key={s.id} className={chip}>
              {signalText(s)}
            </span>
          ))}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1 max-sm:w-full max-sm:pl-[50px]">
        {c.onList ? (
          <span className={chip} data-tone="ok">
            <Icon name="check" size={12} /> On your list
          </span>
        ) : (
          <Button size="sm" disabled={busy} onClick={() => run({ action: "add", customer: c.id }, `${c.name} is on your list. Ferreto checks for a working address, then writes a first email for you to read.`)}>
            Add to my list
          </Button>
        )}
        {c.onList ? null : (
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" disabled={busy} aria-label={`Hide ${c.name}`} title="Hide" onClick={() => run({ action: "hide", customer: c.id })}>
            <Icon name="x" size={15} />
          </Button>
        )}
      </div>
    </li>
  );
}

function ChangeRow({ e }: { e: WatchChange }) {
  return (
    <li className="flex flex-col gap-1 px-5 py-3.5 max-sm:px-4" data-testid="watch-change">
      <div className="flex min-w-0 items-center gap-2">
        <span className={chip} data-tone={e.kind === "price" || e.kind === "credit_gone" ? "accent" : undefined}>
          {CHANGE_LABEL[e.kind]}
        </span>
        <span className="min-w-0 truncate text-sm font-medium">{e.competitor}</span>
        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{ago(e.at)}</span>
      </div>
      <p className="m-0 line-clamp-3 text-[13px] leading-normal [overflow-wrap:anywhere]">{e.text}</p>
      <a className={cn(LINK, "w-fit max-w-full truncate text-xs text-muted-foreground")} href={e.url} target="_blank" rel="noopener noreferrer nofollow">
        {e.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
      </a>
    </li>
  );
}

function IdeaRow({ i, busy, keep, run }: { i: WatchIdea; busy: boolean; keep: (site: string) => void; run: Props["run"] }) {
  return (
    <li className="flex items-center gap-3 px-5 py-3.5 max-sm:flex-wrap max-sm:px-4" data-testid="watch-idea">
      <CompanyLogo name={i.name} site={i.site} size={32} />
      <div className="min-w-0 flex-auto max-sm:basis-[calc(100%-44px)]">
        <p className="m-0 truncate text-sm font-semibold">{i.name}</p>
        <p className="m-0 text-[13px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
          {i.businesses === 1 ? "Signed the website of" : `Signed ${i.businesses} websites, such as`} {i.examples.slice(0, 2).join(" and ")}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1 max-sm:pl-[44px]">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => keep(i.site)}>
          Watch
        </Button>
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" disabled={busy} aria-label={`Hide ${i.name}`} title="Hide" onClick={() => run({ action: "hide_idea", site: i.site })}>
          <Icon name="x" size={15} />
        </Button>
      </div>
    </li>
  );
}

/** Businesses that work with a competitor and have a reason to hear from the founder: the page's main list. */
export function WorthWriting({ view, busy, run }: Props) {
  const list = worthWriting(view.customers);
  const price = view.addPrice === null ? "" : ` Adding one costs up to ${priceLabel(view.addPrice)}. No working address, no charge.`;
  return (
    <Rows
      id="watch-worth"
      testId="watch-worth"
      title="Worth writing to"
      note={`Customers your competitors show in public, with something on their website you could fix.${price}`}
      items={list}
      row={(c) => <CustomerRow key={c.id} c={c} busy={busy.has(c.id)} run={run} />}
      empty={view.competitors.length ? "Nobody yet. Ferreto reads your competitors' public pages every week, then the websites of the customers they show." : "Add a competitor above and Ferreto looks at who they work for."}
    />
  );
}

export function Changes({ view }: { view: WatchView }) {
  return (
    <Rows
      id="watch-changes"
      testId="watch-changes"
      title="What changed"
      note="New prices, new words and new customers on their public pages."
      items={view.changes}
      row={(e) => <ChangeRow key={e.id} e={e} />}
      empty="No changes yet. The first reading is where it starts; what moves after that shows up here."
    />
  );
}

/** Competitors nobody searched for: agencies whose name is on the websites of businesses already on the list. */
export function Ideas({ view, busy, run, keep, adding }: Props & { keep: (site: string) => void; adding: boolean }) {
  if (!view.ideas.length) return null;
  return (
    <Rows
      id="watch-ideas"
      testId="watch-ideas"
      title="Agencies you may compete with"
      note="They signed the websites of businesses on your list."
      items={view.ideas}
      row={(i) => <IdeaRow key={i.site} i={i} busy={adding || busy.has(i.site)} keep={keep} run={run} />}
      empty=""
    />
  );
}

/** Also for an account that has used up its credits, where nothing else on the page catches the press. */
export function WatchLocked() {
  const { addCredits } = useShellState();
  return (
    <section className={cn(cardSurfaceClassName, "flex flex-col items-center gap-2 px-6 py-10 text-center")} data-testid="watch-locked">
      <h2 className="m-0 text-base font-semibold">See who your competitors work for</h2>
      <p className="m-0 max-w-[52ch] text-sm text-balance text-muted-foreground">
        Once your account has credits, Ferreto reads their public pages every week: price changes, new customers, and which of those customers have a website you could fix.
      </p>
      <Button className="mt-2" data-demo="ok" onClick={() => addCredits()}>
        Add credits
      </Button>
    </section>
  );
}
