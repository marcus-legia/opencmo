"use client";

import { useEffect, useRef, useState } from "react";

import { Button, ButtonLink, Chip } from "@/components/ui";

import { cx } from "../parts";
import type { Card } from "./model";

import { inputClassName } from "@/components/shadcn/input";

export type CardActions = {
  open: (card: Card) => void;
  openInEditor: (card: Card) => void;
  toggleFavorite: (card: Card) => void;
  rename: (card: Card, title: string) => void;
  retry: (card: Card) => void;
  cancel: (card: Card) => void;
  remove: (card: Card) => void;
  /** P2: mark the edit finished at the hash on screen; cut 3 shorts from a finished edit. */
  markFinished: (clipId: string, documentHash: string) => void;
  cutShorts: (clipId: string) => void;
};

/** Generated media: a picture of its kind until real thumbnails exist (the frame's drawings). */
function KindArt({ card }: { card: Card }) {
  if (card.kind === "short") {
    return (
      <span className="absolute inset-0 grid grid-cols-3 gap-2 bg-muted px-[14%] py-2.5 [&_i]:bg-neutral-800" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
    );
  }
  if (card.kind === "slideshow") {
    return (
      <span className="absolute inset-0 flex items-end rounded-lg bg-foreground p-3 text-background [&_b]:font-semibold" aria-hidden="true">
        <b>{card.title}</b>
      </span>
    );
  }
  return <span className="absolute inset-0 block" aria-hidden="true" />;
}

