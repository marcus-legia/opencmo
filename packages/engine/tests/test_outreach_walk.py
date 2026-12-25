"""The coverage book (spec 08 §5): which page is read next, what is remembered, when a finished place opens again."""

from __future__ import annotations

from opencmo.outreach.clients import SourceError
from opencmo.outreach.sources import Area, Lead, Page, Plan, Zone
from opencmo.outreach.walk import EXPLORE_EVERY, build, in_scope, places_for, walk

DAY = 86_400
AUSTIN = Area("US-TX-1", "Austin", "city", "US", 30.27, -97.74)
DALLAS = Area("US-TX-2", "Dallas", "city", "US", 32.78, -96.80)
TEXAS = Area("US-TX", "Texas", "region", "US")


def _lead(site: str, where: str | None = None) -> Lead:
    return Lead(site=site, name=site, source_url=None, signal="", mode="business", where=where)


def test_places_follow_the_source():
    zone = Zone("z", "Venues", (Plan("maps", "venue"),), places=(TEXAS,), cities=(AUSTIN, DALLAS))
    assert places_for("point", zone) == [AUSTIN, DALLAS], "Maps walks the cities, nearest or biggest first"
    assert places_for("text", zone) == [TEXAS, AUSTIN, DALLAS], "the scope itself, then its cities"
    assert [p.key for p in places_for("country", zone)] == ["country:US"]
    assert places_for("none", zone) == [None]


def test_every_way_of_searching_gets_a_try_then_the_best_one_is_read():
    zone = Zone("z", "Venues", (Plan("maps", "venue"), Plan("google", "venue")), places=(AUSTIN,), cities=(AUSTIN,))
    cells = build([zone], [], now=0)
    spent = [0]
    order: list[str] = []

    def read(cell):
        order.append(cell.plan.source)
        spent[0] += 1 if cell.plan.source == "maps" else 10  # Maps is cheap, this Google search is not
        return Page([_lead(f"{cell.plan.source}{len(order)}.com")], len(order))

    gen = walk(cells, read, lambda: spent[0], lambda: 100.0, {})
    for _ in range(8):
        cell, _ = next(gen)
        cell.found += 1
    assert order[:2] == ["maps", "google"], "nothing tried yet: each way once"
    picks = order[2:]
    assert picks.count("maps") > picks.count("google") >= 1, "the cheaper source is read more, the other still gets a turn"
    assert len(picks) >= EXPLORE_EVERY


def test_a_finished_place_hands_over_to_the_next_city():
    zone = Zone("z", "Venues", (Plan("maps", "venue"),), places=(TEXAS,), cities=(AUSTIN, DALLAS))
    cells = build([zone], [], now=0)
    seen: list[str] = []

    def read(cell):
        seen.append(cell.place.name)
        return Page([_lead(f"{cell.place.name}{len(seen)}.com")], None)  # one page each

    list(walk(cells, read, lambda: 0, lambda: 5.0, {}))
    assert seen == ["Austin", "Dallas"]
    assert all(c.done and c.last_at == 5.0 for c in cells)


