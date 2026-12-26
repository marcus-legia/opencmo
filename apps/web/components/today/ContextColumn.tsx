"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { api } from "@/components/clipping/api";
import { useShellState } from "@/components/shell-v2/ShellState";

import { DOCUMENT_KINDS, type DocumentKind } from "@/lib/cmo/documents";

import type { AgentCard } from "@/lib/screens/dashboard";

import { ContextDrawer, DOC_ROWS, isDocId, missingDocument, type DocId } from "./ContextDrawer";
import { CompanyLogo } from "./company-logo";
import { siteLabel, useWorkspace } from "./workspace";
import { LEFT_COLUMN } from "./frame";
import { SideAgents } from "./SideAgents";

import { iconSm } from "@/components/shadcn/classes";
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@/components/shadcn/sidebar";
import { cn } from "@/lib/utils";

const ICON_BUTTON =
  "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none max-sm:size-11";
/** A menu row's icon sits in the same 32 px column as the agents' tiles, so every name starts on one line. */
const ROW_ICON = "flex w-8 shrink-0 justify-center text-muted-foreground group-has-[[data-active=true]]/menu-item:text-primary-text [&>svg]:size-[17px] [&>svg]:fill-none [&>svg]:stroke-current [&>svg]:[stroke-linecap:round] [&>svg]:[stroke-linejoin:round] [&>svg]:[stroke-width:1.8]";
/** Competitors shown before "more": the agents above them keep the column to about one screen. */
const RIVALS_SHOWN = 5;

const MORE_LINK = "ml-[42px] inline-flex self-start rounded-sm px-2 py-1 text-xs text-primary-text no-underline hover:underline focus-visible:shadow-[var(--focus)] focus-visible:outline-none max-sm:min-h-11 max-sm:items-center";

/** How far along the week is: a ring that fills, green once everything is done. */
function WeekRing({ done, total }: { done: number; total: number }) {
  const share = Math.min(1, done / total);
  const round = 2 * Math.PI * 16;
  return (
    <svg viewBox="0 0 40 40" className={cn("size-10 shrink-0 -rotate-90 fill-none [stroke-width:4.5]", share === 1 ? "text-success" : "text-primary")} aria-hidden="true">
      <circle cx="20" cy="20" r="16" className="stroke-current opacity-15" />
      {done > 0 ? <circle cx="20" cy="20" r="16" className="stroke-current transition-[stroke-dashoffset] duration-500 motion-reduce:transition-none" strokeLinecap="round" strokeDasharray={round} strokeDashoffset={round * (1 - share)} /> : null}
    </svg>
  );
}

const isToday = (iso: string | undefined) => (iso ? new Date(iso).toDateString() === new Date().toDateString() : false);

/** The competitors kept in Research, read once per change of work (an Add in Research reloads the shell's version). */
function useKeptCompetitors(): { id: string; name: string; site: string }[] | null {
  const [list, setList] = useState<{ id: string; name: string; site: string }[] | null>(null);
  const { workVersion } = useShellState();
  const pathname = usePathname();
  useEffect(() => {
    let alive = true;
    api<{ competitors: { id: string; name: string; site: string }[] }>("/research/competitors")
      .then((r) => alive && setList(r.competitors))
      .catch(() => {
        // The document's list stays shown.
      });
    return () => {
      alive = false;
    };
  }, [workVersion, pathname]);
  return list;
}

/**
 * The left column (redesign 2026-12-27, a sidebar rather than a list of facts): the business, the agents, what Ferreto
 * knows, the week's goal and the competitors. A document opens the Context drawer (`?doc=`), which lists all of them.
 *
 * `onClose`: on a phone the column is a sheet opened from the top bar (wave 4 C1). The button folds it again, and so
 * does following one of its links.
 */
