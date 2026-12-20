"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { api, jsonBody } from "@/components/clipping/api";
import { DocumentForm, type Body } from "@/components/cmo/DocumentFields";
import { fillChat } from "@/components/dashboard/TodayBlock";
import { useShellState } from "@/components/shell-v2/ShellState";
import { useScreen } from "@/components/screens/useScreen";
import { DOCUMENTS, type DocumentKind } from "@/lib/cmo/documents";
import type { CmoState, DocumentRow } from "@/lib/cmo/state";

import { useWorkspace } from "./workspace";

import { buttonVariants } from "@/components/shadcn/button";
import { iconSm } from "@/components/shadcn/classes";

// The old Brain and Library parts, as panes: loaded only when one is open.
const BrainPane = dynamic(() => import("./panes").then((m) => m.BrainPane), { ssr: false, loading: () => <p className="text-[12.5px] text-subtle" style={{ marginTop: "16px" }}>Loading…</p> });
const LibraryPane = dynamic(() => import("./panes").then((m) => m.LibraryPane), { ssr: false, loading: () => <p className="text-[12.5px] text-subtle" style={{ marginTop: "16px" }}>Loading…</p> });

// The Brand Kit's editor draws a frame with the clip renderer: loaded only when the Brand Kit is open.
const BrandView = dynamic(() => import("@/components/clipping/web/BrandView").then((m) => m.BrandView), {
  ssr: false,
  loading: () => <p className="text-[12.5px] text-subtle" style={{ marginTop: "16px" }}>Loading your Brand Kit…</p>,
});

/** What used to be the Brain and Library pages, now panes of this drawer (`components/today/panes.tsx`). */
export type PaneId = "plan" | "learned" | "past" | "voice" | "skills";
export type DocId = DocumentKind | PaneId;

/** The five documents of the Context column, with who reads each (Main.dc.html). */
export const DOC_ROWS: { id: DocId; title: string; readBy: string; readers: string[] }[] = [
  { id: "product", title: "Product", readBy: "Read by every agent", readers: ["Every agent"] },
  { id: "strategy", title: "Strategy", readBy: "Planner, Writer", readers: ["Planner", "Writer", "Chat"] },
  { id: "competitors", title: "Competitors", readBy: "Research, Sales", readers: ["Research", "Sales"] },
  // Post plan is edited on Post › Plan with how often and the news days (owner, 2026-11-29), not here.
  // Wave 3 A4: Brand is a document now (voice and look); the editor's Brand Kit stays in the editor.
  { id: "brand", title: "Brand", readBy: "Writer, Sales", readers: ["Writer", "Sales"] },
];

type Row = { id: DocId; title: string; readBy: string; readers: string[] };

/** The drawer's other sections, after the documents: the CMO's week and memory (was Brain), how it writes (was Library). */
export const PANE_GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "Your week",
    rows: [
      { id: "plan", title: "This week's plan", readBy: "This week's goal, orders and measures", readers: [] },
      { id: "learned", title: "What it learned", readBy: "Lessons, rules from your edits", readers: [] },
      { id: "past", title: "Past weeks", readBy: "Each week against its goal", readers: [] },
    ],
  },
  {
    title: "How it writes",
    rows: [
      { id: "voice", title: "Voice", readBy: "Writer, Sales", readers: [] },
      { id: "skills", title: "Skills", readBy: "Writing recipes", readers: [] },
    ],
  },
];
const ROWS: Row[] = [...DOC_ROWS, ...PANE_GROUPS.flatMap((g) => g.rows)];
const PANES: ReadonlySet<string> = new Set(PANE_GROUPS.flatMap((g) => g.rows.map((row) => row.id)));

/** Whether `?doc=` names something this drawer shows. */
export const isDocId = (value: string | null): value is DocId => !!value && ROWS.some((row) => row.id === value);

