import { BODY_SHAPES, HOOK_FORMULAS, MEASURED_SHAPES, NEEDS, type FormulaNeed } from "@/lib/cmo/writer/hooks";

import { PageHeader } from "./PageHeader";

import { chip, surface, surfaceHead } from "@/components/shadcn/classes";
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
const NEED_ORDER: readonly FormulaNeed[] = ["number", "story", "belief", "promise", "name", "action", "quote"];

/**
 * The Library (owner, 2026-12-20: "library là của hooks"): the openings and body shapes every agent writes from, read
 * straight from `lib/cmo/writer/hooks.ts`, so the page and the writers cannot disagree. Each opening says what the post
 * must already have to use it; the measured ones carry one real line, there to show the shape, never to be reused.
 */
export function HookLibrary() {
  const byNeed = NEED_ORDER.map((need) => ({ need, list: HOOK_FORMULAS.filter((f) => f.needs === need) })).filter((g) => g.list.length);
  return (
    <main className="relative mx-auto min-h-0 w-full max-w-[920px] flex-auto overflow-auto px-6 pt-6 pb-10 max-sm:px-4 max-sm:pt-4 max-sm:pb-8 has-[>.ag-work]:max-w-[1240px] has-[>.ag-work]:[container-type:inline-size] grid gap-4" data-testid="hook-library">
      <PageHeader title="Library" status={`${MEASURED_SHAPES.length + HOOK_FORMULAS.length} openings and ${BODY_SHAPES.length} body shapes your agents write from.`} />

      <section className={surface} data-testid="hook-measured">
        <div className={surfaceHead}>
          <h2>Measured openings</h2>
          <span className={cn(chip, "tabular-nums")}>{MEASURED_SHAPES.length}</span>
        </div>
        <p className="text-sm leading-normal text-muted-foreground">Shapes measured on 1,369 saved posts. The example line is one real person&apos;s: the agents copy the shape, never the words.</p>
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
      </section>

      <section className={surface} data-testid="hook-formulas">
        <div className={surfaceHead}>
          <h2>Opening formulas</h2>
          <span className={cn(chip, "tabular-nums")}>{HOOK_FORMULAS.length}</span>
        </div>
        <p className="text-sm leading-normal text-muted-foreground">Grouped by what the post must already have. An agent only picks a formula the day&apos;s material can carry.</p>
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
      </section>

      <section className={surface} data-testid="hook-bodies">
        <div className={surfaceHead}>
          <h2>Body shapes</h2>
          <span className={cn(chip, "tabular-nums")}>{BODY_SHAPES.length}</span>
        </div>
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
      </section>
    </main>
  );
}