function Thumb({ card }: { card: Card }) {
  const video = useRef<HTMLVideoElement>(null);
  if (card.status === "failed") {
    return (
      <div className="relative aspect-video overflow-hidden rounded-t-[3px] grid place-items-center bg-destructive-wash [&>span]:text-destructive">
        <span className="text-[12.5px] text-subtle">{card.project ? "Processing failed" : "Render failed"}</span>
      </div>
    );
  }
  if (card.status === "uploading" || card.status === "processing") {
    return (
      <div className="relative aspect-video overflow-hidden rounded-t-[3px] flex flex-col justify-center gap-2.5 bg-muted px-4">
        <span className="text-[12.5px] text-subtle">
          {card.status === "uploading" ? `Uploading${card.progress != null ? ` · ${Math.round(card.progress)}%` : ""}` : "Processing"}
        </span>
        {card.progress != null && (
          <span className="block h-[3px] bg-border [&_i]:block [&_i]:h-full [&_i]:bg-foreground" role="progressbar" aria-valuenow={Math.round(card.progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Upload progress">
            <i style={{ width: `${card.progress}%` }} />
          </span>
        )}
      </div>
    );
  }
  return (
    <div
      className={"relative aspect-video overflow-hidden rounded-t-[3px] bg-neutral-800 [&_video]:block [&_video]:size-full [&_video]:object-cover"}
      onMouseEnter={() => void video.current?.play().catch(() => undefined)}
      onMouseLeave={() => video.current?.pause()}
    >
      {card.thumbnailUrl ? (
        <video ref={video} src={`${card.thumbnailUrl}#t=0.1`} muted loop playsInline preload="metadata" aria-hidden="true" />
      ) : (
        <KindArt card={card} />
      )}
      {card.status === "finished" && (
        <span className="absolute top-2.5 left-2.5">
          <Chip tone="posted">Finished</Chip>
        </span>
      )}
      {card.status === "running" && card.progress != null && (
        <span className="absolute right-2.5 bottom-2.5 left-2.5 h-[3px] bg-white/25 [&_i]:block [&_i]:h-full [&_i]:bg-primary" aria-hidden="true">
          <i style={{ width: `${card.progress}%` }} />
        </span>
      )}
    </div>
  );
}

export function StudioCard({ card, busy, actions }: { card: Card; busy: boolean; actions: CardActions }) {
  const [menu, setMenu] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const upload = !!card.project;

  // Delete is two taps on the same item; the second tap must come within 3 s (same as the old page).
  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), 3000);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !menuRef.current?.contains(event.target as Node)) {
        setMenu(false);
        setConfirming(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menu]);

  const tone =
    card.status === "failed" ? "border-destructive" : card.status === "waiting_founder" ? "border-warning" : card.status === "running" ? "border-foreground" : card.status === "uploading" ? "border-dashed border-input" : "";

  return (
    <article className={cx("relative flex min-w-0 flex-col rounded-[4px] border bg-background", tone)} data-item={card.id}>
      <Thumb card={card} />
      {upload && (
        <div className="absolute top-2 right-2 flex gap-1.5" ref={menuRef}>
          <button
            type="button"
            className="grid size-9 cursor-pointer place-items-center rounded-full border-0 bg-background text-[15px] text-foreground aria-pressed:text-primary-text focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
            aria-pressed={card.favorite}
            aria-label={card.favorite ? `Remove ${card.title} from favorites` : `Add ${card.title} to favorites`}
            disabled={busy}
            onClick={() => actions.toggleFavorite(card)}
          >
            <span aria-hidden="true">{card.favorite ? "★" : "☆"}</span>
          </button>
          <button
            type="button"
            className="grid size-9 cursor-pointer place-items-center rounded-full border-0 bg-background text-[15px] text-foreground aria-pressed:text-primary-text focus-visible:shadow-[var(--focus)] focus-visible:outline-none"
            aria-haspopup="menu"
            aria-expanded={menu}
            aria-label={`More for ${card.title}`}
            onClick={() => {
              setMenu((open) => !open);
              setConfirming(false);
            }}
          >
            <span aria-hidden="true">···</span>
          </button>
          {menu && (
            <div role="menu" className="absolute top-11 right-0 z-5 flex min-w-[190px] flex-col rounded-[4px] border bg-background p-1 shadow-[var(--shadow-pop)] [&_button]:min-h-10 [&_button]:cursor-pointer [&_button]:rounded-[3px] [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-3 [&_button]:text-left [&_button]:text-sm [&_button:hover]:bg-card [&_button[data-confirming]]:bg-destructive-wash">
              <button type="button" role="menuitem" onClick={() => { setMenu(false); setRenaming(card.title); }}>
                Rename
              </button>
              {(card.status === "failed" || card.status === "cancelled") && (
                <button type="button" role="menuitem" disabled={busy} onClick={() => { setMenu(false); actions.retry(card); }}>
                  Process again
                </button>
              )}
              <button type="button" role="menuitem" onClick={() => { setMenu(false); actions.open(card); }}>
                Details
              </button>
              <button
                type="button"
                role="menuitem"
                className="text-destructive"
                disabled={busy}
                data-confirming={confirming || undefined}
                onClick={() => {
                  if (!confirming) {
                    setConfirming(true);
                    return;
                  }
                  setConfirming(false);
                  setMenu(false);
                  actions.remove(card);
                }}
              >
                {confirming ? "Delete? Tap again" : "Delete"}
              </button>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-col items-start gap-1 px-3 py-3.5 [&>span:last-child]:mt-1.5">
        {renaming !== null ? (
          <form
            className="flex w-full flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!renaming.trim()) return;
              actions.rename(card, renaming.trim());
              setRenaming(null);
            }}
          >
            <input aria-label="Title" className={inputClassName} value={renaming} maxLength={120} autoFocus onChange={(e) => setRenaming(e.target.value)} />
            <span className="flex flex-wrap justify-end gap-2">
              <Button compact variant="on-dark" type="submit" disabled={!renaming.trim() || busy}>
                Save
              </Button>
              <Button compact variant="quiet" onClick={() => setRenaming(null)}>
                Cancel
              </Button>
            </span>
          </form>
        ) : (
          <a
            href={`?item=${encodeURIComponent(card.id)}`}
            className="font-semibold text-foreground hover:text-primary-text"
            onClick={(event) => {
              event.preventDefault();
              actions.open(card);
            }}
          >
            {card.title}
          </a>
        )}
        <span className="text-[13px] text-muted-foreground">{card.failure ?? card.subtitle}</span>
        <CardState card={card} busy={busy} actions={actions} />
      </div>
    </article>
  );
}

function CardState({ card, busy, actions }: { card: Card; busy: boolean; actions: CardActions }) {
  switch (card.status) {
    case "uploading":
      return null;
    case "processing":
      return card.project ? (
        <Button compact variant="secondary" disabled={busy} onClick={() => actions.cancel(card)}>
          Cancel
        </Button>
      ) : null;
    case "running":
      return (
        <span className="mt-1.5 flex flex-wrap gap-2">
          <Chip tone="running">Running</Chip>
          <MarkFinished card={card} busy={busy} actions={actions} />
        </span>
      );
    case "waiting_founder":
      return (
        <span className="mt-1.5 flex flex-wrap gap-2">
          {card.approvalId ? (
            <a href={`/app/inbox/${encodeURIComponent(card.approvalId)}`} className="inline-block">
              <Chip tone="waiting">{card.kind === "short" ? "Batch waits on you" : "Price waits on you"}</Chip>
            </a>
          ) : (
            <Chip tone="waiting">Waits on you</Chip>
          )}
          <MarkFinished card={card} busy={busy} actions={actions} />
        </span>
      );
    case "failed":
    case "cancelled":
      return card.project ? (
        <span className="flex flex-wrap justify-end gap-2">
          <Button compact variant="on-dark" disabled={busy} onClick={() => actions.retry(card)}>
            Process again
          </Button>
          <ButtonLink compact variant="secondary" href="/app/editor?panel=upload">
            Use another video
          </ButtonLink>
        </span>
      ) : null;
    case "ready":
    case "finished":
      return (
        <span className="mt-1.5 flex flex-wrap gap-2">
          {(card.project || card.editorHref) && (
            <Button compact variant="secondary" onClick={() => actions.openInEditor(card)} disabled={busy}>
              Open in editor
            </Button>
          )}
          <MarkFinished card={card} busy={busy} actions={actions} />
          {card.canCutShorts && card.clipId && (
            <Button compact variant="on-dark" disabled={busy} data-testid="studio-cut-shorts" onClick={() => actions.cutShorts(card.clipId!)}>
              Cut shorts
            </Button>
          )}
        </span>
      );
  }
}

/** Marks a built video finished: the same decision as approving its finished-video card. */
function MarkFinished({ card, busy, actions }: { card: Card; busy: boolean; actions: CardActions }) {
  if (!card.canMarkFinished || !card.clipId || !card.documentHash) return null;
  const { clipId, documentHash } = card;
  return (
    <Button compact variant="on-dark" disabled={busy} data-testid="studio-mark-finished" onClick={() => actions.markFinished(clipId, documentHash)}>
      Mark finished
    </Button>
  );
}
