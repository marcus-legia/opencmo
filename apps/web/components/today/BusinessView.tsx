"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { AddCredits } from "@/components/billing/AddCredits";
import { api, jsonBody } from "@/components/clipping/api";
import { DocumentForm, type Body } from "@/components/cmo/DocumentFields";
import { useScreen } from "@/components/screens/useScreen";
import { useShellState } from "@/components/shell-v2/ShellState";
import { DOCUMENTS, DOCUMENT_KINDS, type DocumentKind, type Field } from "@/lib/cmo/documents";
import type { CmoState, DocumentRow } from "@/lib/cmo/state";
import type { WeekTopics } from "@/lib/cmo/week-topics";

import { Rescan } from "./ConfirmBusiness";
import { PageHeader } from "./PageHeader";
import { PlanCard } from "./PlanRow";
import { PlanView, type PlanTab } from "./PlanView";
import { siteLabel, useWorkspace } from "./workspace";

import { buttonVariants } from "@/components/shadcn/button";
import { chip, empty, emptyTitle, lineTabs, surface } from "@/components/shadcn/classes";
import { cn } from "@/lib/utils";

/** What each document is for, in the order the founder reads them (canvas board Documents). */
const ABOUT: Record<DocumentKind, { title: string; readers: string }> = {
  product: { title: "Product", readers: "every step" },
  strategy: { title: "Strategy", readers: "Sales, Post, chat" },
  competitors: { title: "Competitors", readers: "Sales, Research" },
  post_plan: { title: "Post plan", readers: "Post, Calendar" },
  brand: { title: "Brand", readers: "replies, posts, images" },
};

/** Lists that read better as chips than as a list of lines. */
const CHIPS = new Set(["features", "where_they_ask", "avoid", "image_styles"]);
const CHANNEL_LABEL: Record<string, string> = { x: "X", linkedin: "LinkedIn", threads: "Threads" };

/** "Strategy", "Strategy and Brand", "Product, Strategy and Brand". */
const andList = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
/** Post plan is edited on Post › Plan (owner, 2026-11-29), with how often: not a tab here. */
const BUSINESS_KINDS = DOCUMENT_KINDS.filter((k) => k !== "post_plan");
// The post plan has no tab of its own, but `?d=post_plan` (the Calendar's "Edit plan", the bar's "What to write") opens it.
const isKind = (value: string | null): value is DocumentKind => !!value && (DOCUMENT_KINDS as readonly string[]).includes(value);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim() !== "") : []);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const when = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString() ? "today" : new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(d);
};

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="grid grid-cols-[minmax(0,200px)_minmax(0,1fr)] gap-x-6 gap-y-2 border-t py-3.5 first:border-t-0 @max-[560px]/uip:grid-cols-1 @max-[560px]/uip:gap-1">
      <div className="flex flex-col gap-0.5 text-sm font-medium">
        <span>{label}</span>
      </div>
      <div className="min-w-0 text-sm leading-[1.55] [overflow-wrap:anywhere] [&_p]:m-0 [&_p]:whitespace-pre-wrap">{children}</div>
    </section>
  );
}

// `.ui-chip` grows with its text: a feature is a sentence, not a tag (the 22px chip overlapped the next, 28/11).
const Chips = ({ items }: { items: string[] }) => (
  <div className="flex min-w-0 flex-wrap items-center gap-2" style={{ gap: "6px" }}>
    {items.map((item) => (
      <span key={item} className={cn(chip, "rounded-xl px-2.5 py-[3px] text-[13px] leading-[1.45] text-foreground")}>
        {item}
      </span>
    ))}
  </div>
);

const Items = ({ items }: { items: string[] }) => (
  <ul className="m-0 flex flex-col gap-1 pl-[18px]">
    {items.map((item, i) => (
      <li key={i}>{item}</li>
    ))}
  </ul>
);

const Empty = () => <span className="text-muted-foreground">Not filled in yet.</span>;