def test_the_book_remembers_and_opens_again_after_its_time():
    zone = Zone("z", "Venues", (Plan("maps", "venue"), Plan("hiring", "events manager")), places=(AUSTIN,), cities=(AUSTIN,))
    book = [
        {"zone_id": "z", "plan_key": "maps:venue", "place_key": "US-TX-1", "cursor": 4, "done": False, "last_at": 0,
         "pages": 3, "leads": 60, "found": 20, "credits": 3},
        {"zone_id": "z", "plan_key": "hiring:events manager", "place_key": "US-TX-1", "cursor": None, "done": True,
         "last_at": 0, "pages": 2, "leads": 10, "found": 4, "credits": 20},
    ]
    today = build([zone], book, now=DAY // 2)
    maps, hiring = today
    assert (maps.cursor, maps.found, maps.done) == (4, 20, False), "page five comes next, the counts carry on"
    assert hiring.done, "job posts were read today: not again"
    tomorrow = build([zone], book, now=DAY + 1)
    assert not tomorrow[1].done and tomorrow[1].cursor is None, "a day later the job posts open again from the top"
    assert tomorrow[0].cursor == 4


def test_a_failing_source_is_left_alone_and_the_others_go_on():
    zone = Zone("z", "x", (Plan("google", "a"), Plan("maps", "b")), places=(AUSTIN,), cities=(AUSTIN,))
    failed: dict[str, str] = {}

    def read(cell):
        if cell.plan.source == "google":
            raise SourceError("ScrapeCreators said: 402")
        return Page([_lead("ok.com")], None)

    got = [lead.site for _cell, lead in walk(build([zone], [], 0), read, lambda: 0, lambda: 1.0, failed)]
    assert got == ["ok.com"] and "google" in failed


def test_only_cities_chosen_keeps_what_says_it_is_there():
    zone = Zone("z", "x", (Plan("instagram", "photographer"), Plan("google", "photographer")), places=(AUSTIN,), cities=(AUSTIN,))
    ig, google = build([zone], [], 0)
    assert in_scope(ig, _lead("a.com", "Wedding photographer in Austin, TX"))
    assert not in_scope(ig, _lead("b.com", "Based in Miami")), "Marcus 2026-12-24: unknown or elsewhere is dropped"
    assert not in_scope(ig, _lead("c.com", None))
    assert in_scope(google, _lead("d.com", None)), "the city is in the Google query itself"
    wide = Zone("w", "x", (Plan("instagram", "p"),), places=(TEXAS,))
    assert in_scope(build([wide], [], 0)[0], _lead("e.com", None)), "a region or a country keeps the unknown"


def test_stop_is_asked_before_every_page_even_when_pages_are_empty():
    zone = Zone("z", "Venues", (Plan("maps", "venue"),), (), ())
    cells = build([zone], [], 0.0)
    reads = []

    def read(cell):
        reads.append(cell.key)
        return Page([], cursor=len(reads) + 1)  # never a lead, never done

    gen = walk(cells, read, lambda: len(reads), lambda: 0.0, {}, stop=lambda: len(reads) >= 3)
    assert list(gen) == []
    assert len(reads) == 3


def test_a_lead_read_later_is_paid_only_when_the_run_asks_for_it():
    zone = Zone("z", "Clinics", (Plan("meta_ads", "implants"),), (), ())
    cells = build([zone], [], 0.0)
    paid: list[str] = []

    def later(site):
        def make():
            paid.append(site)
            return None if site == "gone.com" else _lead(site)
        return make

    def read(cell):
        return Page([Lead(site="", name="", source_url=f"https://facebook.com/{s}", signal="", mode="business",
                          later=later(s)) for s in ("a.com", "gone.com", "b.com", "c.com")], cursor=None)

    gen = walk(cells, read, lambda: 5 * len(paid), lambda: 0.0, {}, stop=lambda: len(paid) >= 3)
    first = next(gen)
    assert first[1].site == "a.com" and paid == ["a.com"], "nothing else is read before it is wanted"
    assert [l.site for _, l in gen] == ["b.com"], "a page that gives nothing is skipped; the budget stops the rest"
    assert paid == ["a.com", "gone.com", "b.com"]
    assert cells[0].credits == 15, "what a lead read later costs is counted in its cell"


def test_a_lead_read_later_that_fails_stops_its_source():
    zone = Zone("z", "Clinics", (Plan("meta_ads", "implants"), Plan("maps", "clinic")), (), ())
    cells = build([zone], [], 0.0)

    def broken():
        raise SourceError("Lurk down")

    def read(cell):
        if cell.plan.source == "meta_ads":
            return Page([Lead(site="", name="", source_url=None, signal="", mode="business", later=broken)], cursor=None)
        return Page([_lead("clinic.com")], cursor=None)

    failed: dict[str, str] = {}
    assert [l.site for _, l in walk(cells, read, lambda: 0, lambda: 0.0, failed)] == ["clinic.com"]
    assert "meta_ads" in failed


def test_a_page_left_half_read_goes_on_where_it_stopped():
    zone = Zone("z", "Florists", (Plan("similar", "bloomandstem"),), (), ())
    asked: list[object] = []

    def read(cell):
        asked.append(cell.cursor)
        return Page([_lead(s) for s in ("a.com", "b.com", "c.com")], cursor=None)  # one page, nothing after it

    cells = build([zone], [], 0.0)
    gen = walk(cells, read, lambda: 0, lambda: 0.0, {})
    assert next(gen)[1].site == "a.com"  # the run has enough and stops here
    row = cells[0].row()
    assert not row["done"], "two people on the page were never handed out"
    again = build([zone], [row], 0.0)
    assert [l.site for _, l in walk(again, read, lambda: 0, lambda: 0.0, {})] == ["b.com", "c.com"]
    assert asked == [None, None], "the same page is read again from its own cursor"
    assert again[0].done and again[0].cursor is None, "handing out the last one finishes the page"
