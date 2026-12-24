"""Task `outreach_radar`: one founder's daily run (cold outreach specs 01 and 02).

The zones take turns, so a zone with many results does not crowd out the others: one to three leads a turn, more for a
zone whose people write back and fewer for one nobody answers or the founder keeps calling Not a fit (spec 07). Each lead's website
is read and its address checked on a small pool of threads; each person is saved the moment they are done, so a run
cut short starts again without reading or paying for anyone twice. The run stops at `need` people with an address,
at three websites per wanted person, or near the task's time limit, whichever comes first.
"""

from __future__ import annotations

import logging
import os
import time
from collections.abc import Callable, Iterator
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from datetime import UTC, datetime
from typing import Any

import httpx

from opencmo.backends.retry import TransientError
from opencmo.backends.supabase.models import Task
from opencmo.outreach.clients import Lurk, ScrapeCreators, SourceError
from opencmo.outreach.email_check import (
    MAX_CHECKS,
    Candidate,
    Choice,
    candidates,
    choose,
    mx_lookup,
)
from opencmo.outreach.reoon import Reoon
from opencmo.outreach.site_email import read_site
from opencmo.outreach.sources import Lead, Zone, find
from opencmo.outreach.web import safe_get, web_client
from opencmo.worker.task_run import TaskContext, TaskError, run_task

log = logging.getLogger(__name__)

FAILED = "The radar stopped before it finished. Nothing was charged; it tries again tomorrow."
NO_SOURCES = "The radar could not reach any of its sources today. Nothing was charged; it tries again tomorrow."
NOT_SET_UP = "The radar is not set up on this server yet."
#: Websites read per wanted person before the run gives up for the day (spec 01 §5).
SITES_PER_PERSON = 3
#: Stop taking new websites after this long: the Modal task's limit is 30 minutes, and a site already being read ends
#: within SITE_BUDGET plus one page's limit (about 90 seconds).
TIME_BUDGET = 25 * 60
THREADS = 6
#: The recheck of people kept unchecked takes at most this long, so it never eats the day's search.
RECHECK_BUDGET = 5 * 60


def process(store: Any, task: Task) -> None:
    run_task(store, task, name="outreach-radar", failed=FAILED, body=_run)


DEFAULT_WEIGHT = 2  # a zone's leads per turn until its numbers say otherwise (`outreach_zone_weights`)


def _round_robin(streams: list[tuple[Zone, Iterator[Lead]]], failed: dict[str, str],
                 weights: dict[str, int] | None = None) -> Iterator[tuple[Zone, Lead]]:
    live = list(streams)
    while live:
        for item in list(live):
            zone, stream = item
            # Never zero: a zone that has gone quiet still gets one lead a turn.
            for _ in range(max(1, min(3, (weights or {}).get(zone.id, DEFAULT_WEIGHT)))):
                try:
                    lead = next(stream)
                except StopIteration:
                    live.remove(item)
                    break
                except SourceError as error:
                    log.warning("Outreach zone %s stopped: %s", zone.id, error)
                    failed[zone.id] = str(error)[:200]
                    live.remove(item)
                    break
                yield zone, lead


def _person(zone: Zone, lead: Lead, choice: Choice, now: datetime) -> dict[str, Any]:
    return {
        "zone_id": zone.id, "source": zone.source, "site": lead.site, "name": lead.name[:200],
        "source_url": lead.source_url[:2048] if lead.source_url else None, "signal": lead.signal[:300],
        "person_name": (lead.person_name or None) and lead.person_name[:120],
        "email": choice.email, "email_label": choice.label, "email_source": choice.source[:300],
        "verify": choice.verify, "backups": choice.backups,
        "checked_at": now.isoformat() if choice.checked else None,
        "state": choice.state, "drop_reason": choice.reason,
    }


