"use client";

/**
 * Captions on a finished video or shorts card (P3 F8): one per platform profile, with the profile's limits
 * (`packages/contracts/platforms.json`) counted as the founder types. Saving sends `edit_caption` with the card's
 * hash; the card keeps its id and gets a new hash.
 */

import { useState } from "react";

import { Button, Chip } from "@/components/ui";
import { countHashtags, profileOf } from "@/lib/cmo/platforms";
import type { Caption } from "@/lib/screens/approval-card";

import { inputClassName } from "@/components/shadcn/input";
import { textareaClassName } from "@/components/shadcn/textarea";
import { cn } from "@/lib/utils";

export type SaveCaption = (caption: Caption) => Promise<boolean>;

/** Characters as SQL's `char_length` counts them (code points), so the counter and the server agree. */
export const charCount = (text: string) => Array.from(text).length;

export function CaptionList({ captions, idBase, heading, editable, onSave }: { captions: Caption[]; idBase: string; heading: string; editable: string | null; onSave: SaveCaption }) {
  if (captions.length === 0) return null;
  return (
    <section className="flex flex-col gap-1.5 [&_ul]:m-0 [&_ul]:flex [&_ul]:list-none [&_ul]:flex-col [&_ul]:gap-1.5 [&_ul]:p-0" aria-label={heading}>
      <p className="m-0 text-[12.5px] font-normal text-subtle">{heading}</p>
      <ul>
        {captions.map((caption) => (
          <CaptionItem key={caption.id} caption={caption} idBase={`${idBase}-${caption.id}`} editable={editable} onSave={onSave} />
        ))}
      </ul>
    </section>
  );
}

/** `editable`: null when the founder may edit, else why not (shown as the button's title). */
function CaptionItem({ caption, idBase, editable, onSave }: { caption: Caption; idBase: string; editable: string | null; onSave: SaveCaption }) {
  const profile = profileOf(caption.profile);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState(caption.text);
  const [title, setTitle] = useState(caption.title ?? "");
  if (!profile) return null;

  const shown = editing ? text : caption.text;
  const length = charCount(shown);
  const tags = countHashtags(shown);
  const titleLength = charCount(editing ? title : (caption.title ?? ""));
  const tooLong = length > profile.limit;
  const tooManyTags = tags > profile.hashtags;
  const titleWrong = profile.title !== null && (titleLength === 0 || titleLength > profile.title);
  const empty = text.trim().length === 0;
  const changed = text !== caption.text || (profile.title !== null && title !== (caption.title ?? ""));

  async function save() {
    if (busy || !changed || empty || tooLong || tooManyTags || titleWrong) return;
    setBusy(true);
    const ok = await onSave({ ...caption, text: text.trim(), title: profile!.title !== null ? title.trim() : null });
    setBusy(false);
    if (ok) setEditing(false);
  }

  return (
    <li className="flex min-w-0 flex-col gap-1.5 rounded-lg border bg-background px-3 py-2.5 text-[13px] text-foreground [&_p]:whitespace-pre-wrap" data-testid="caption" data-profile={caption.profile}>
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[13px]">
        <b>{profile.label}</b>
        <span className="flex flex-wrap gap-1.5">
          <Chip tone={tooLong ? "stuck" : "posted"} aria-label={`${length} of ${profile.limit} characters`}>
            {length}/{profile.limit}
          </Chip>
          <Chip tone={tooManyTags ? "stuck" : "idle"} aria-label={`${tags} of at most ${profile.hashtags} hashtags`}>
            #{tags}/{profile.hashtags}
          </Chip>
        </span>
      </div>
      {editing ? (
        <form
          className="flex flex-col gap-2 [&_textarea]:min-h-24"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {profile.title !== null ? (
            <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" htmlFor={`${idBase}-title`}>
              <span>
                Title ({titleLength}/{profile.title})
              </span>
              <input id={`${idBase}-title`} className={cn(inputClassName, "h-8")} value={title} onChange={(event) => setTitle(event.target.value)} />
            </label>
          ) : null}
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" htmlFor={`${idBase}-text`}>
            <span>{profile.kind === "youtube" ? "Description" : "Caption"}</span>
            <textarea id={`${idBase}-text`} className={textareaClassName} value={text} onChange={(event) => setText(event.target.value)} />
          </label>
          {tooManyTags ? <p className="m-0 text-xs text-destructive">At most {profile.hashtags} hashtags here.</p> : null}
          {tooLong ? <p className="m-0 text-xs text-destructive">At most {profile.limit} characters here.</p> : null}
          {titleWrong && editing ? <p className="m-0 text-xs text-destructive">The title needs 1 to {profile.title} characters.</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="submit" variant="primary" compact disabled={busy || !changed || empty || tooLong || tooManyTags || titleWrong}>
              Save caption
            </Button>
            <Button
              variant="quiet"
              compact
              disabled={busy}
              onClick={() => {
                setText(caption.text);
                setTitle(caption.title ?? "");
                setEditing(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          {caption.title ? <p className="font-semibold">{caption.title}</p> : null}
          <p className="m-0 text-[15.5px] leading-[1.55] whitespace-pre-line text-foreground [overflow-wrap:anywhere]">{caption.text}</p>
          <div>
            <Button
              variant="secondary"
              compact
              disabled={!!editable}
              title={editable ?? undefined}
              aria-label={`Edit ${profile.label}`}
              onClick={() => {
                setText(caption.text);
                setTitle(caption.title ?? "");
                setEditing(true);
              }}
            >
              Edit
            </Button>
          </div>
        </>
      )}
    </li>
  );
}
