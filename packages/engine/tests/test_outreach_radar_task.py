"""The daily run: saves each person once, stops at enough, brakes, keeps people unchecked when Reoon is missing."""

from __future__ import annotations

import pytest

from opencmo.backends.supabase.models import Task
from opencmo.outreach.site_email import SiteEmails
from opencmo.outreach.sources import Lead
from opencmo.worker import outreach_radar_task as radar


class FakeStore:
    def __init__(self, zones, sites=(), enabled=True, unchecked=(), blocks=()):
        self.zones, self.sites, self.enabled, self.unchecked = zones, set(sites), enabled, list(unchecked)
        self.blocks = set(blocks)
        self.saved, self.finished, self.completed, self.failed, self.invalid = [], [], [], [], []

    def outreach_context(self, user_id):
        return {"settings": {"enabled": self.enabled, "per_day": 30, "location": "Austin, Texas"},
                "zones": self.zones, "sites": set(self.sites), "blocks": set(self.blocks)}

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


ZONES = [{"id": "z1", "who": "Wedding venues", "source": "maps", "query": "wedding venue", "location": None},
         {"id": "z2", "who": "Photographers", "source": "maps", "query": "wedding photographer", "location": None}]


def _task(need):
    return Task(id="t1", user_id="u1", kind="outreach_radar", payload={"need": need, "held": 0}, status="running",
                attempt_id="a1")


@pytest.fixture
def world(monkeypatch):
    monkeypatch.setenv("LURK_API_KEY", "k")
    monkeypatch.delenv("REOON_API_KEY", raising=False)
    monkeypatch.delenv("SCRAPECREATORS_API_KEY", raising=False)
    monkeypatch.setattr(radar, "mx_lookup", lambda _d: True)
    leads = {"z1": [f"venue{i}.com" for i in range(20)], "z2": [f"photo{i}.com" for i in range(20)]}
    pulled: list[str] = []

    def find(zone, **_kw):
        for site in leads[zone.id]:
            pulled.append(site)
            yield Lead(site=site, name=site, source_url=f"https://{site}", signal=zone.who, mode="business")

    def read_site(site, fetch, *, mode):
        if site.endswith("3.com"):
            return SiteEmails(reachable=False)
        if site.startswith("photo"):
            return SiteEmails(reachable=True)  # no address printed
        return SiteEmails(reachable=True, emails=[f"hello@{site}"])

    monkeypatch.setattr(radar, "find", find)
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

    def broken(zone, **_kw):
        raise SourceError("Lurk said: upstream_error")
        yield  # pragma: no cover

    monkeypatch.setattr(radar, "find", broken)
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
    monkeypatch.setattr(radar, "find", lambda zone, **_kw: iter(()))
    radar.process(store, _task(need=3))
    saved = store.saved[0]
    assert (saved["site"], saved["email"], saved["email_label"], saved["state"]) == ("venue.com", "info@venue.com", "sure", "waiting")
    assert asked[:2] == ["rosa@venue.com", "info@venue.com"], "the addresses already found, no website read again"
    assert store.finished[0][1]["rechecked"] == 1


def test_zones_take_turns_by_their_weight():
    """Spec 07: a zone whose people write back gets three leads a turn, a quiet one gets one, never none."""
    zones = [radar.Zone(id=z, who=z, source="maps", query=z, location="") for z in ("good", "quiet", "new")]

    def stream(zone_id):
        return iter([Lead(site=f"{zone_id}{i}.com", name="x", source_url=None, signal="", mode="business")
                     for i in range(10)])

    order = radar._round_robin([(z, stream(z.id)) for z in zones], {}, {"good": 3, "quiet": 1, "new": 0})
    first_turn = [zone.id for zone, _ in (next(order) for _ in range(5))]
    assert first_turn == ["good", "good", "good", "quiet", "new"]
    unknown = radar._round_robin([(zones[0], stream("good"))], {}, {})
    assert [next(unknown)[0].id for _ in range(2)] == ["good", "good"], "no numbers yet: the default"
