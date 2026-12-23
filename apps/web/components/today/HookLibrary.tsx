import type { ReactNode } from "react";

import { POST_FORMATS, type Material } from "@/lib/cmo/writer/formats";
import { BODY_SHAPES, HOOK_FORMULAS, MEASURED_SHAPES, NEEDS, READER_FORMULAS, type FormulaNeed } from "@/lib/cmo/writer/hooks";

import { Badge } from "@/components/shadcn/badge";
import { cardSurfaceClassName } from "@/components/shadcn/card";
import { chip } from "@/components/shadcn/classes";
import { cn } from "@/lib/utils";

const NEED_LABEL: Record<FormulaNeed, string> = {
  number: "A number",
  story: "A story",
  belief: "A belief",
  promise: "A promise",
  name: "A name",
  action: "An action",
  quote: "A quote",
};
/** What a format needs before an agent may use it, in the founder's words. */
const MATERIAL_LABEL: Record<keyof Material, string> = {
  founder: "something you did",
  number: "a number you measured",
  people: "real conversations",
  pastList: "a list you posted before",
};
const sentence = (name: string) => name.charAt(0) + name.slice(1).toLowerCase();
const NEED_ORDER: readonly FormulaNeed[] = ["number", "story", "belief", "promise", "name", "action", "quote"];

/** One closed card: five titles fit a phone, and each opens to its list. */
function Section({ id, title, about, count, children }: { id: string; title: string; about: string; count: number; children: ReactNode }) {
  return (
    <details className={cn(cardSurfaceClassName, "group min-w-0")} data-testid={id}>
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl p-5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <div className="grid min-w-0 flex-auto gap-1">
          <h2 className="m-0 text-base leading-snug font-semibold">{title}</h2>
          <p className="m-0 text-sm text-muted-foreground">{about}</p>
        </div>
        <Badge variant="secondary" className="tabular-nums">
          {count}
        </Badge>
        <svg viewBox="0 0 24 24" className="size-4 shrink-0 fill-none stroke-current text-muted-foreground transition-transform [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:2] group-open:rotate-180" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="px-5 pb-5">{children}</div>
    </details>
  );
}

/**
 * The Library's "Templates" tab: the openings and post formats every agent writes from, read
 * straight from `lib/cmo/writer/hooks.ts` and `formats.ts`, so the page and the writers cannot disagree. Each opening says what the post
 * must already have to use it; the measured ones carry one real line, there to show the shape, never to be reused.
 */
export function HookLibrary() {
  const byNeed = NEED_ORDER.map((need) => ({ need, list: HOOK_FORMULAS.filter((f) => f.needs === need) })).filter((g) => g.list.length);
  return (
    <div className="grid min-w-0 gap-4" data-testid="hook-library">
      <p className="m-0 text-sm text-muted-foreground">
        How your agents write: first lines and post layouts. Tap one to see what is inside.
      </p>

      <Section id="post-formats" title="Ways to build a post" about="Your agent picks the one that fits the idea. Examples are made up." count={POST_FORMATS.length}>
        <ul className="mt-3 mb-0 grid list-none gap-0 p-0">
          {POST_FORMATS.map((f) => (
            <li key={f.id}>
              <details className="border-t py-3 [&>summary]:cursor-pointer">
                <summary>
                  <b>{f.name}</b>
                  {f.needs.length ? <span className="text-xs leading-snug text-muted-foreground"> · needs {f.needs.map((n) => MATERIAL_LABEL[n]).join(" and ")}</span> : null}
                </summary>
                <p className="mt-2 mb-0 text-sm leading-normal">{f.frame}</p>
                <p className="mt-2 mb-0 rounded-md bg-muted px-3 py-2 text-sm leading-normal whitespace-pre-line">{f.example}</p>
              </details>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="hook-reader" title="First lines about the reader" about="Start with the reader, not with you." count={READER_FORMULAS.length}>
        <ul className="mt-3 mb-0 grid gap-3 pl-5">
          {READER_FORMULAS.map((h) => (
            <li key={h.name} className="text-sm leading-normal">
              <b>{sentence(h.name)}</b>
              <br />
              {h.pattern}
            </li>
          ))}
        </ul>
      </Section>

      <Section id="hook-measured" title="First lines from real posts" about="Your agent copies the pattern, never the words." count={MEASURED_SHAPES.length}>
        <ol className="mt-3 mb-0 grid gap-3 pl-5">
          {MEASURED_SHAPES.map((s) => (
            <li key={s.name} className="grid gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <b>{s.name.charAt(0) + s.name.slice(1).toLowerCase()}</b>
                <span className={chip} title={NEEDS[s.needs]}>
                  Needs {NEED_LABEL[s.needs].toLowerCase()}
                </span>
              </div>
              <p className="text-sm leading-normal">{s.pattern}</p>
              <p className="text-sm leading-normal italic">“{s.like}”</p>
              {s.note ? <p className="text-xs leading-snug text-muted-foreground">{s.note}</p> : null}
              {s.fails ? <p className="text-xs leading-snug text-muted-foreground">{s.fails}</p> : null}
            </li>
          ))}
        </ol>
      </Section>

      <Section id="hook-formulas" title="Fill-in first lines" about="Grouped by what your post needs to have." count={HOOK_FORMULAS.length}>
        {byNeed.map(({ need, list }) => (
          <details key={need} className="border-t py-3 [&>summary]:cursor-pointer" open={need === "number"}>
            <summary>
              <b>{NEED_LABEL[need]}</b> <span className="text-xs leading-snug text-muted-foreground">· {list.length} · {NEEDS[need]}</span>
            </summary>
            <ul className="mt-3 mb-0 grid gap-3 pl-5">
              {list.map((f) => (
                <li key={f.pattern} className="text-sm leading-normal">
                  {f.pattern}
                </li>
              ))}
            </ul>
          </details>
        ))}
      </Section>

      <Section id="hook-bodies" title="Ways to build a Reddit post" about="Longer posts, for Reddit only." count={BODY_SHAPES.length}>
        <ol className="mt-3 mb-0 grid gap-3 pl-5">
          {BODY_SHAPES.map((b) => (
            <li key={b.name} className="grid gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <b>{b.name.charAt(0) + b.name.slice(1).toLowerCase()}</b>
                <span className={chip} title={NEEDS[b.needs]}>
                  Needs {NEED_LABEL[b.needs].toLowerCase()}
                </span>
              </div>
              <p className="text-sm leading-normal">{b.pattern}</p>
              {b.fails ? <p className="text-xs leading-snug text-muted-foreground">{b.fails}</p> : null}
            </li>
          ))}
        </ol>
      </Section>
    </div>
  );
}