def _run(ctx: TaskContext) -> None:
    store, task = ctx.store, ctx.task
    need = int((task.payload or {}).get("need") or 0)
    lurk_key = os.environ.get("LURK_API_KEY", "")
    if not lurk_key:
        raise TaskError(NOT_SET_UP)
    context = store.outreach_context(task.user_id)
    settings = context["settings"] or {}
    zones = [Zone(id=str(z["id"]), who=str(z["who"]), source=str(z["source"]), query=str(z["query"]),
                  location=str(z.get("location") or settings.get("location") or "")) for z in context["zones"]]
    if need <= 0 or not settings.get("enabled") or not zones:
        ctx.complete(lambda: _finish(store, task, "short", {"off": True}))
        return

    seen: set[str] = set(context["sites"])
    # The founder's block list (spec 05): a blocked domain is never read, a blocked address never chosen.
    blocks: set[str] = set(context.get("blocks") or ())
    seen |= {b for b in blocks if "@" not in b}

    def blocked(email: str) -> bool:
        email = email.lower()
        return email in blocks or email.split("@")[-1] in blocks
    first_run = not seen
    started = time.monotonic()
    failed: dict[str, str] = {}
    found = read = 0
    reasons: dict[str, int] = {}

    with httpx.Client(timeout=httpx.Timeout(60.0, connect=10.0)) as api, web_client() as web:
        lurk = Lurk(lurk_key, api)
        sc_key = os.environ.get("SCRAPECREATORS_API_KEY", "")
        sc = ScrapeCreators(sc_key, api) if sc_key else None
        reoon = Reoon(os.environ.get("REOON_API_KEY", ""), api)

        def fetch(url: str):
            return safe_get(url, web)

        def check(options: list[Candidate]) -> Choice:
            return choose(options, reoon, has_mx=mx_lookup, invalid=store.email_is_invalid,
                          blocked=blocked,
                          add_invalid=lambda e: store.email_invalid_add(e, "reoon_invalid"))

        def work(zone: Zone, lead: Lead) -> tuple[Zone, Lead, Choice | None]:
            emails = read_site(lead.site, fetch, mode=lead.mode)
            if not emails.reachable:
                return zone, lead, None  # not proof of anything: a later run may read it again
            return zone, lead, check(candidates(emails, lead.site, person_name=lead.person_name))

        rechecked = _recheck(ctx, reoon, need, check, deadline=started + RECHECK_BUDGET) if reoon.ready else 0

        streams = [(z, find(z, lurk=lurk, sc=sc, http=api, first_run=first_run)) for z in zones]
        leads = _round_robin(streams, failed, context.get("weights") or {})
        pending: set[Future] = set()
        with ThreadPoolExecutor(max_workers=THREADS, thread_name_prefix="radar") as pool:
            exhausted = False
            while True:
                stop = (found >= need or read >= SITES_PER_PERSON * need or ctx.lost()
                        or time.monotonic() - started > TIME_BUDGET)
                while not stop and not exhausted and len(pending) < THREADS:
                    try:
                        zone, lead = next(leads)
                    except StopIteration:
                        exhausted = True
                        break
                    if lead.site in seen:
                        continue
                    seen.add(lead.site)
                    read += 1
                    pending.add(pool.submit(work, zone, lead))
                if not pending:
                    break
                done, pending = wait(pending, return_when=FIRST_COMPLETED)
                for future in done:
                    try:
                        zone, lead, choice = future.result()
                    except TransientError:
                        raise
                    except Exception:  # one stranger's site never ends the founder's run
                        log.warning("Outreach radar: one site could not be read", exc_info=True)
                        reasons["site could not be read"] = reasons.get("site could not be read", 0) + 1
                        continue
                    if choice is None:
                        reasons["site did not open"] = reasons.get("site did not open", 0) + 1
                        continue
                    if ctx.lost():
                        continue
                    store.outreach_person_save(task.id, _person(zone, lead, choice, datetime.now(UTC)))
                    if choice.email:
                        found += 1
                    elif choice.reason:
                        reasons[choice.reason] = reasons.get(choice.reason, 0) + 1

    if ctx.lost():
        return
    if found == 0 and len(failed) == len(zones):
        raise TaskError(NO_SOURCES)
    detail = {"read": read, "rechecked": rechecked, "zones": len(zones), "zones_failed": len(failed), "reoon_checks": reoon.calls,
              "lurk_credits": lurk.spend.lurk}
    if reasons:
        detail["dropped"] = dict(sorted(reasons.items(), key=lambda kv: -kv[1])[:5])
    status = "enough" if found >= need else "short"
    ctx.complete(lambda: _finish(store, task, status, detail))


def _recheck(ctx: TaskContext, reoon: Reoon, need: int, check: Callable[[list[Candidate]], Choice], *, deadline: float) -> int:
    """Spec 02 §8: people kept unchecked while Reoon was down are checked first, from the addresses already found
    (the chosen one, then its backups); no website is read again. Stops at the first sign Reoon is still down."""
    store, task = ctx.store, ctx.task
    checked = 0
    for row in store.outreach_unchecked(task.user_id, need):
        if ctx.lost() or time.monotonic() > deadline:
            break
        emails = [row["email"], *[e for e in (row.get("backups") or []) if isinstance(e, str)]]
        options = [Candidate(e, row.get("email_source") or "") for e in emails if e][:MAX_CHECKS]
        choice = check(options)
        if choice.state == "unchecked" or ctx.lost():
            break
        lead = Lead(site=row["site"], name=row.get("name") or "", source_url=row.get("source_url"),
                    signal=row.get("signal") or "", mode="business", person_name=row.get("person_name"))
        zone = Zone(id=row.get("zone_id") or "", who="", source=row["source"], query="", location="")
        store.outreach_person_save(task.id, _person(zone, lead, choice, datetime.now(UTC)))
        checked += 1
    return checked


def _finish(store: Any, task: Task, status: str, detail: dict[str, Any]) -> bool:
    store.outreach_radar_finish(task.id, status, detail)
    return store.complete_task(task.id, task.attempt_id, {"status": status, **detail})
