"""The daily run: saves each person once, stops at enough, brakes, keeps people unchecked when Reoon is missing."""

from __future__ import annotations

import pytest

from opencmo.backends.supabase.models import Task
from opencmo.outreach.site_email import SiteEmails
from opencmo.outreach.sources import Lead, Page
from opencmo.worker import outreach_radar_task as radar


class FakeStore:
    def __init__(self, zones, sites=(), enabled=True, unchecked=(), blocks=()):
        self.zones, self.sites, self.enabled, self.unchecked = zones, set(sites), enabled, list(unchecked)
        self.blocks = set(blocks)
        self.saved, self.finished, self.completed, self.failed, self.invalid = [], [], [], [], []
        self.book, self.book_saved = [], []

    def outreach_context(self, user_id):
        return {"settings": {"enabled": self.enabled, "per_day": 30, "location": "Austin, Texas"},
                "zones": self.zones, "sites": set(self.sites), "blocks": set(self.blocks), "book": list(self.book)}

    def outreach_coverage_save(self, task_id, rows):
        self.book_saved.append(rows)

    def outreach_unchecked(self, user_id, limit):
        return self.unchecked[:limit]

    def outreach_person_save(self, task_id, person):
        self.saved.append(person)
        return "p"

    def outreach_radar_finish(self, task_id, status, detail):
        self.finished.append((status, detail))

    def email_is_invalid(self, email):
        return False

    def email_invalid_add(self, email, reason):
        self.invalid.append(email)

    def complete_task(self, task_id, attempt_id, output):
        self.completed.append(output)
        return True

    def fail_task(self, task_id, attempt_id, error):
        self.failed.append(error)

    def heartbeat_task(self, task_id, attempt_id):
        return True


ZONES = [{"id": "z1", "who": "Wedding venues", "plans": [{"source": "maps", "query": "wedding venue", "enabled": True}]},
         {"id": "z2", "who": "Photographers", "plans": [{"source": "maps", "query": "wedding photographer", "enabled": True}]}]


def _task(need):
    return Task(id="t1", user_id="u1", kind="outreach_radar", payload={"need": need, "held": 0}, status="running",
                attempt_id="a1")


@pytest.fixture
def world(monkeypatch):
    monkeypatch.setenv("LURK_API_KEY", "k")
    monkeypatch.delenv("REOON_API_KEY", raising=False)
    monkeypatch.delenv("SCRAPECREATORS_API_KEY", raising=False)
    monkeypatch.setattr(radar, "mx_lookup", lambda _d: True)
    leads = {"wedding venue": [f"venue{i}.com" for i in range(20)], "wedding photographer": [f"photo{i}.com" for i in range(20)]}
    pulled: list[str] = []

    def read_page(plan, place, cursor, svc):
        start = int(cursor or 0)
        sites = leads[plan.query][start:start + 2]
        pulled.extend(sites)
        nxt = start + 2 if start + 2 < len(leads[plan.query]) else None
        return Page([Lead(site=s, name=s, source_url=f"https://{s}", signal=plan.query, mode="business") for s in sites], nxt)

    def read_site(site, fetch, *, mode):
        if site.endswith("3.com"):
            return SiteEmails(reachable=False)
        if site.startswith("photo"):
            return SiteEmails(reachable=True)  # no address printed
        return SiteEmails(reachable=True, emails=[f"hello@{site}"])

    monkeypatch.setattr(radar, "read_page", read_page)
    monkeypatch.setattr(radar, "read_site", read_site)
    return pulled


def test_stops_at_need_and_keeps_people_unchecked_without_reoon(world):
    store = FakeStore(ZONES)
    radar.process(store, _task(need=4))
    with_email = [p for p in store.saved if p["email"]]
    assert len(with_email) >= 4
    assert all(p["state"] == "unchecked" and p["email_label"] == "unclear" and p["checked_at"] is None for p in with_email)
    assert {p["zone_id"] for p in store.saved} == {"z1", "z2"}, "zones take turns"
    assert store.finished[0][0] == "enough" and store.completed and not store.failed
    assert len(world) < 20, "stops pulling leads once it has enough"


def test_known_sites_are_not_read_again(world):
    store = FakeStore(ZONES, sites=[f"venue{i}.com" for i in range(20)])
    radar.process(store, _task(need=2))
    assert not any(p["site"].startswith("venue") for p in store.saved)


