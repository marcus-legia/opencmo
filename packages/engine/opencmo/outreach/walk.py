"""The coverage book (spec 08 §5): which way of searching has been read where, and where to go next.

A cell is one zone × one way of searching (`Plan`) × one place. The book keeps, for every cell, where its next page
starts and what it has brought so far. A run reads one page of one cell at a time:

- a way of searching (zone × plan) never tried comes first, zone after zone, so a new source always gets a try;
- after that the way of searching with the most addresses per credit, times its zone's weight (spec 07); every fifth
  pick goes to the one read least, so the book never settles on what it knew first;
- a way of searching reads its places in order: the current one until it has no next page, then the next one
  (Austin, then Round Rock …);
- a cell whose source has no next page is done; it opens again after its source's `reopen_days` (a day for job posts
  and launches, a week for ads and events, a month for places and profiles).

Nothing here calls a service: `read` does, and `spent` says how many credits have gone so far.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from typing import Any

from opencmo.outreach.clients import SourceError
from opencmo.outreach.sources import COUNTRY_NAMES, SOURCES, Area, Lead, Page, Plan, Zone

log = logging.getLogger(__name__)

#: Every n-th pick goes to a cell never read, when there is one (spec 08 §5: about one in five).
EXPLORE_EVERY = 5
#: Text sources (a place's name in the query) search the scope itself, then its first cities.
TEXT_CITIES = 10
#: Cities a point source (Maps) walks through in one zone, nearest or biggest first.
POINT_CITIES = 60
DEFAULT_WEIGHT = 2
#: In a cursor, how far into a half-read page the run got: {"at": the page's own cursor, RESUME: leads handed out}.
RESUME = "_next_lead"


@dataclass
class Cell:
    zone: Zone
    plan: Plan
    place: Area | None
    cursor: object | None = None
    done: bool = False
    last_at: float | None = None
    pages: int = 0
    leads: int = 0
    found: int = 0
    credits: int = 0
    read_now: bool = field(default=False, compare=False)  # read in this run

    @property
    def key(self) -> str:
        return f"{self.zone.id}|{self.plan.key}|{self.place.key if self.place else '*'}"

    def row(self) -> dict[str, Any]:
        return {"zone_id": self.zone.id, "plan_key": self.plan.key, "place_key": self.place.key if self.place else "*",
                "cursor": self.cursor, "done": self.done, "last_at": self.last_at, "pages": self.pages,
                "leads": self.leads, "found": self.found, "credits": self.credits}


def places_for(geo: str, zone: Zone) -> list[Area | None]:
    """The places a source walks for a zone, top first (spec 08 §3c)."""
    if geo == "none":
        return [None]
    if geo == "country":
        codes = list(dict.fromkeys(p.country for p in zone.places if p.country)) or ["US"]
        return [Area(f"country:{c}", COUNTRY_NAMES.get(c, c), "country", c) for c in codes]
    if geo == "point":
        cities = [c for c in zone.cities if c.lat is not None and c.lng is not None][:POINT_CITIES]
        if cities:
            return list(cities)
        texts = [p for p in zone.places if p.level in ("city", "text")]
        return list(texts) or [None]
    # text: the scope itself (Texas), then its first cities (Austin, Houston …)
    seen: dict[str, Area] = {}
    for place in [*zone.places, *zone.cities[:TEXT_CITIES]]:
        seen.setdefault(place.key, place)
    return list(seen.values()) or [None]


def build(zones: list[Zone], book: list[dict[str, Any]], now: float) -> list[Cell]:
    """Every cell of every zone, with what the book remembers; finished cells whose time has come open again."""
    rows = {f"{r.get('zone_id')}|{r.get('plan_key')}|{r.get('place_key')}": r for r in book if isinstance(r, dict)}
    per_zone: list[list[Cell]] = []
    for zone in zones:
        cells: list[Cell] = []
        for plan in zone.plans:
            source = SOURCES.get(plan.source)
            if source is None:
                continue
            for place in places_for(source.geo, zone):
                cell = Cell(zone, plan, place)
                row = rows.get(cell.key)
                if row:
                    cell.cursor, cell.done = row.get("cursor"), bool(row.get("done"))
                    cell.last_at = float(row["last_at"]) if row.get("last_at") is not None else None
                    for name in ("pages", "leads", "found", "credits"):
                        setattr(cell, name, int(row.get(name) or 0))
                    if cell.done and (cell.last_at is None or now - cell.last_at >= source.reopen_days * 86_400):
                        cell.cursor, cell.done = None, False
                cells.append(cell)
        per_zone.append(cells)
    # Zone after zone, so the first picks among cells never read spread over every zone.
    out: list[Cell] = []
    for i in range(max((len(c) for c in per_zone), default=0)):
        out.extend(cells[i] for cells in per_zone if i < len(cells))
    return out


def walk(cells: list[Cell], read: Callable[[Cell], Page], spent: Callable[[], int], now: Callable[[], float],
         failed: dict[str, str], weights: dict[str, int] | None = None,
         stop: Callable[[], bool] | None = None) -> Iterator[tuple[Cell, Lead]]:
    """Leads one page at a time, from the cell that should be read next. A source that fails is left alone for the
    rest of the run (`failed[source] = reason`); its cells keep their place in the book. `stop` is asked before every
    paid page, so pages with no new lead (empty, all seen, all out of scope) never read past the run's limits, and
    before every lead that is read only when wanted (`Lead.later`)."""
    groups: dict[tuple[str, str], list[Cell]] = {}
    for c in cells:
        groups.setdefault((c.zone.id, c.plan.key), []).append(c)

    def weight(c: Cell) -> int:
        return max(1, min(3, (weights or {}).get(c.zone.id, DEFAULT_WEIGHT)))

    picks = 0
    while True:
        heads: list[tuple[list[Cell], Cell]] = []
        for group in groups.values():
            if group[0].plan.source in failed:
                continue
            live = [c for c in group if not c.done]
            if live:
                heads.append((group, next((c for c in live if c.pages > 0), live[0])))
        if not heads or (stop is not None and stop()):
            return
        untried = [h for h in heads if not any(c.pages > 0 for c in h[0])]
        if untried:
            cell = untried[0][1]
        elif picks % EXPLORE_EVERY == EXPLORE_EVERY - 1:
            cell = min(heads, key=lambda h: sum(c.pages for c in h[0]))[1]
        else:
            def score(h: tuple[list[Cell], Cell]) -> float:
                group = h[0]
                return (sum(c.found for c in group) + 1) / (sum(c.credits for c in group) + 1) * weight(h[1])
            cell = max(heads, key=score)[1]
        picks += 1
        # A page left half read (the run stopped inside it) is read again and goes on after what was handed out.
        at, skip = cell.cursor, 0
        if isinstance(at, dict) and RESUME in at:
            at, skip = at.get("at"), max(0, int(at.get(RESUME) or 0))
            cell.cursor = at
        before = spent()
        try:
            page = read(cell)
        except SourceError as error:
            log.warning("Outreach source %s stopped: %s", cell.plan.source, error)
            failed[cell.plan.source] = str(error)[:200]
            cell.cursor = {"at": at, RESUME: skip} if skip else at
            continue
        cell.credits += max(0, spent() - before)
        cell.pages += 1
        cell.read_now = True
        cell.last_at = now()
        if skip == 0:
            cell.leads += len(page.leads)
        cell.done = False
        finished = True
        for i in range(skip, len(page.leads)):
            # Until the page is through, the book says where in it to go on.
            cell.cursor = {"at": at, RESUME: i}
            lead = page.leads[i]
            if lead.later is not None:
                # A lead not read yet (ads, events, profiles): read only now that the run asks for one more person.
                if stop is not None and stop():
                    return
                before = spent()
                try:
                    made = lead.later()
                except SourceError as error:
                    log.warning("Outreach source %s stopped: %s", cell.plan.source, error)
                    failed[cell.plan.source] = str(error)[:200]
                    finished = False
                    break
                finally:
                    cell.credits += max(0, spent() - before)
                if made is None:
                    continue
                lead = made
            if i + 1 < len(page.leads):
                cell.cursor = {"at": at, RESUME: i + 1}
            else:
                cell.cursor, cell.done = page.cursor, page.cursor is None
            yield cell, lead
        if finished:
            cell.cursor = page.cursor
            cell.done = page.cursor is None


def in_scope(cell: Cell, lead: Lead) -> bool:
    """Marcus 2026-12-24: when the founder chose only cities, a lead from a source that cannot narrow by place is kept
    only when it says it is in one of them. Sources that search a point or put the place in the query are in scope."""
    source = SOURCES.get(cell.plan.source)
    places = cell.zone.places
    if source is None or source.geo in ("point", "text") or not places or any(p.level != "city" for p in places):
        return True
    where = (lead.where or "").lower()
    return bool(where) and any(p.name.lower().split(",")[0] in where for p in places)
