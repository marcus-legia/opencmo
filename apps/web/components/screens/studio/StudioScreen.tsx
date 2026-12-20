"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ApiError, api } from "@/components/clipping/api";
import { NewMenu } from "@/components/editor/slides/NewMenu";
import { Icon } from "@/components/icons";
import { useShellState } from "@/components/shell-v2/ShellState";
import { inputClassName } from "@/components/shadcn/input";
import { Button, ButtonLink, EmptyState, SampleTag, Tabs } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { Project } from "@/lib/clipping-types";
import { STUDIO_KINDS, type StudioScreen as Data, type TeamStep } from "@/lib/screens/studio";

import { ErrorNote, PageHeader, Panel, Screen, SkeletonBlocks } from "../parts";
import { useTabParam } from "../useTabParam";
import { useScreen } from "../useScreen";
import { StudioCard, type CardActions } from "./StudioCard";
import { StudioDrawer } from "./StudioDrawer";
import { cutShorts, finishedNote, markFinished, type EditState } from "./finish";
import { SORTS, projectCard, screenCard, sortCards, type Card, type Sort } from "./model";
import { useProjects } from "./useProjects";
import { icon, iconSm, segment } from "@/components/shadcn/classes";

type Kind = (typeof STUDIO_KINDS)[number];
const TABS: { id: "all" | Kind; label: string }[] = [
  { id: "all", label: "All" },
  { id: "video", label: "Videos" },
  { id: "short", label: "Shorts" },
  { id: "upload", label: "Your uploads" },
];
type Tab = (typeof TABS)[number]["id"];