def test_the_founders_block_list_holds(world):
    store = FakeStore(ZONES, blocks=["venue0.com", "hello@venue1.com"])
    radar.process(store, _task(need=4))
    assert not any(p["site"] == "venue0.com" for p in store.saved), "a blocked domain is never brought back"
    venue1 = [p for p in store.saved if p["site"] == "venue1.com"]
    assert all(p["email"] != "hello@venue1.com" for p in venue1), "a blocked address is never chosen"
    assert any(p["email"] == "hello@venue2.com" for p in store.saved)


def test_brake_three_websites_per_wanted_person(world):
    store = FakeStore([ZONES[1]])  # photographers print no address
    radar.process(store, _task(need=2))
    assert len(store.saved) <= 6
    status, detail = store.finished[0]
    assert status == "short" and detail["read"] == 6
    assert all(p["state"] == "dropped" and p["drop_reason"] == "no address on the site" for p in store.saved)


def test_switched_off_between_queue_and_run(world):
    store = FakeStore(ZONES, enabled=False)
    radar.process(store, _task(need=5))
    assert store.saved == [] and store.finished == [("short", {"off": True})]


def test_every_source_down_fails_the_task(monkeypatch, world):
    from opencmo.outreach.clients import SourceError

    def broken(plan, place, cursor, svc):
        raise SourceError("Lurk said: upstream_error")

    monkeypatch.setattr(radar, "read_page", broken)
    store = FakeStore(ZONES)
    radar.process(store, _task(need=3))
    assert store.failed == [radar.NO_SOURCES] and store.finished == []


def test_no_lurk_key(monkeypatch, world):
    monkeypatch.delenv("LURK_API_KEY")
    store = FakeStore(ZONES)
    radar.process(store, _task(need=3))
    assert store.failed == [radar.NOT_SET_UP]


def test_people_left_unchecked_are_checked_first_once_reoon_is_back(monkeypatch, world):
    from opencmo.outreach.reoon import Reoon, ReoonUnavailable, Verdict

    monkeypatch.setenv("REOON_API_KEY", "k")
    answers = {"rosa@venue.com": Verdict("invalid", False, {"status": "invalid"}),
               "info@venue.com": Verdict("safe", True, {"status": "safe"})}
    asked = []

    def verify(self, email):
        asked.append(email)
        self.calls += 1
        if email not in answers:
            raise ReoonUnavailable("down")
        return answers[email]

    monkeypatch.setattr(Reoon, "verify", verify)
    row = {"zone_id": "z1", "source": "maps", "site": "venue.com", "name": "Venue", "source_url": None, "signal": "",
           "person_name": None, "email": "rosa@venue.com", "email_source": "on venue.com", "backups": ["info@venue.com"]}
    store = FakeStore([], unchecked=[row])  # no zones: only the recheck runs
    store.zones = ZONES[:1]
    monkeypatch.setattr(radar, "read_page", lambda plan, place, cursor, svc: Page([], None))
    radar.process(store, _task(need=3))
    saved = store.saved[0]
    assert (saved["site"], saved["email"], saved["email_label"], saved["state"]) == ("venue.com", "info@venue.com", "sure", "waiting")
    assert asked[:2] == ["rosa@venue.com", "info@venue.com"], "the addresses already found, no website read again"
    assert store.finished[0][1]["rechecked"] == 1


def test_the_book_is_written_and_tomorrow_goes_on_where_today_stopped(world):
    store = FakeStore(ZONES[:1])
    radar.process(store, _task(need=2))
    rows = store.book_saved[0]
    assert rows and rows[0]["zone_id"] == "z1" and rows[0]["plan_key"] == "maps:wedding venue" and not rows[0]["done"]
    first = rows[0]["cursor"]
    store2 = FakeStore(ZONES[:1])
    store2.book = rows
    radar.process(store2, _task(need=2))
    assert store2.book_saved[0][0]["cursor"] > first, "the next run reads the next page, not page one again"


def test_an_address_on_the_profile_is_kept_when_the_site_prints_none(monkeypatch, world):
    def read_page(plan, place, cursor, svc):
        return Page([Lead(site="annaphoto.com", name="Anna", source_url=None, signal="Photographer", mode="business",
                          emails=("annaphoto@gmail.com",))], None)

    monkeypatch.setattr(radar, "read_page", read_page)
    monkeypatch.setattr(radar, "read_site", lambda site, fetch, *, mode: SiteEmails(reachable=True))
    store = FakeStore([{"id": "z9", "who": "Photographers", "plans": [{"source": "instagram", "query": "photographer"}]}])
    radar.process(store, _task(need=1))
    saved = store.saved[0]
    assert (saved["email"], saved["email_source"], saved["source"]) == ("annaphoto@gmail.com", radar.ON_PROFILE, "instagram")