/** The Brand's look: the logo's address, the colours as swatches, the font, the screenshots and a preview of an image. */
function Look({ look, name }: { look: Record<string, unknown>; name: string }) {
  const colors = strings(look.colors);
  const font = text(look.font);
  const logo = text(look.logo_url);
  const shots = strings(look.screenshots);
  const styles = strings(look.image_styles);
  const [primary, accent] = [colors[0] ?? "var(--accent)", colors[1] ?? colors[0] ?? "var(--accent)"];
  return (
    <>
      <Section label="Look · logo">{logo ? <span>{siteLabel(logo)}</span> : <Empty />}</Section>
      <Section label="Look · colours and font">
        {colors.length ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2" style={{ gap: "12px" }} data-testid="brand-colors">
            {colors.map((c) => (
              <span key={c} className="inline-flex items-center gap-1.5 [&>span:first-child]:size-5 [&>span:first-child]:rounded-[5px] [&>span:first-child]:border">
                <span aria-hidden="true" style={{ background: c }}></span>
                <span className="text-xs leading-snug text-muted-foreground tabular-nums">{c}</span>
              </span>
            ))}
          </div>
        ) : (
          <Empty />
        )}
        {font ? <div style={{ marginTop: "8px", fontFamily: `"${font}", var(--font-sans, system-ui)` }}>{font}</div> : null}
      </Section>
      {shots.length ? (
        <Section label="Look · product screenshots">
          <Items items={shots.map((s) => s.split("/").pop() ?? s)} />
        </Section>
      ) : null}
      <Section label="Look · image styles">{styles.length ? <Chips items={styles} /> : <Empty />}</Section>
      <Section label="Preview">
        <div data-testid="brand-preview" style={{ borderRadius: "10px", padding: "16px", background: primary, color: "#fff", display: "flex", flexDirection: "column", gap: "6px", maxWidth: "360px", fontFamily: font ? `"${font}", system-ui` : undefined }}>
          <span style={{ fontSize: "12px", opacity: "0.85" }}>{name || "Your product"}</span>
          <span style={{ fontSize: "18px", fontWeight: "700" }}>One line from a post</span>
          <span style={{ alignSelf: "flex-start", fontSize: "12px", padding: "2px 8px", borderRadius: "999px", background: accent }}>Your accent colour</span>
        </div>
      </Section>
    </>
  );
}

/** One document as the founder reads it: each field drawn by what it holds. */
function DocumentBody({ kind, body, name }: { kind: DocumentKind; body: Record<string, unknown>; name: string }) {
  if (kind === "competitors") {
    const rows = (Array.isArray(body.competitors) ? body.competitors : []) as Record<string, unknown>[];
    return (
      <Section label="Competitors">
        {rows.length ? (
          <div className="flex min-w-0 flex-col gap-3">
            {rows.map((r, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,180px)_minmax(0,1fr)] gap-x-4 gap-y-1 [&_b]:font-semibold @max-[560px]/uip:grid-cols-1">
                <span>
                  <b>{text(r.name)}</b>
                  <span className="text-xs leading-snug text-muted-foreground" style={{ display: "block" }}>
                    {siteLabel(text(r.website)) ?? ""}
                  </span>
                </span>
                <span>{text(r.difference)}</span>
              </div>
            ))}
          </div>
        ) : (
          <Empty />
        )}
      </Section>
    );
  }
  return (
    <>
      {DOCUMENTS[kind].fields.map((field) => {
        if (field.type === "object") return field.key === "look" ? <Look key={field.key} look={(body.look ?? {}) as Record<string, unknown>} name={name} /> : null;
        const value = body[field.key];
        const label = kind === "brand" && field.key !== "voice" ? `Voice · ${field.label.toLowerCase()}` : field.label;
        let content: ReactNode;
        if (field.type === "choices") {
          const picked = strings(value).map((v) => CHANNEL_LABEL[v] ?? v);
          content = picked.length ? <Chips items={picked} /> : <Empty />;
        } else if (field.type === "list") {
          const items = strings(value);
          content = !items.length ? (
            field.key === "voice_samples" ? (
              <span className="text-muted-foreground">None yet. Edit the Brand to paste two or three things you wrote: a post, a comment, an email.</span>
            ) : (
              <Empty />
            )
          ) : field.key === "voice_samples" ? (
            <div className="flex min-w-0 flex-col gap-3" style={{ gap: "8px" }}>
              {items.map((sample, i) => (
                <blockquote key={i} className="m-0 rounded-r-sm border-l-2 border-input bg-muted px-3 py-2">
                  “{sample}”
                </blockquote>
              ))}
            </div>
          ) : CHIPS.has(field.key) ? (
            <Chips items={items} />
          ) : (
            <Items items={items} />
          );
        } else if (field.type === "group") {
          content = null;
        } else {
          const v = text(value);
          content = v ? <p style={{ margin: "0", whiteSpace: "pre-wrap" }}>{v}</p> : <Empty />;
        }
        return content === null ? null : (
          <Section key={field.key} label={label}>
            {content}
          </Section>
        );
      })}
    </>
  );
}