export function ContextColumn({
  goal,
  agents,
  email,
  onClose,
}: {
  goal: { text: string | null; done: number; total: number } | null;
  agents: AgentCard[];
  email: { toAnswer: number; ready: number } | null;
  onClose?: () => void;
}) {
  const ws = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const doc = params.get("doc");
  const editing = params.get("edit") === "1";
  // The drawer opens over the feed; `edit=1` opens the document's form. One URL, so Back closes it.
  // Over the view the founder is on (Feed, Calendar, Sales, Analytics): closing it leaves them where they were.
  const pathname = usePathname() ?? "/app";
  const openDoc = (id: DocId, edit = false) => router.push(`${pathname}?doc=${id}${edit ? "&edit=1" : ""}`, { scroll: false });
  const missing = ws.ready ? missingDocument(ws.documents) : null;
  const site = siteLabel(ws.site);
  const kept = useKeptCompetitors();
  // The competitors the founder keeps in Research (wave 3); before any, the ones the Competitors document names.
  const rivals = kept?.length
    ? kept.map((c) => ({ key: c.id, name: c.name, site: c.site }))
    : ws.competitors.map((c) => ({ key: c.name, name: c.name || siteLabel(c.website) || "?", site: c.website }));

  // Blank until the workspace loads: a placeholder name and letter would flash before the real product.
  const name = ws.ready ? (ws.name ?? site ?? "Your business") : "";
  const updatedToday = DOC_ROWS.some((row) => (DOCUMENT_KINDS as readonly string[]).includes(row.id) && isToday(ws.documents[row.id as DocumentKind]?.at));
  return (
    <aside className={cn(LEFT_COLUMN, "[&_h2]:m-0")} id="td-context" aria-label="Context">
      {onClose ? (
        <button type="button" className={cn(ICON_BUTTON, "hidden max-sm:sticky max-sm:top-0 max-sm:z-[1] max-sm:float-right max-sm:-mt-1 max-sm:-mr-1 max-sm:ml-1 max-sm:inline-flex max-sm:bg-card")} aria-label="Close context" onClick={onClose}>
          <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      ) : null}
      {/* The product, by its own logo (owner, 2026-11-23: fewer words; the summary lives in the Product document). */}
      <div className="flex items-center gap-2.5 py-1 pr-1 pl-2" data-testid="context-product">
        <CompanyLogo name={name} site={ws.site} size={36} />
        <span className="flex min-w-0 flex-auto flex-col">
          <b className="truncate text-[15px] font-semibold tracking-[-0.2px]">{name}</b>
          <span className="truncate text-xs text-muted-foreground">{[site, ws.category].filter(Boolean).join(" · ")}</span>
        </span>
        <button type="button" className={ICON_BUTTON} aria-label="Edit context" title="Edit context" onClick={() => openDoc("product")}>
          <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
          </svg>
        </button>
      </div>

      <div className="mt-3 flex flex-col gap-3">
        <SideAgents agents={agents} email={email} onNavigate={onClose} />

        <SidebarGroup>
          <SidebarGroupLabel asChild>
            <h2>Workspace</h2>
          </SidebarGroupLabel>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={pathname === "/app/business"}>
                <Link
                  href={`/app/business${missing ? `?d=${missing}` : ""}`}
                  onClick={onClose}
                  data-testid="context-documents"
                  title={missing ? "Your business: one document still to write" : `Your business: ${DOC_ROWS.length} documents every step reads`}
                >
                  <span className={ROW_ICON}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <rect x="3" y="7" width="18" height="13" rx="2" />
                      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                    </svg>
                  </span>
                  <span className="shrink-0">Business</span>
                  {updatedToday ? <span className="ml-auto min-w-0 truncate text-xs font-normal text-success">Updated today</span> : null}
                  {missing ? <SidebarMenuBadge className="ml-auto bg-warning-wash text-warning">1 to write</SidebarMenuBadge> : null}
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={pathname === "/app/library"}>
                <Link href="/app/library" onClick={onClose} data-testid="context-library" title="Library: post ideas and templates">
                  <span className={ROW_ICON}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14ZM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
                    </svg>
                  </span>
                  <span className="shrink-0">Library</span>
                  <span className="ml-auto min-w-0 truncate text-xs font-normal text-subtle">Post ideas</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>

        {/* The week: its goal and how far along it is. The funnel above it (found, replied, answered back, signed up)
            went with the Sales scan on 2026-12-18: nothing counts those steps now. */}
        {goal && goal.total > 0 ? (
          <Link
            href="/app/analytics"
            onClick={onClose}
            className="flex items-center gap-3 rounded-lg border bg-background p-3 text-foreground no-underline transition-colors hover:border-input hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
            title={goal.text ? `Goal: ${goal.text}` : "Analytics"}
            data-testid="context-week"
          >
            <WeekRing done={goal.done} total={goal.total} />
            <span className="flex min-w-0 flex-auto flex-col gap-0.5">
              <span className="text-[13px] font-semibold tabular-nums">
                {goal.done} of {goal.total} done this week
              </span>
              {goal.text ? <span className="line-clamp-2 text-xs leading-snug text-muted-foreground">{goal.text}</span> : null}
            </span>
          </Link>
        ) : null}

        <SidebarGroup data-testid="context-competitors">
          <SidebarGroupLabel className="justify-between pr-1">
            <h2 className="text-xs font-medium">
              Competitors {ws.ready && rivals.length ? <span className="ml-1 font-normal text-subtle tabular-nums">{rivals.length}</span> : null}
            </h2>
            <Link href="/app/research" onClick={onClose} className={cn(ICON_BUTTON, "no-underline")} aria-label="Research" title="Research">
              <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </Link>
          </SidebarGroupLabel>
          <ul className="m-0 flex list-none flex-col p-0">
            {rivals.slice(0, RIVALS_SHOWN).map((c) => (
              <li key={c.key} className="flex h-8 min-w-0 items-center gap-2.5 px-2 text-[13.5px] text-foreground">
                <span className="flex w-8 shrink-0 justify-center">
                  <CompanyLogo name={c.name} site={c.site} size={20} />
                </span>
                <span className="min-w-0 flex-auto truncate">{c.name}</span>
              </li>
            ))}
          </ul>
          {rivals.length > RIVALS_SHOWN ? (
            <Link href="/app/research" onClick={onClose} className={MORE_LINK}>
              {rivals.length - RIVALS_SHOWN} more
            </Link>
          ) : ws.ready && kept !== null && rivals.length === 0 ? (
            <Link href="/app/research" onClick={onClose} className={cn(MORE_LINK, "ml-0")}>
              Add who your customers compare you with
            </Link>
          ) : null}
        </SidebarGroup>
      </div>
      {isDocId(doc) ? <ContextDrawer doc={doc} edit={editing} onClose={() => router.push(pathname, { scroll: false })} onOpen={openDoc} /> : null}
    </aside>
  );
}