/** The first document nobody has written yet, for the "+" of the Context column and the drawer; null when all are. */
export function missingDocument(written: Partial<Record<DocumentKind, unknown>>): DocumentKind | null {
  return (DOC_ROWS.find((r) => !written[r.id as DocumentKind])?.id as DocumentKind | undefined) ?? null;
}

const DocIcon = ({ current }: { current: boolean }) => (
  <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true" style={{ marginTop: "2px", color: current ? "var(--accent)" : "var(--muted)" }}>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
  </svg>
);

type Learned = { id: string; kind: string; scope: string; text: string; source: string };

function Field({ label, value }: { label: string; value: unknown }) {
  if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) return null;
  if (Array.isArray(value)) {
    const items = value.filter((v) => typeof v === "string" || (v && typeof v === "object"));
    return (
      <>
        <h3>{label}</h3>
        <ol style={{ margin: "0", paddingLeft: "20px" }}>
          {items.map((v, i) => (
            <li key={i}>
              {typeof v === "string"
                ? v
                : Object.values(v as Record<string, unknown>)
                    .filter((x) => typeof x === "string" && x)
                    .join(" · ")}
            </li>
          ))}
        </ol>
      </>
    );
  }
  return (
    <>
      <h3>{label}</h3>
      <p>{String(value)}</p>
    </>
  );
}

const ago = (iso: string) => {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return "today";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(d);
};

/**
 * The Context drawer (Context.dc.html): the documents on the left with what the CMO learned this week, the open document
 * over a scrim. Edit turns the document into its form right here and Save writes a new version: the founder never
 * leaves the feed (owner, 2026-11-10: fewer page jumps). The Brand Kit's own editor opens in the drawer too. "Ask your
 * CMO to change it" puts the request in the chat.
 */
