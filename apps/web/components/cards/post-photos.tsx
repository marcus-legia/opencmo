"use client";

import { useEffect, useRef, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import type { ApprovalCard } from "@/lib/screens/approval-card";
import { PHOTO_MAX_BYTES, POST_PHOTO_TYPES } from "@/lib/photo-posts";
import { createClient } from "@/lib/supabase/client";
import { uploadPhoto } from "@/lib/photo-upload-client";
import { cn } from "@/lib/utils";

import { QuoteCardMaker } from "./quote-card";

/** `post_photos_save` holds the same number: X takes 4, and one core post serves every platform of its slot. */
export const POST_PHOTO_LIMIT = 4;

/** Short-lived links to the founder's own photos; the `photos` bucket lets a founder read only their own folder. */
export function useSignedPhotos(objects: readonly string[]): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = objects.join("\n");
  useEffect(() => {
    if (!objects.length) return;
    let live = true;
    void createClient()
      .storage.from("photos")
      .createSignedUrls([...objects], 3600)
      .then(({ data }) => {
        if (!live || !data) return;
        setUrls(Object.fromEntries(data.flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl]] : []))));
      });
    return () => {
      live = false;
    };
    // `key` stands for the list: a new array with the same photos must not sign them again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return urls;
}

/** The photos that go out with a post, in order; with `onRemove`, each has a remove button. */
export function PhotoStrip({
  photos,
  label,
  onRemove,
  disabled,
}: {
  photos: readonly string[];
  label: string;
  onRemove?: (object: string) => void;
  disabled?: boolean;
}) {
  const urls = useSignedPhotos(photos);
  if (!photos.length) return null;
  return (
    <ol className="mt-2 mb-0 grid max-w-[420px] basis-full list-none grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-1.5 p-0 [&_li]:relative [&_li]:aspect-square [&_li]:overflow-hidden [&_li]:rounded-lg [&_li]:border [&_li]:bg-background [&_img]:block [&_img]:size-full [&_img]:object-cover [&_button]:absolute [&_button]:top-1 [&_button]:right-1 [&_button]:size-[26px] [&_button]:cursor-pointer [&_button]:rounded-full [&_button]:border-0 [&_button]:bg-black/60 [&_button]:text-[15px] [&_button]:leading-none [&_button]:text-white" aria-label={label} data-testid="card-photos">
      {photos.map((object, i) => (
        <li key={object}>
          {urls[object] ? (
            // eslint-disable-next-line @next/next/no-img-element -- a signed link to the founder's own photo
            <img src={urls[object]} alt={`Photo ${i + 1}`} />
          ) : (
            <span className="flex h-full items-center justify-center font-mono text-[11px] font-medium text-muted-foreground">Photo {i + 1}</span>
          )}
          {onRemove ? (
            <button type="button" aria-label={`Remove photo ${i + 1}`} disabled={disabled} onClick={() => onRemove(object)}>
              ×
            </button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/**
 * The founder's own photos on a text post (owner, 2026-11-13): add up to four, remove one. Each upload goes from the
 * browser to Storage with a reservation; the list is saved in order and answers the card that now carries them.
 */
export function PostPhotos({
  itemId,
  photos,
  sample,
  onCard,
  onError,
}: {
  itemId: string;
  photos: readonly string[];
  sample: boolean;
  /** The post card as it now waits, with the photos in its hash; null once approved (its schedule cards ask again). */
  onCard: (card: ApprovalCard | null) => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const room = POST_PHOTO_LIMIT - photos.length;

  async function save(next: string[]) {
    const answer = await api<{ card: ApprovalCard | null }>(
      `/cmo/items/${encodeURIComponent(itemId)}/photos`,
      jsonBody({ photos: next, previous: [...photos] }, "PUT"),
    );
    onCard(answer.card);
  }

  async function add(files: FileList | null) {
    const picked = Array.from(files ?? []);
    if (input.current) input.current.value = "";
    if (!picked.length) return;
    if (sample) return onError("Sample card: nothing was uploaded.");
    if (picked.length > room) return onError(`A post takes up to ${POST_PHOTO_LIMIT} photos.`);
    const bad = picked.find((f) => !(POST_PHOTO_TYPES as readonly string[]).includes(f.type) || f.size > PHOTO_MAX_BYTES);
    if (bad) return onError("Use JPEG or PNG photos of 10 MB at most: Threads and LinkedIn do not take WebP.");
    const added: string[] = [];
    try {
      for (const [i, file] of picked.entries()) {
        setBusy(`Uploading ${i + 1} of ${picked.length}…`);
        added.push(await uploadPhoto(`/cmo/items/${encodeURIComponent(itemId)}/photos/uploads`, file));
      }
      setBusy("Saving…");
      await save([...photos, ...added]);
    } catch (error) {
      onError(error instanceof ApiError || error instanceof Error ? error.message : "The upload stopped. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(object: string) {
    if (sample) return onError("Sample card: nothing was changed.");
    setBusy("Saving…");
    try {
      await save(photos.filter((p) => p !== object));
    } catch (error) {
      onError(error instanceof ApiError ? error.message : "Could not remove the photo. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="contents [&>p]:text-xs" data-testid="post-photos">
      <PhotoStrip photos={photos} label="Your photos, in posting order" onRemove={(object) => void remove(object)} disabled={busy !== null} />
      {room > 0 ? (
        <label className={cn("relative inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-lg border bg-transparent px-2.5 text-[12.5px] font-medium text-foreground hover:bg-background focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-primary disabled:cursor-default disabled:opacity-50 [&_input]:absolute [&_input]:size-px [&_input]:opacity-0", busy && "cursor-progress")} title={`Your own photos, up to ${POST_PHOTO_LIMIT}. They go out with the post on every platform.`}>
          <input ref={input} type="file" accept={POST_PHOTO_TYPES.join(",")} multiple disabled={busy !== null} onChange={(e) => void add(e.target.files)} />
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect width="18" height="18" x="3" y="3" rx="2" />
            <circle cx="9" cy="9" r="2" />
            <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
          </svg>
          <span>{busy ?? (photos.length ? "Add more photos" : "Add photos")}</span>
        </label>
      ) : busy ? (
        <span className="text-xs text-muted-foreground">{busy}</span>
      ) : null}
      {!sample ? <QuoteCardMaker itemId={itemId} photos={photos} disabled={busy !== null} onError={onError} save={save} /> : null}
    </div>
  );
}