def test_a_zone_with_no_known_way_of_searching_is_skipped(world):
    store = FakeStore([{"id": "z9", "who": "x", "plans": [{"source": "carrier_pigeon", "query": "x"}]}])
    radar.process(store, _task(need=1))
    assert store.finished == [("short", {"off": True})]


def test_a_customer_who_replied_seeds_similar_accounts_and_the_model_cannot_pick_it():
    from opencmo.worker.outreach_radar_task import zones_from

    zones = zones_from({"zones": [{"id": "z", "who": "Florists", "plans": [
        {"source": "maps", "query": "florist"}, {"source": "similar", "query": "picked_by_hand"}],
        "seeds": ["bloomandstem", "bad name!", "petals.co"]}]})
    assert [(p.source, p.query) for p in zones[0].plans] == [
        ("maps", "florist"), ("similar", "bloomandstem"), ("similar", "petals.co")]


def _added(monkeypatch, rows, answers, blocks=()):
    """Run the check of `rows`; `answers` is what the mail server says of each address (missing: the checker is down)."""
    from opencmo.outreach.reoon import Reoon, ReoonUnavailable, Verdict

    monkeypatch.setenv("REOON_API_KEY", "k")
    monkeypatch.delenv("LURK_API_KEY", raising=False)  # nothing is searched, so the search key is not needed

    def verify(self, email):
        self.calls += 1
        if email not in answers:
            raise ReoonUnavailable("down")
        ok = answers[email]
        return Verdict("safe" if ok else "invalid", ok, {})

    monkeypatch.setattr(Reoon, "verify", verify)
    store = FakeStore([], enabled=False, blocks=blocks)
    store.outreach_added = lambda task_id: rows
    task = Task(id="t1", user_id="u1", kind="outreach_radar", payload={"mode": "added", "need": len(rows), "held": 0},
                status="running", attempt_id="a1")
    radar.process(store, task)
    return store, {p["site"]: p for p in store.saved}


def _row(site, email=None, person=None):
    return {"site": site, "name": "", "signal": "Met at the fair", "person_name": person, "email": email}


def test_added_people_are_checked_and_nothing_is_searched(monkeypatch, world):
    store, saved = _added(monkeypatch, [_row("venue1.com"), _row("acme.com", "ana@acme.com"), _row("venue3.com")],
                          {"hello@venue1.com": True, "ana@acme.com": True})
    assert world == [], "no source is read"
    assert (saved["venue1.com"]["email"], saved["venue1.com"]["state"]) == ("hello@venue1.com", "waiting")
    assert (saved["acme.com"]["email"], saved["acme.com"]["email_source"]) == ("ana@acme.com", radar.BY_FOUNDER)
    assert (saved["venue3.com"]["state"], saved["venue3.com"]["drop_reason"]) == ("dropped", "site did not open")
    assert all(p["source"] == "founder" and p["signal"] == "Met at the fair" for p in saved.values())
    assert store.finished[0][0] == "short" and store.completed


def test_an_added_address_that_does_not_work_falls_back_to_the_website(monkeypatch, world):
    store, saved = _added(monkeypatch, [_row("venue1.com", "old@venue1.com")], {"old@venue1.com": False, "hello@venue1.com": True})
    assert saved["venue1.com"]["email"] == "hello@venue1.com"
    assert store.finished[0][0] == "enough"


def test_added_people_wait_when_the_checker_is_down(monkeypatch, world):
    store, saved = _added(monkeypatch, [_row("venue1.com")], {})
    assert saved == {}, "kept as they are for the next run"
    assert store.finished[0][1]["unanswered"] == 1


def test_an_added_business_never_gets_a_blocked_address(monkeypatch, world):
    _, saved = _added(monkeypatch, [_row("venue1.com")], {"hello@venue1.com": True}, blocks=["hello@venue1.com"])
    assert saved["venue1.com"]["email"] is None


def test_a_search_asked_for_runs_with_the_mornings_off(world):
    store = FakeStore(ZONES, enabled=False)
    task = _task(need=2)
    task.payload["mode"] = "now"
    radar.process(store, task)
    assert len([p for p in store.saved if p["email"]]) >= 2
