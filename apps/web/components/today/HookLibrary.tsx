import { BODY_SHAPES, HOOK_FORMULAS, MEASURED_SHAPES, NEEDS, type FormulaNeed } from "@/lib/cmo/writer/hooks";

import { PageHeader } from "./PageHeader";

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
    <main className="fd-page" data-testid="hook-library">
      <PageHeader title="Library" status={`${MEASURED_SHAPES.length + HOOK_FORMULAS.length} openings and ${BODY_SHAPES.length} body shapes your agents write from.`} />

      <section className="ui-card" data-testid="hook-measured">
        <div className="ui-card__head">
          <h2>Measured openings</h2>
          <span className="ui-chip ui-num">{MEASURED_SHAPES.length}</span>
        </div>
        <p className="ui-t-sm ui-muted">Shapes measured on 1,369 saved posts. The example line is one real person&apos;s: the agents copy the shape, never the words.</p>
        <ol className="hl-list">
          {MEASURED_SHAPES.map((s) => (
            <li key={s.name} className="hl-item">
              <div className="hl-item__head">
                <b>{s.name.charAt(0) + s.name.slice(1).toLowerCase()}</b>
                <span className="ui-chip" title={NEEDS[s.needs]}>
                  Needs {NEED_LABEL[s.needs].toLowerCase()}
                </span>
              </div>
              <p className="ui-t-sm">{s.pattern}</p>
              <p className="ui-t-sm hl-like">“{s.like}”</p>
              {s.note ? <p className="ui-t-xs ui-muted">{s.note}</p> : null}
              {s.fails ? <p className="ui-t-xs ui-muted">{s.fails}</p> : null}
            </li>
          ))}
        </ol>
      </section>

      <section className="ui-card" data-testid="hook-formulas">
        <div className="ui-card__head">
          <h2>Opening formulas</h2>
          <span className="ui-chip ui-num">{HOOK_FORMULAS.length}</span>
        </div>
        <p className="ui-t-sm ui-muted">Grouped by what the post must already have. An agent only picks a formula the day&apos;s material can carry.</p>
        {byNeed.map(({ need, list }) => (
          <details key={need} className="hl-group" open={need === "number"}>
            <summary>
              <b>{NEED_LABEL[need]}</b> <span className="ui-t-xs ui-muted">· {list.length} · {NEEDS[need]}</span>
            </summary>
            <ul className="hl-list">
              {list.map((f) => (
                <li key={f.pattern} className="ui-t-sm">
                  {f.pattern}
                </li>
              ))}
            </ul>
          </details>
        ))}
      </section>

      <section className="ui-card" data-testid="hook-bodies">
        <div className="ui-card__head">
          <h2>Body shapes</h2>
          <span className="ui-chip ui-num">{BODY_SHAPES.length}</span>
        </div>
        <ol className="hl-list">
          {BODY_SHAPES.map((b) => (
            <li key={b.name} className="hl-item">
              <div className="hl-item__head">
                <b>{b.name.charAt(0) + b.name.slice(1).toLowerCase()}</b>
                <span className="ui-chip" title={NEEDS[b.needs]}>
                  Needs {NEED_LABEL[b.needs].toLowerCase()}
                </span>
              </div>
              <p className="ui-t-sm">{b.pattern}</p>
              {b.fails ? <p className="ui-t-xs ui-muted">{b.fails}</p> : null}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