export function ContextDrawer({ doc, edit = false, onClose, onOpen }: { doc: DocId; edit?: boolean; onClose: () => void; onOpen: (id: DocId, edit?: boolean) => void }) {
  const { focusChat, toast } = useShellState();
  const ws = useWorkspace();
  const [state, setState] = useState<CmoState | null>(null);
  const [draft, setDraft] = useState<Body | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [brain] = useScreen("brain");
  const [mounted, setMounted] = useState(false);
  // A failed read is not "nothing written": the form would then save an empty version over the real document.
  const [loadError, setLoadError] = useState(false);
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    setMounted(true);
    setLoadError(false);
    void api<CmoState>("/cmo/documents")
      .then(setState)
      .catch(() => setLoadError(true));
  }, [loads]);

  const editing = draft !== null;

  const row = ROWS.find((r) => r.id === doc)!;
  const pane = PANES.has(doc) ? (doc as PaneId) : null;
  const kind = pane ? null : (doc as DocumentKind);
  const written = kind ? state?.documents[kind] : undefined;
  const missing = state ? missingDocument(state.documents) : null;
  // Another document or pane while the form holds changes: ask before they are dropped.
  const changed = editing && kind !== null && JSON.stringify(draft) !== JSON.stringify(state?.documents[kind]?.body ?? {});
  const open = (id: DocId, withForm?: boolean) => {
    if (id !== doc && changed && !window.confirm("Leave without saving your changes?")) return;
    onOpen(id, withForm);
  };
  // Closing the drawer (X, the scrim) with changes in the form asks first, as another document does.
  const close = () => {
    if (changed && !window.confirm("Leave without saving your changes?")) return;
    onClose();
  };

  // Escape leaves the form first, then the drawer; changes in the form are dropped only once the founder says so.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!editing) onClose();
      else if (!changed || window.confirm("Leave without saving your changes?")) setDraft(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, editing, changed]);

  // `?edit=1` (a link from the CMO, "+", Research's "Add a competitor") opens the form; another document drops a draft.
  useEffect(() => {
    setError(null);
    setDraft(edit && kind && state ? structuredClone(state.documents[kind]?.body ?? {}) : null);
  }, [doc, edit, kind, state === null]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    if (!kind || !draft) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await api<DocumentRow>(`/cmo/documents/${kind}`, jsonBody({ body: draft }, "PUT"));
      setState((was) => ({ lastRun: was?.lastRun ?? null, documents: { ...(was?.documents ?? {}), [kind]: saved } }));
      setDraft(null);
      ws.reload();
      toast(`${row.title} saved. Every draft from now on reads it.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  }
  const learned = (brain.status === "ready" ? ((brain.data as { learned?: Learned[] }).learned ?? []) : []).slice(0, 3);

  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-x-0 top-12 bottom-0 z-60 flex min-h-0 bg-transparent justify-start overflow-auto k font-ui text-sm leading-[1.45] text-foreground antialiased">
      <div style={{ display: "flex", minHeight: "calc(100vh - 48px)", position: "relative", flexWrap: "wrap", width: "100%" }}>
        <aside style={{ flex: "0 0 288px", background: "var(--panel)", borderRight: "1px solid var(--line)", padding: "14px 12px", position: "relative", zIndex: "2", overflow: "auto" }}>
          <div className="mb-1.5 flex items-center justify-between px-1.5 [&>h2]:m-0 [&>h2]:text-sm [&>h2]:font-semibold">
            <h2>
              Documents{" "}
              <span className="text-[12.5px] text-subtle" style={{ marginLeft: "4px" }}>
                {DOC_ROWS.length}
              </span>
            </h2>
            <button type="button" className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none" aria-label="Write a missing document" hidden={!missing} onClick={() => missing && open(missing, true)}>
              <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 12h14" />
                <path d="M12 5v14" />
              </svg>
            </button>
          </div>
          {DOC_ROWS.map((r) => (
            <button key={r.id} type="button" className="group/doc flex w-full cursor-pointer items-start gap-2 rounded-sm border-0 bg-transparent px-1.5 py-2 text-left hover:bg-accent aria-[current=true]:bg-primary-wash focus-visible:shadow-[var(--focus)] focus-visible:outline-none" aria-current={r.id === doc} onClick={() => open(r.id)}>
              <DocIcon current={r.id === doc} />
              <span>
                <span style={{ fontSize: "13.5px", fontWeight: r.id === doc ? "500" : undefined }}>{r.title}</span>
                <span className="mt-px block text-[12px] text-subtle group-aria-[current=true]/doc:text-muted-foreground">{r.readBy}</span>
              </span>
            </button>
          ))}

          {PANE_GROUPS.map((group) => (
            <div key={group.title} style={{ borderTop: "1px solid var(--line)", paddingTop: "12px", marginTop: "10px" }}>
              <div className="mb-1.5 flex items-center justify-between px-1.5 [&>h2]:m-0 [&>h2]:text-sm [&>h2]:font-semibold">
                <h2>{group.title}</h2>
              </div>
              {group.rows.map((r) => (
                <button key={r.id} type="button" className="group/doc flex w-full cursor-pointer items-start gap-2 rounded-sm border-0 bg-transparent px-1.5 py-2 text-left hover:bg-accent aria-[current=true]:bg-primary-wash focus-visible:shadow-[var(--focus)] focus-visible:outline-none" aria-current={r.id === doc} onClick={() => open(r.id)}>
                  <DocIcon current={r.id === doc} />
                  <span>
                    <span style={{ fontSize: "13.5px", fontWeight: r.id === doc ? "500" : undefined }}>{r.title}</span>
                    <span className="mt-px block text-[12px] text-subtle group-aria-[current=true]/doc:text-muted-foreground">{r.readBy}</span>
                  </span>
                </button>
              ))}
            </div>
          ))}

          {learned.length > 0 && doc !== "learned" ? (
            <div style={{ borderTop: "1px solid var(--line)", paddingTop: "12px", marginTop: "10px" }}>
              <div className="mb-1.5 flex items-center justify-between px-1.5 [&>h2]:m-0 [&>h2]:text-sm [&>h2]:font-semibold">
                <h2>What Ferreto learned</h2>
                <span className="text-[12.5px] text-subtle">this week</span>
              </div>
              {learned.map((l) => (
                <div key={l.id} className="border-b px-1.5 py-2 last:border-0">
                  <span className="inline-flex h-[22px] items-center gap-[5px] rounded-full border bg-muted px-2 text-[12.5px] text-muted-foreground">{l.scope || l.kind}</span>
                  <div style={{ fontSize: "13.5px", marginTop: "5px" }}>{l.text}</div>
                  <div className="text-[12.5px] text-subtle" style={{ marginTop: "3px" }}>
                    {l.source}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </aside>

        <div aria-hidden="true" onClick={close} style={{ position: "absolute", inset: "0 0 0 288px", background: "var(--scrim)", zIndex: "1" }}></div>

        <section
          className="[:where(&)_h3]:mt-[22px] [:where(&)_h3]:mb-1.5 [:where(&)_h3]:text-[13px] [:where(&)_h3]:font-semibold [:where(&)_h3]:text-muted-foreground [:where(&)_p]:mt-0 [:where(&)_p]:mb-2 [:where(&)_p]:text-[15px] [:where(&)_p]:leading-[1.6] [:where(&)_li]:mb-1 [:where(&)_li]:text-[15px] [:where(&)_li]:leading-[1.6]"
          aria-label={row.title}
          role="dialog"
          style={{ flex: pane ? "0 1 960px" : "0 1 640px", minWidth: "0", background: "var(--panel)", borderRight: "1px solid var(--line)", position: "relative", zIndex: "2", display: "flex", flexDirection: "column", boxShadow: "12px 0 32px rgba(0,0,0,.18)", maxHeight: "calc(100vh - 48px)" }}
        >
          <div className="flex min-h-[52px] flex-none flex-wrap items-center gap-2 border-b pr-3 pl-5 [&>h2]:m-0 [&>h2]:text-[15.5px] [&>h2]:font-semibold">
            <h2>{row.title}</h2>
            {written ? (
              <span className="text-xs text-muted-foreground">
                Version {written.version}, updated {ago(written.created_at)} by {written.created_by === "user" ? "you" : "Ferreto"}
              </span>
            ) : null}
            <div style={{ flex: "1 1 auto" }}></div>
            <button type="button" className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none" aria-label="Close" onClick={close}>
              <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          </div>
          <div style={{ flex: "1 1 auto", overflow: "auto", padding: "4px 28px 24px" }}>
            {row.readers.length ? (
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "16px" }}>
                <span className="text-[12.5px] text-subtle" style={{ alignSelf: "center" }}>
                  Read by
                </span>
                {row.readers.map((r) => (
                  <span key={r} className="inline-flex h-[22px] items-center gap-[5px] rounded-full border bg-muted px-2 text-[12.5px] text-muted-foreground">
                    {r}
                  </span>
                ))}
              </div>
            ) : null}
            {pane ? (
              <div className="v2 td-cardhost td-v2host mt-4 flex flex-col gap-3.5 [&_.scr-split]:flex [&_.scr-split]:flex-col [&_.scr-split]:gap-3.5 [&_.scr-split>*]:min-w-0 [&_.scr-side]:flex [&_.scr-side]:max-w-none [&_.scr-side]:flex-col [&_.scr-side]:gap-3.5">
                {pane === "voice" || pane === "skills" ? <LibraryPane pane={pane} /> : <BrainPane pane={pane} state={brain} />}
              </div>
            ) : kind ? (
              loadError ? (
                <p role="alert" style={{ marginTop: "16px" }}>
                  Your documents could not be read.{" "}
                  <button type="button" className={buttonVariants({ variant: "outline", size: "sm" })} onClick={() => setLoads((n) => n + 1)}>
                    Try again
                  </button>
                </p>
              ) : !state ? (
                <p className="text-[12.5px] text-subtle" style={{ marginTop: "16px" }}>Loading…</p>
              ) : draft ? (
                <div className="mt-4 [&_.cmo-fields]:flex [&_.cmo-fields]:flex-col [&_.cmo-fields]:gap-3.5 [&_.cmo-field]:flex [&_.cmo-field]:flex-col [&_.cmo-field]:gap-1.5 [&_:is(.cmo-field>span,legend)]:text-[13px] [&_:is(.cmo-field>span,legend)]:font-semibold [&_:is(.cmo-field>span,legend)]:text-muted-foreground [&_.cmo-field_small]:ml-1.5 [&_.cmo-field_small]:font-normal [&_:is(input,textarea)]:w-full [&_:is(input,textarea)]:resize-y [&_:is(input,textarea)]:rounded-md [&_:is(input,textarea)]:border [&_:is(input,textarea)]:border-input [&_:is(input,textarea)]:bg-background [&_:is(input,textarea)]:px-[11px] [&_:is(input,textarea)]:py-[9px] [&_:is(input,textarea)]:text-[15px] [&_:is(input,textarea)]:leading-[1.55] [&_:is(input,textarea)]:text-foreground [&_:is(input,textarea):focus]:border-transparent [&_:is(input,textarea):focus]:outline-2 [&_:is(input,textarea):focus]:outline-offset-1 [&_:is(input,textarea):focus]:outline-primary [&_.cmo-group]:m-0 [&_.cmo-group]:flex [&_.cmo-group]:flex-col [&_.cmo-group]:gap-2.5 [&_.cmo-group]:rounded-[10px] [&_.cmo-group]:border [&_.cmo-group]:p-3 [&_.cmo-group-row]:flex [&_.cmo-group-row]:flex-col [&_.cmo-group-row]:gap-2 [&_.cmo-group-row]:border-b [&_.cmo-group-row]:pb-2.5 [&_.text-button]:cursor-pointer [&_.text-button]:self-start [&_.text-button]:border-0 [&_.text-button]:bg-transparent [&_.text-button]:p-0 [&_.text-button]:text-[13.5px] [&_.text-button]:text-primary">
                  <DocumentForm fields={DOCUMENTS[kind].fields} value={draft} onChange={setDraft} idPrefix={`ctx-${kind}`} />
                  {error ? (
                    <p role="alert" className="mt-3 mb-0 text-[13.5px] text-destructive">
                      {error}
                    </p>
                  ) : null}
                </div>
              ) : written ? (
                DOCUMENTS[kind].fields.map((f) => <Field key={f.key} label={f.label} value={written.body[f.key]} />)
              ) : (
                <p style={{ marginTop: "16px" }}>Not written yet. Ferreto writes it from your website, or you can write it yourself.</p>
              )
            ) : (
              <div className="text-foreground v2" style={{ marginTop: "16px" }}>
                <BrandView />
              </div>
            )}
          </div>
          {kind ? (
            <div className="flex flex-none flex-wrap items-center gap-2 border-t px-5 py-3">
              <span className="flex-[1_1_160px] text-[12.5px] text-subtle">{draft ? "Saving makes a new version." : "Changes apply from the next draft."}</span>
              {draft ? (
                <>
                  <button type="button" className={buttonVariants({ variant: "outline" })} onClick={() => setDraft(null)} disabled={saving}>
                    Cancel
                  </button>
                  <button type="button" className={buttonVariants({ variant: "default" })} onClick={() => void save()} disabled={saving}>
                    {saving ? "Saving…" : "Save"}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={buttonVariants({ variant: "outline" })}
                    onClick={() => {
                      onClose();
                      focusChat();
                      fillChat(`Change my ${row.title.toLowerCase()} document: `);
                    }}
                  >
                    Ask Ferreto to change it
                  </button>
                  <button type="button" className={buttonVariants({ variant: "default" })} disabled={!state} onClick={() => setDraft(structuredClone(written?.body ?? {}))}>
                    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
                    </svg>
                    {written ? "Edit" : "Write it"}
                  </button>
                </>
              )}
            </div>
          ) : null}
        </section>
      </div>
    </div>,
    document.body,
  );
}
