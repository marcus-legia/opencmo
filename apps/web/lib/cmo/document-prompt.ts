/**
 * The founder's documents as a model reads them. A pillar's `quotes` and `sources` are for the founder to check a line
 * against: strangers' own words, copied. No model gets them (review, 2026-12-22), or a sentence in a Reddit comment would
 * reach the chat as if the founder had written it. Pure.
 */

type Body = Record<string, unknown>;
const rows = (body: unknown): Body[] => {
  const pillars = body && typeof body === "object" ? (body as Body).pillars : undefined;
  return Array.isArray(pillars) ? pillars.filter((p): p is Body => typeof p === "object" && p !== null) : [];
};

/** The document without what strangers said. */
export function forModel(body: unknown): unknown {
  if (!rows(body).length) return body;
  return { ...(body as Body), pillars: rows(body).map(({ quotes: _quotes, sources: _sources, ...pillar }) => pillar) };
}

/** The same as JSON that cannot close the tag around it. */
export const documentJson = (body: unknown): string => JSON.stringify(forModel(body)).replace(/</g, "\\u003c");

/** Pillars a model wrote again without the sources it never saw: a pillar that kept its name keeps them. */
export function keepSources(before: unknown, after: Body): Body {
  const old = new Map(rows(before).map((p) => [p.name, p]));
  if (!rows(after).length) return after;
  return {
    ...after,
    pillars: rows(after).map((pillar) => {
      const was = old.get(pillar.name);
      return { ...pillar, ...(was?.quotes ? { quotes: was.quotes } : {}), ...(was?.sources ? { sources: was.sources } : {}) };
    }),
  };
}