export function StudioScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const [tab, setTab] = useTabParam<Tab>("kind", TABS.map((t) => t.id), "all");
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [favorites, setFavorites] = useState(false);
  const [sort, setSort] = useState<Sort>("edited");
  const [itemId, setItemId] = useState<string | null>(params.get("item"));
  const [error, setError] = useState<string | null>(null);
  const projects = useProjects(query);
  const [screen, reloadScreen] = useScreen("studio");
  const { toast } = useShellState();
  /** The edit a Mark finished or Cut shorts call is running for. */
  const [finishing, setFinishing] = useState<string | null>(null);
  const [stateFilter, setStateFilter] = useState<"all" | "progress" | "finished">("all");

  // The search box lives in the URL (`?q=`), so coming back to Studio shows the same results.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (query.trim()) url.searchParams.set("q", query.trim());
    else url.searchParams.delete("q");
    window.history.replaceState(window.history.state, "", url);
  }, [query]);

  const openItem = useCallback((id: string | null) => {
    setItemId(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("item", id);
    else url.searchParams.delete("item");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  const sampleItems = screen.status === "ready" && !screen.live.items;
  // Sample edit states would put buttons for edits that do not exist on real uploads.
  const editStates = useMemo(
    () => new Map<string, EditState>(screen.status === "ready" && screen.live.editStates ? screen.data.editStates.map((e) => [e.clipId, e]) : []),
    [screen],
  );

  const finish = useCallback(
    async <T,>(clipId: string, run: () => Promise<T>, done: string | ((result: T) => string)) => {
      if (finishing) return;
      if (sampleItems && !editStates.has(clipId)) {
        toast(`${done} (sample, nothing was sent).`);
        return;
      }
      setFinishing(clipId);
      setError(null);
      try {
        const result = await run();
        toast(typeof done === "string" ? done : done(result));
        reloadScreen();
      } catch (err) {
        // A stale hash or an edit that is not finished: the server's sentence says what to do.
        setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
        reloadScreen();
      } finally {
        setFinishing(null);
      }
    },
    [finishing, sampleItems, editStates, toast, reloadScreen],
  );
  const cards = useMemo(() => {
    const uploads = projects.projects.map(projectCard);
    const ids = new Set(uploads.map((c) => c.id));
    const generated =
      screen.status === "ready"
        ? screen.data.items
            // Uploads are read live from the projects API; the screens route's sample uploads would be duplicates.
            .filter((item) => !(sampleItems && item.kind === "upload") && !(item.projectId && ids.has(item.projectId)))
            .map(screenCard)
        : [];
    return [...uploads, ...generated];
  }, [projects.projects, screen, sampleItems]);

  const needle = query.trim().toLowerCase();
  const visible = sortCards(
    cards.filter(
      (c) =>
        (tab === "all" || c.kind === tab) &&
        (!favorites || c.favorite) &&
        (!needle || c.project || c.title.toLowerCase().includes(needle)),
    ),
    sort,
  );
  const count = (id: Tab) => cards.filter((c) => id === "all" || c.kind === id).length;
  const selected = itemId ? (cards.find((c) => c.id === itemId) ?? null) : null;

  const actions: CardActions = {
    open: (card) => openItem(card.id),
    openInEditor: (card) => {
      if (card.editorHref) {
        router.push(card.editorHref);
        return;
      }
      if (!card.project) return;
      // The list carries no clip ids (too heavy); read the one upload to find its edit.
      void api<Project>(`/projects/${encodeURIComponent(card.project.id)}`)
        .then((project) => {
          const clip = project.clips.find((c) => c.id);
          if (clip?.id) router.push(`/app/editor/${encodeURIComponent(clip.id)}`);
          else openItem(card.id);
        })
        .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not open the editor."));
    },
    toggleFavorite: (card) => card.project && void projects.toggleFavorite(card.project),
    rename: (card, title) => card.project && void projects.rename(card.project, title),
    retry: (card) => card.project && void projects.retry(card.project),
    cancel: (card) => card.project && void projects.cancel(card.project),
    remove: (card) => {
      if (!card.project) return;
      void projects.remove(card.project);
      if (itemId === card.id) openItem(null);
    },
    markFinished: (clipId, documentHash) => void finish(clipId, () => markFinished(clipId, documentHash), (done) => finishedNote(done).text),
    cutShorts: (clipId) => void finish(clipId, () => cutShorts(clipId), "Cutting 3 shorts. The batch card comes to your Dashboard"),
  };

  const STATE_FILTERS = [
    { id: "all", label: "All" },
    { id: "progress", label: "In progress" },
    { id: "finished", label: "Finished" },
  ] as const;
  const shownCards = visible.filter((c) =>
    stateFilter === "all" ? true : stateFilter === "finished" ? c.status === "finished" || c.status === "ready" : !(c.status === "finished" || c.status === "ready"),
  );
  const BADGE: Record<Card["status"], [string, string]> = {
    uploading: ["Uploading", "inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] px-[7px] text-xs font-medium whitespace-nowrap bg-primary-wash text-primary"],
    processing: ["Transcribing", "inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] px-[7px] text-xs font-medium whitespace-nowrap bg-primary-wash text-primary"],
    running: ["Being made", "inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] px-[7px] text-xs font-medium whitespace-nowrap bg-primary-wash text-primary"],
    waiting_founder: ["Waits on you", "inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] px-[7px] text-xs font-medium whitespace-nowrap border bg-muted text-muted-foreground"],
    ready: ["Editing", "inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] px-[7px] text-xs font-medium whitespace-nowrap border bg-muted text-muted-foreground"],
    finished: ["Finished", "inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] px-[7px] text-xs font-medium whitespace-nowrap bg-success-wash text-success"],
    failed: ["Failed", "inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] px-[7px] text-xs font-medium whitespace-nowrap border bg-muted text-muted-foreground"],
    cancelled: ["Cancelled", "inline-flex h-5 shrink-0 items-center gap-[5px] rounded-[5px] px-[7px] text-xs font-medium whitespace-nowrap border bg-muted text-muted-foreground"],
  };

  // Projects.dc.html: the editor's home. Scripts to film first (the founder makes the videos), then the projects.
  return (
    <div style={{ maxWidth: "1240px", margin: "0 auto", padding: "24px 24px 48px" }} data-testid="v2-studio">
      <div style={{ display: "flex", alignItems: "flex-end", gap: "12px", flexWrap: "wrap", marginBottom: "20px" }}>
        <div style={{ flex: "1 1 320px" }}>
          <h1 style={{ margin: "0", fontSize: "22px", fontWeight: "600", letterSpacing: "-0.4px" }}>Videos</h1>
          <p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: "14px" }}>Film from the script, upload the take, fine-tune it here. Cut short clips from a finished video and Post schedules them.</p>
        </div>
        <span>
          <NewMenu label="Blank edit" onOpen={(href) => router.push(href)} onError={setError} />
        </span>
        <Link href="/app/editor?panel=upload" className="inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-[7px] border-0 bg-primary px-3.5 text-sm font-semibold text-primary-foreground no-underline hover:bg-[var(--accent-hover)] hover:text-primary-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-primary" style={{ textDecoration: "none" }}>
          <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" x2="12" y1="3" y2="15" />
          </svg>
          Upload a video
        </Link>
      </div>


      {(error || projects.error) ? <p className="text-[12.5px] text-subtle" role="alert">{error ?? projects.error}</p> : null}
      {sampleItems && cards.some((c) => !c.project) ? <p className="text-[12.5px] text-subtle">Generated videos, shorts and slides below are sample data; your uploads are real.</p> : null}

      <div className="mb-2.5 flex items-center gap-2 [&>h2]:m-0 [&>h2]:text-sm [&>h2]:font-semibold" style={{ flexWrap: "wrap" }}>
        <h2>Projects</h2>
        <span className="text-[12.5px] text-subtle">{cards.length}</span>
        <div style={{ flex: "1 1 auto" }}></div>
        <label htmlFor="project-search" style={{ position: "absolute", width: "1px", height: "1px", overflow: "hidden", clip: "rect(0 0 0 0)" }}>
          Search videos, shorts, uploads
        </label>
        <input id="project-search" type="search" data-project-search placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className={cn(inputClassName, "h-8 w-40")} />
        <div className={segment} role="tablist" aria-label="Filter projects">
          {STATE_FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={stateFilter === f.id} onClick={() => setStateFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      {/* Only once both reads are in: uploads come first, generated items with the screen. */}
      {shownCards.length === 0 && projects.loaded && screen.status !== "loading" ? (
        <p className="text-[12.5px] text-subtle" role="status">
          {query.trim() ? "Nothing matches." : "Nothing here yet. Upload a video, or start a blank edit."}
        </p>
      ) : null}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(232px,1fr))] gap-3.5">
        {shownCards.map((p) => {
          const tall = p.kind === "short";
          return (
            <button key={p.id} type="button" data-testid="studio-item" className="flex flex-col overflow-hidden rounded-[10px] border bg-card text-foreground no-underline hover:border-input hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none" onClick={() => actions.open(p)} style={{ textAlign: "left", font: "inherit", padding: "0", cursor: "pointer" }}>
              <span className="relative flex aspect-[16/10] items-center justify-center bg-neutral-800 text-white/80" style={p.thumbnailUrl ? { backgroundImage: `url(${p.thumbnailUrl})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}>
                {p.thumbnailUrl ? null : tall ? <span className="aspect-[9/16] h-[82%] rounded-[4px] bg-white/10"></span> : <span className="aspect-video w-[82%] rounded-[4px] bg-white/10"></span>}
                {p.subtitle.match(/\d+:\d{2}/) ? <span className="absolute right-2 bottom-2 inline-flex h-5 items-center rounded-[4px] bg-black/60 px-1.5 font-mono text-xs text-white">{p.subtitle.match(/\d+:\d{2}/)![0]}</span> : null}
              </span>
              <span style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: "6px" }}>
                <span style={{ fontWeight: "500", fontSize: "14px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.title}</span>
                <span style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span className={BADGE[p.status][1]}>{p.progress !== null && p.status !== "ready" && p.status !== "finished" ? `${BADGE[p.status][0]} ${Math.round(p.progress)}%` : BADGE[p.status][0]}</span>
                  <span className="text-[12.5px] text-subtle" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.failure ?? p.subtitle}</span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {projects.hasMore ? (
        <div style={{ marginTop: "12px" }}>
          <button type="button" className="inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-[7px] border border-input bg-transparent px-3 text-sm text-foreground no-underline hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-default disabled:opacity-50" disabled={projects.loading} onClick={projects.loadMore}>
            {projects.loading ? "Loading…" : "Load more"}
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3.5 rounded-[10px] border border-dashed border-input bg-card p-4" style={{ marginTop: "20px" }}>
        <svg className={icon} viewBox="0 0 24 24" aria-hidden="true" style={{ width: "20px", height: "20px", color: "var(--muted)" }}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="17 8 12 3 7 8" />
          <line x1="12" x2="12" y1="3" y2="15" />
        </svg>
        <div style={{ flex: "1 1 300px" }}>
          <div style={{ fontWeight: "500" }}>Drop your own video here</div>
          <div className="text-[12.5px] text-subtle">Any video file, up to 15 minutes. It gets a transcript so you can cut by words.</div>
        </div>
        <Link href="/app/editor?panel=upload" className="inline-flex h-[34px] cursor-pointer items-center gap-1.5 rounded-[7px] border border-input bg-transparent px-3 text-sm text-foreground no-underline hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none disabled:cursor-default disabled:opacity-50" style={{ textDecoration: "none" }}>
          Choose a file
        </Link>
      </div>

      <StudioDrawer
        card={selected}
        missing={itemId && !selected && projects.loaded && screen.status !== "loading" ? itemId : null}
        busy={!!selected && projects.busyId === selected.id}
        actions={actions}
        onClose={() => openItem(null)}
        onProject={projects.replace}
        editStates={editStates}
        finishing={finishing}
      />
    </div>
  );
}

function TeamPanel({ team, sample }: { team: NonNullable<Data["team"]>; sample: boolean }) {
  return (
    <Panel id="studio-video-team-now" title={<>Video team · now {sample && <SampleTag />}</>} sub={team.title}>
      <TeamSteps steps={team.steps} />
    </Panel>
  );
}

/** The Video team's steps on one video: Studio's team panel and, compact, under a video order on Brain. */
export function TeamSteps({ steps, compact = false }: { steps: TeamStep[]; compact?: boolean }) {
  return (
    <ol className={cn("m-0 list-none", compact ? "pt-1" : "px-5 pt-2 pb-3")}>
      {steps.map((step, i) => (
        <li
          key={step.label}
          className={cn(
            "flex items-center gap-3",
            compact ? "py-[3px] text-[12px]" : "border-b py-2 text-[13px] last:border-b-0",
            step.state === "running" && !compact && "font-semibold",
            step.state === "todo" && "text-muted-foreground",
          )}
        >
          <span
            className={cn(
              "w-4 text-center text-[11px] font-medium text-muted-foreground",
              step.state === "done" && "text-success",
              step.state === "running" && "h-1.5 bg-primary",
            )}
            aria-hidden="true"
          >
            {step.state === "done" ? "✓" : step.state === "running" ? "" : i + 1}
          </span>
          <span>{step.label}</span>
          <span className="sr-only">{step.state === "done" ? "done" : step.state === "running" ? "in progress" : "to do"}</span>
        </li>
      ))}
    </ol>
  );
}