const SAMPLES_MAX = 5;
const SAMPLE_CHARS = 600;

/**
 * The form's fields. The Brand's writing samples get their own boxes (a sample can span lines, so "one per line" would
 * cut it), and screenshots are kept as they are: they are files, not text to type.
 */
function formFields(kind: DocumentKind): Field[] {
  const fields = DOCUMENTS[kind].fields;
  if (kind !== "brand") return fields;
  return fields
    .filter((f) => f.key !== "voice_samples")
    .map((f) => (f.type === "object" ? { ...f, fields: f.fields.filter((inner) => inner.key !== "screenshots") } : f));
}

/** Up to five pieces of the founder's own writing, one box each: a post, a comment, an email. */
function SamplesEditor({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const boxes = value.length ? value : [""];
  return (
    <fieldset className="cmo-group" data-testid="brand-samples">
      <legend>Your writing samples</legend>
      {boxes.map((sample, i) => (
        <label key={i} className="cmo-field" htmlFor={`biz-sample-${i}`}>
          <span>Sample {i + 1}</span>
          <textarea id={`biz-sample-${i}`} rows={3} maxLength={SAMPLE_CHARS} value={sample} onChange={(e) => onChange(boxes.map((s, j) => (j === i ? e.target.value : s)))} />
        </label>
      ))}
      {boxes.length < SAMPLES_MAX ? (
        <button type="button" className="text-button" onClick={() => onChange([...boxes, ""])}>
          Add a sample
        </button>
      ) : null}
    </fieldset>
  );
}

/**
 * Your business (wave 3, canvas board Documents): the five documents every step reads, on one page. Edit opens the
 * document's form in place and Save writes a new version. "Read my website again" shows what was read to
 * confirm first, and says which documents the founder edited, since it writes a new version of every one.
 */
/**
 * How the founder writes, as Ferreto learned it from the edits they made to its drafts. It belongs to the business,
 * not to a channel, so it moved here from the Post page on 2026-12-19.
 */
function VoiceCard() {
  const [state] = useScreen("writer");
  const lines = state.status === "ready" ? state.data.voice.lines : [];
  return (
    <PlanCard title="How you write" note="Ferreto learns this from what you change in its drafts." data-testid="business-voice">
      {lines.length ? (
        <ul className="m-0 list-none p-0">
          {lines.map((line) => (
            <li key={line.text} className="flex flex-col gap-0.5 border-t py-3">
              <span className="font-medium">{line.text}</span>
              <span className="text-[13px] text-muted-foreground">{line.source}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t py-4 text-muted-foreground">{state.status === "loading" ? "Loading…" : state.status === "error" ? "Could not be read. Reload the page to try again." : "Nothing learned yet. Edit a draft and it shows up here."}</p>
      )}
    </PlanCard>
  );
}

export function BusinessView({ week = null }: { week?: WeekTopics | null }) {
  const params = useSearchParams();
  const router = useRouter();
  const ws = useWorkspace();
  const { toast } = useShellState();
  const asked = params.get("d");
  const kind: DocumentKind = isKind(asked) ? asked : "product";
  const [state, setState] = useState<CmoState | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState<Body | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planSheet, setPlanSheet] = useState(false);

  useEffect(() => {
    let alive = true;
    api<CmoState>("/cmo/documents")
      .then((next) => alive && setState(next))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  // On a phone the tabs scroll sideways: bring the open document's tab into view (?d=brand opened with it off-screen).
  useEffect(() => {
    document.querySelector<HTMLElement>('[data-testid="business-doc"][aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [kind]);

  // The tab of Posts is in the address too, so a link can open Context. Changed in place: the page has nothing new to read.
  const planTab: PlanTab = params.get("tab") === "context" ? "context" : "write";
  const pickTab = (next: PlanTab) => window.history.pushState(null, "", `/app/business?d=post_plan${next === "context" ? "&tab=context" : ""}`);

  const written = state?.documents[kind];
  const changed = draft !== null && JSON.stringify(draft) !== JSON.stringify(written?.body ?? {});
  const pick = (next: DocumentKind) => {
    if (next === kind) return;
    if (changed && !window.confirm("Leave without saving your changes?")) return;
    setDraft(null);
    setError(null);
    router.push(`/app/business?d=${next}`, { scroll: false });
  };

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const body = kind === "brand" ? { ...draft, voice_samples: strings(draft.voice_samples) } : draft;
      const saved = await api<DocumentRow>(`/cmo/documents/${kind}`, jsonBody({ body }, "PUT"));
      setState((was) => ({ lastRun: was?.lastRun ?? null, documents: { ...(was?.documents ?? {}), [kind]: saved } }));
      setDraft(null);
      ws.reload();
      toast(`${ABOUT[kind].title} saved. Every draft from now on reads it.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const site = ws.site ?? (state?.lastRun?.input.site as string | undefined) ?? null;
  const edited = state ? DOCUMENT_KINDS.filter((k) => state.documents[k]?.created_by === "user").map((k) => ABOUT[k].title) : [];

  // The chat's "read my website again" opens this page with the site to read; the button reads the one on file.
  const [scanning, setScanning] = useState<string | null>(null);
  // How many times this page had the documents written again: the Post plan below keeps its own copy.
  const [rescans, setRescans] = useState(0);
  const askedScan = params.get("scan");
  useEffect(() => {
    if (!askedScan) return;
    setScanning(askedScan.slice(0, 300));
    router.replace("/app/business", { scroll: false });
  }, [askedScan, router]);

  async function rescanned() {
    setScanning(null);
    setDraft(null);
    setRescans((n) => n + 1);
    router.refresh();
    ws.reload();
    toast("Your documents are written again.");
    setState(await api<CmoState>("/cmo/documents").catch(() => state));
  }

  const name = text(state?.documents.product?.body.name) || ws.name || "";

  return (
    <div className="@container/uip mx-auto box-border flex w-full min-w-0 flex-col gap-4 px-6 pt-6 pb-12 max-sm:px-4 max-sm:pt-4 max-sm:pb-10 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text max-w-[960px]" data-testid="v2-business">
      {/* One row of tabs for the five documents (it was a second sidebar inside the page, 28/11). Buttons, not links:
          leaving a document with unsaved changes asks first. */}
      <nav aria-label="Documents" className="flex flex-wrap items-end gap-3 border-b @max-[560px]/uip:flex-col @max-[560px]/uip:items-stretch @max-[560px]/uip:gap-0">
        {/* Posts has tabs of its own: these would be a second row with none of them on. */}
        {kind === "post_plan" ? (
          <Link href="/app/business" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "mb-1 mr-auto -ml-3 text-muted-foreground")}>
            <span aria-hidden="true">←</span> Your business
          </Link>
        ) : (
          <div className={cn(lineTabs, "flex-auto border-b-0 @max-[560px]/uip:w-full")} data-demo="ok">
            {BUSINESS_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={k === kind}
                aria-current={k === kind ? "page" : undefined}
                onClick={() => pick(k)}
                data-testid="business-doc"
                title={`Read by ${ABOUT[k].readers}`}
              >
                {ABOUT[k].title}
              </button>
            ))}
          </div>
        )}
        {site ? (
          <div className="flex items-center gap-2 pb-1 @max-[560px]/uip:justify-between @max-[560px]/uip:py-1.5">
            <span className="text-xs leading-snug text-muted-foreground">From {siteLabel(site)}</span>
            <button type="button" className={buttonVariants({ variant: "ghost", size: "sm" })} disabled={scanning !== null || !state} onClick={() => setScanning(site)}>
              Read my website again
            </button>
          </div>
        ) : null}
      </nav>
      {scanning && state && ws.ready ? (
        <Rescan
          key={scanning}
          site={scanning}
          onFile={site ?? ""}
          note={edited.length ? `This replaces your edits to ${andList(edited)}. The old versions stay in the history.` : undefined}
          onDone={() => void rescanned()}
          onCancel={() => setScanning(null)}
          onPlanRequired={() => {
            setScanning(null);
            setPlanSheet(true);
          }}
        />
      ) : null}

      {kind === "post_plan" ? (
        <article aria-labelledby="plan-title" className="min-w-0" data-testid="business-post-plan">
          {/* What to write about: the business's, not one channel's, so it lives
              with the business documents (owner, 2026-12-19). How often each channel posts is on that agent's page. */}
          <PlanView embedded cadence={false} version={rescans} week={week} tab={planTab} onTab={pickTab} onSaved={() => router.refresh()} context={<VoiceCard />} />
        </article>
      ) : (
      <article aria-labelledby="business-title" className="flex min-w-0 flex-col gap-3 [&>div:first-child]:mb-0">
        <PageHeader
          id="business-title"
          title={ABOUT[kind].title}
          status={written ? `Version ${written.version} · ${written.created_by === "user" ? "edited by you" : "drafted by Ferreto"} ${when(written.created_at)}` : "Not written yet"}
          actions={
            draft ? (
              <button type="button" className={buttonVariants({ variant: "outline" })} disabled={saving} onClick={() => setDraft(null)}>
                Cancel
              </button>
            ) : null
          }
          primary={
            draft ? (
              <button type="button" className={buttonVariants({ variant: "default" })} disabled={saving} onClick={() => void save()}>
                {saving ? "Saving…" : "Save"}
              </button>
            ) : (
              <button type="button" className={buttonVariants({ variant: "default" })} disabled={!state} onClick={() => setDraft(structuredClone(written?.body ?? {}))}>
                {written ? "Edit" : "Write it"}
              </button>
            )
          }
        />

        {failed ? (
          <p role="alert">Your documents could not be read. Reload the page to try again.</p>
        ) : !state ? (
          <p className="text-sm leading-normal text-muted-foreground">Loading…</p>
        ) : draft ? (
          <div className={cn(surface, "mt-4 [&_.cmo-fields]:flex [&_.cmo-fields]:flex-col [&_.cmo-fields]:gap-3.5 [&_.cmo-field]:flex [&_.cmo-field]:flex-col [&_.cmo-field]:gap-1.5 [&_:is(.cmo-field>span,legend)]:text-[13px] [&_:is(.cmo-field>span,legend)]:font-semibold [&_:is(.cmo-field>span,legend)]:text-muted-foreground [&_.cmo-field_small]:ml-1.5 [&_.cmo-field_small]:font-normal [&_:is(input,textarea)]:w-full [&_:is(input,textarea)]:resize-y [&_:is(input,textarea)]:rounded-md [&_:is(input,textarea)]:border [&_:is(input,textarea)]:border-input [&_:is(input,textarea)]:bg-background [&_:is(input,textarea)]:px-[11px] [&_:is(input,textarea)]:py-[9px] [&_:is(input,textarea)]:text-[15px] [&_:is(input,textarea)]:leading-[1.55] [&_:is(input,textarea)]:text-foreground [&_:is(input,textarea):focus]:border-transparent [&_:is(input,textarea):focus]:outline-2 [&_:is(input,textarea):focus]:outline-offset-1 [&_:is(input,textarea):focus]:outline-primary [&_.cmo-group]:m-0 [&_.cmo-group]:flex [&_.cmo-group]:flex-col [&_.cmo-group]:gap-2.5 [&_.cmo-group]:rounded-[10px] [&_.cmo-group]:border [&_.cmo-group]:p-3 [&_.cmo-group-row]:flex [&_.cmo-group-row]:flex-col [&_.cmo-group-row]:gap-2 [&_.cmo-group-row]:border-b [&_.cmo-group-row]:pb-2.5 [&_.text-button]:cursor-pointer [&_.text-button]:self-start [&_.text-button]:border-0 [&_.text-button]:bg-transparent [&_.text-button]:p-0 [&_.text-button]:text-[13.5px] [&_.text-button]:text-primary v2")}>
            {kind === "brand" ? <SamplesEditor value={strings(draft.voice_samples)} onChange={(next) => setDraft({ ...draft, voice_samples: next })} /> : null}
            <DocumentForm fields={formFields(kind)} value={draft} onChange={setDraft} idPrefix={`biz-${kind}`} />
            {error ? (
              <p role="alert" className="mt-3 mb-0 text-[13.5px] text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        ) : written ? (
          <div className={surface} data-testid="business-fields">
            <DocumentBody kind={kind} body={written.body} name={name} />
          </div>
        ) : (
          <div className={cn(surface, empty)}>
            <p className={emptyTitle}>Not written yet.</p>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Link href="/app/setup" className={buttonVariants({ variant: "outline" })}>
                Set up from your website
              </Link>
            </div>
          </div>
        )}
      </article>
      )}
      <AddCredits open={planSheet} onClose={() => setPlanSheet(false)} action="read your website again" />
    </div>
  );
}
