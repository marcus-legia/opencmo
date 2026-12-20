"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { api } from "@/components/clipping/api";
import { useShellState } from "@/components/shell-v2/ShellState";

import { DOCUMENT_KINDS, type DocumentKind } from "@/lib/cmo/documents";
import { BODY_SHAPES, HOOK_FORMULAS, MEASURED_SHAPES } from "@/lib/cmo/writer/hooks";

import { ContextDrawer, DOC_ROWS, isDocId, missingDocument, type DocId } from "./ContextDrawer";
import { CompanyLogo } from "./company-logo";
import { siteLabel, useWorkspace } from "./workspace";
import { LEFT_COLUMN } from "./frame";

import { iconSm, meter } from "@/components/shadcn/classes";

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
 * The Context column (redesign 2026-11-19): what Ferreto knows about the business, one card for its documents, the
 * week's goal and the competitors. A document opens the Context drawer (`?doc=`), which lists all of them.
 */
/** `onClose`: on a phone the column is a sheet opened from the top bar (wave 4 C1); the button that folds it again. */
const HOOK_COUNT = MEASURED_SHAPES.length + HOOK_FORMULAS.length + BODY_SHAPES.length;

export function ContextColumn({ goal, onClose }: { goal: { text: string | null; done: number; total: number } | null; onClose?: () => void }) {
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
  const docCount = DOC_ROWS.length;
  const kept = useKeptCompetitors();
  // The competitors the founder keeps in Research (wave 3); before any, the ones the Competitors document names.
  const rivals = kept?.length
    ? kept.map((c) => ({ key: c.id, name: c.name, site: c.site }))
    : ws.competitors.map((c) => ({ key: c.name, name: c.name || siteLabel(c.website) || "?", site: c.website }));
  const pct = goal && goal.total > 0 ? Math.round((goal.done / goal.total) * 100) : 0;

  // Blank until the workspace loads: a placeholder name and letter would flash before the real product.
  const name = ws.ready ? (ws.name ?? site ?? "Your business") : "";
  const ICON = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <aside className={LEFT_COLUMN} id="td-context" aria-label="Context">
      {onClose ? (
        <button type="button" className="size-7 cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none max-sm:size-11 hidden max-sm:sticky max-sm:top-0 max-sm:z-[1] max-sm:float-right max-sm:-mt-2 max-sm:-mr-1 max-sm:ml-2 max-sm:inline-flex max-sm:size-11 max-sm:bg-card" aria-label="Close context" onClick={onClose}>
          <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      ) : null}
      {/* The product, by its own logo (owner, 2026-11-23: fewer words; the summary lives in the Product document). */}
      <div className="mb-3 flex items-center gap-2.5 py-1.5 pr-1 pl-1.5 [&_b]:truncate [&_b]:text-[15.5px] [&_b]:font-semibold" data-testid="context-product">
        <CompanyLogo name={name} site={ws.site} size={32} />
        <span style={{ flex: "1", minWidth: "0", display: "flex", flexDirection: "column", gap: "2px" }}>
          <b>{name}</b>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {site ? <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{site}</span> : null}
            {site && ws.category ? <span aria-hidden="true">·</span> : null}
            {ws.category ? <span style={{ flex: "0 0 auto" }}>{ws.category}</span> : null}
          </span>
        </span>
        <button type="button" className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none max-sm:size-11" aria-label="Edit context" title="Edit context" onClick={() => openDoc("product")}>
          <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
          </svg>
        </button>
      </div>

      {/* Your business and Library side by side. */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md border bg-transparent px-2.5 py-2 text-left text-foreground no-underline [font:inherit] hover:bg-accent focus-visible:shadow-[var(--focus)] focus-visible:outline-none aria-[current=page]:border-primary max-sm:min-h-11 [&>svg]:size-4 [&>svg]:flex-none [&>svg]:fill-none [&>svg]:stroke-current [&>svg]:text-muted-foreground [&>svg]:[stroke-width:1.8] [&>svg]:[stroke-linecap:round] [&>svg]:[stroke-linejoin:round] [&>span]:flex [&>span]:min-w-0 [&>span]:flex-col [&>span]:leading-[1.25] [&_b]:text-[13px] [&_b]:font-semibold"
          onClick={() => router.push(`/app/business${missing ? `?d=${missing}` : ""}`)}
          data-testid="context-documents"
          title={missing ? "Your business: one document still to write" : `Your business: ${docCount} documents every step reads`}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="7" width="18" height="13" rx="2" />
            <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          </svg>
          <span>
            <b>Business</b>
            <span className="text-xs text-subtle tabular-nums" style={{ color: missing ? "var(--warn)" : undefined }}>{missing ? "1 to write" : docCount}</span>
          </span>
          {DOC_ROWS.some((row) => (DOCUMENT_KINDS as readonly string[]).includes(row.id) && isToday(ws.documents[row.id as DocumentKind]?.at)) ? <span className="relative inline-block size-1.5 rounded-full bg-success after:absolute after:-inset-[3px] after:animate-live after:rounded-full after:bg-success after:opacity-35 after:content-[''] motion-reduce:after:animate-none" title="Updated today" style={{ marginLeft: "auto" }}></span> : null}
        </button>
        <a href="/app/library" className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md border bg-transparent px-2.5 py-2 text-left text-foreground no-underline [font:inherit] hover:bg-accent focus-visible:shadow-[var(--focus)] focus-visible:outline-none aria-[current=page]:border-primary max-sm:min-h-11 [&>svg]:size-4 [&>svg]:flex-none [&>svg]:fill-none [&>svg]:stroke-current [&>svg]:text-muted-foreground [&>svg]:[stroke-width:1.8] [&>svg]:[stroke-linecap:round] [&>svg]:[stroke-linejoin:round] [&>span]:flex [&>span]:min-w-0 [&>span]:flex-col [&>span]:leading-[1.25] [&_b]:text-[13px] [&_b]:font-semibold" data-testid="context-library" aria-current={pathname === "/app/library" ? "page" : undefined} title="Library: the hooks your agents write from">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14ZM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
          </svg>
          <span>
            <b>Library</b>
            {/* The hooks every agent writes from (2026-12-20); it counted the Sales conversations until Sales was deleted. */}
            <span className="text-xs text-subtle tabular-nums">
              {HOOK_COUNT}
              <span className="sr-only"> hooks and post shapes</span>
            </span>
          </span>
        </a>
      </div>

      {/* The week: its goal and how far along it is. The funnel above it (found, replied, answered back, signed up)
          went with the Sales scan on 2026-12-18: nothing counts those steps now. */}
      <div className="mt-4 border-t pt-3" data-testid="context-week">
        <div className="mb-2 flex items-center justify-between px-1 [&>h2]:m-0 [&>h2]:text-[13px] [&>h2]:font-semibold [&>h2]:tracking-[-0.1px] [&>h2]:text-foreground [&_a]:inline-flex [&_a]:items-center [&_a]:gap-1 [&_a]:rounded-sm [&_a]:text-xs [&_a]:text-muted-foreground [&_a]:no-underline [&_a:hover]:text-foreground [&_a:focus-visible]:shadow-[var(--focus)] [&_a:focus-visible]:outline-none max-sm:[&_a]:min-h-11">
          <h2>This week</h2>
          <a href="/app/analytics" aria-label="Analytics" title="Analytics">
            <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "15px", height: "15px", ...ICON }}>
              <path d="M3 3v18h18M7 15l4-4 3 3 5-6" />
            </svg>
          </a>
        </div>
        <div className="mb-2 flex items-center gap-2 px-1 pt-2 text-xs text-muted-foreground [&_b]:font-semibold [&_b]:text-foreground [&_b]:tabular-nums" title={goal?.text ? `Goal: ${goal.text}` : "No goal yet. It comes with the week's plan."}>
          <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "14px", height: "14px", flex: "0 0 auto", ...ICON }}>
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="5" />
            <circle cx="12" cy="12" r="1" />
          </svg>
          {goal && goal.total > 0 ? (
            <>
              <span className={meter} aria-hidden="true">
                <span style={{ width: `${Math.max(pct, 3)}%` }}></span>
              </span>
              <b>
                {goal.done}/{goal.total}
              </b>
              <span className="sr-only">of this week's goal done</span>
            </>
          ) : (
            <span>No goal yet</span>
          )}
        </div>
      </div>

      <div className="mt-4 border-t pt-3" data-testid="context-competitors">
        <div className="mb-2 flex items-center justify-between px-1 [&>h2]:m-0 [&>h2]:text-[13px] [&>h2]:font-semibold [&>h2]:tracking-[-0.1px] [&>h2]:text-foreground [&_a]:inline-flex [&_a]:items-center [&_a]:gap-1 [&_a]:rounded-sm [&_a]:text-xs [&_a]:text-muted-foreground [&_a]:no-underline [&_a:hover]:text-foreground [&_a:focus-visible]:shadow-[var(--focus)] [&_a:focus-visible]:outline-none max-sm:[&_a]:min-h-11">
          <h2>
            Competitors{" "}
            <span className="text-[12.5px] text-subtle" style={{ marginLeft: "4px" }}>
              {ws.ready ? rivals.length : ""}
            </span>
          </h2>
          <a href="/app/research" aria-label="Research" title="Research">
            <svg viewBox="0 0 24 24" aria-hidden="true" style={{ width: "15px", height: "15px", ...ICON }}>
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </a>
        </div>
        <ul className="m-0 flex list-none flex-col p-0">
          <li className="flex min-h-[30px] min-w-0 items-center gap-2 rounded-sm p-1 text-[13.5px] text-foreground">
            <CompanyLogo name={name} site={ws.site} size={20} />
            <span className="min-w-0 flex-auto truncate font-semibold">{name}</span>
            <span className="flex-none text-xs text-subtle">You</span>
          </li>
          {rivals.slice(0, 8).map((c) => (
            <li key={c.key} className="flex min-h-[30px] min-w-0 items-center gap-2 rounded-sm p-1 text-[13.5px] text-foreground">
              <CompanyLogo name={c.name} site={c.site} size={20} />
              <span className="min-w-0 flex-auto truncate">{c.name}</span>
            </li>
          ))}
        </ul>
        {rivals.length > 8 ? (
          <a href="/app/research" className="inline-flex rounded-sm p-1 text-xs text-primary-text no-underline hover:underline focus-visible:shadow-[var(--focus)] focus-visible:outline-none max-sm:min-h-11 max-sm:items-center">
            {rivals.length - 8} more
          </a>
        ) : ws.ready && kept !== null && rivals.length === 0 ? (
          <a href="/app/research" className="inline-flex rounded-sm p-1 text-xs text-primary-text no-underline hover:underline focus-visible:shadow-[var(--focus)] focus-visible:outline-none max-sm:min-h-11 max-sm:items-center">
            Add the tools your customers compare you with
          </a>
        ) : null}
      </div>
      {isDocId(doc) ? <ContextDrawer doc={doc} edit={editing} onClose={() => router.push(pathname, { scroll: false })} onOpen={openDoc} /> : null}
    </aside>
  );
}
