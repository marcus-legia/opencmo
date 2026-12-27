"""Task `outreach_radar`: one founder's daily run (cold outreach specs 01, 02 and 08).

Each zone searches in several ways, over the places the founder chose. The coverage book (`walk.py`) picks the next
page to read: never-read cells first, then the ones that bring the most addresses per credit, weighted by what the
zone's people did (spec 07). Each lead's website
is read and its address checked on a small pool of threads; each person is saved the moment they are done, so a run
cut short starts again without reading or paying for anyone twice. The run stops at `need` people with an address,
at three websites per wanted person, or near the task's time limit, whichever comes first.
"""

from __future__ import annotations

import logging
import os
import re
import time
from collections.abc import Callable
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, as_completed, wait
from datetime import UTC, datetime
from typing import Any

import httpx

from opencmo.backends.retry import TransientError
from opencmo.backends.supabase.models import Task
from opencmo.outreach.clients import Lurk, ScrapeCreators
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
from opencmo.outreach.sources import PICKED, Area, Lead, Plan, Services, Zone, read_page
from opencmo.outreach.walk import Cell, build, in_scope, walk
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
#: Paid credits (Lurk + ScrapeCreators) one run may spend on pages: about 10 credits a person found (spec 08 §14) with
#: room for a bad day, so a run of empty or already-seen pages stops instead of reading the whole book.
CREDITS_PER_PERSON = 15
CREDITS_FLOOR = 40
THREADS = 6
#: Customers who replied used as seeds per zone (spec 08 §6), newest first; an Instagram name each.
MAX_SEEDS = 5
SEED_NAME = re.compile(r"[A-Za-z0-9._]{1,30}")
#: The recheck of people kept unchecked takes at most this long, so it never eats the day's search.
RECHECK_BUDGET = 5 * 60


def process(store: Any, task: Task) -> None:
    run_task(store, task, name="outreach-radar", failed=FAILED, body=_run)


#: An address the founder typed, in their words.
BY_FOUNDER = "you added it"
#: Where an address printed on a profile or a page came from, in the founder's words (never which service).
ON_PROFILE = "on their public profile"


def _place(raw: dict[str, Any]) -> Area:
    def num(key: str) -> float | None:
        value = raw.get(key)
        return float(value) if isinstance(value, (int, float)) else None

    return Area(key=str(raw.get("id") or raw.get("name") or ""), name=str(raw.get("name") or ""),
                 level=str(raw.get("level") or "text"), country=(str(raw["country"]) if raw.get("country") else None),
                 lat=num("lat"), lng=num("lng"))


def zones_from(context: dict[str, Any]) -> list[Zone]:
    """The founder's switched-on zones, each with its switched-on ways of searching and its places."""
    settings = context.get("settings") or {}
    zones = []
    for z in context.get("zones") or []:
        plans = tuple(Plan(str(p["source"]), str(p["query"])) for p in z.get("plans") or []
                      if isinstance(p, dict) and p.get("enabled", True) and p.get("source") in PICKED and p.get("query"))
        # Spec 08 §6: a customer who replied is a seed; the accounts next to theirs come first among the new ones.
        plans += tuple(Plan("similar", str(name)) for name in (z.get("seeds") or [])[:MAX_SEEDS]
                       if isinstance(name, str) and SEED_NAME.fullmatch(name))
        if not plans:
            continue
        places = tuple(_place(p) for p in z.get("places") or [] if isinstance(p, dict))
        if not places and (z.get("location") or settings.get("location")):
            text = str(z.get("location") or settings.get("location"))
            places = (Area(key=f"text:{text.lower()}", name=text, level="text"),)
        cities = tuple(_place(c) for c in z.get("cities") or [] if isinstance(c, dict))
        zones.append(Zone(id=str(z["id"]), who=str(z.get("who") or ""), plans=plans, places=places, cities=cities))
    return zones


def _person(zone_id: str, source: str, lead: Lead, choice: Choice, now: datetime) -> dict[str, Any]:
    return {
        "zone_id": zone_id, "source": source, "site": lead.site, "name": lead.name[:200],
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
    mode = (task.payload or {}).get("mode")
    if mode == "added":
        _run_added(ctx)
        return
    lurk_key = os.environ.get("LURK_API_KEY", "")
    if not lurk_key:
        raise TaskError(NOT_SET_UP)
    context = store.outreach_context(task.user_id)
    settings = context["settings"] or {}
    zones = zones_from(context)
    # A search the founder asked for runs even when the mornings are switched off.
    if need <= 0 or not (settings.get("enabled") or mode == "now") or not zones:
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

        def work(cell: Cell, lead: Lead) -> tuple[Cell, Lead, Choice | None]:
            emails = read_site(lead.site, fetch, mode=lead.mode)
            if not emails.reachable and not lead.emails:
                return cell, lead, None  # not proof of anything: a later run may read it again
            options = candidates(emails, lead.site, person_name=lead.person_name) if emails.reachable else []
            known = {o.email for o in options}
            options += [Candidate(e, ON_PROFILE) for e in lead.emails if e not in known]
            return cell, lead, check(options)

        rechecked = _recheck(ctx, reoon, need, check, deadline=started + RECHECK_BUDGET) if reoon.ready else 0

        services = Services(lurk, sc, api, first_run=first_run)
        cells = build(zones, context.get("book") or [], time.time())
        spent = (lambda: lurk.spend.lurk + (sc.spend.scrapecreators if sc else 0))
        ceiling = CREDITS_FLOOR + CREDITS_PER_PERSON * need

        def out_of_budget() -> bool:
            return ctx.lost() or time.monotonic() - started > TIME_BUDGET or spent() >= ceiling

        leads = walk(cells, lambda c: read_page(c.plan, c.place, c.cursor, services), spent, time.time, failed,
                     context.get("weights") or {}, stop=out_of_budget)
        pending: set[Future] = set()
        with ThreadPoolExecutor(max_workers=THREADS, thread_name_prefix="radar") as pool:
            exhausted = False
            while True:
                stop = (found >= need or read >= SITES_PER_PERSON * need or ctx.lost()
                        or time.monotonic() - started > TIME_BUDGET)
                while not stop and not exhausted and len(pending) < THREADS:
                    try:
                        cell, lead = next(leads)
                    except StopIteration:
                        exhausted = True
                        break
                    if lead.site in seen:
                        continue
                    seen.add(lead.site)
                    if not in_scope(cell, lead):
                        reasons["outside the places you chose"] = reasons.get("outside the places you chose", 0) + 1
                        continue
                    read += 1
                    pending.add(pool.submit(work, cell, lead))
                if not pending:
                    break
                done, pending = wait(pending, return_when=FIRST_COMPLETED)
                for future in done:
                    try:
                        cell, lead, choice = future.result()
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
                    store.outreach_person_save(task.id, _person(cell.zone.id, cell.plan.source, lead, choice,
                                                                datetime.now(UTC)))
                    if choice.email:
                        found += 1
                        cell.found += 1
                    elif choice.reason:
                        reasons[choice.reason] = reasons.get(choice.reason, 0) + 1

    if ctx.lost():
        return
    # The book is written even on a short run: tomorrow goes on where today stopped.
    store.outreach_coverage_save(task.id, [c.row() for c in cells if c.read_now])
    used = {c.plan.source for c in cells}
    if found == 0 and used and used <= set(failed):
        raise TaskError(NO_SOURCES)
    by_source: dict[str, int] = {}
    for c in cells:
        if c.read_now:
            by_source[c.plan.source] = by_source.get(c.plan.source, 0) + 1
    detail = {"read": read, "rechecked": rechecked, "zones": len(zones), "sources_failed": sorted(failed),
              "pages": by_source, "reoon_checks": reoon.calls, "lurk_credits": lurk.spend.lurk,
              "sc_credits": sc.spend.scrapecreators if sc else 0,
              # Spec 01 §12 #9: a short day with pages still unread is not a reason to add a zone.
              "more": any(not c.done for c in cells)}
    if reasons:
        detail["dropped"] = dict(sorted(reasons.items(), key=lambda kv: -kv[1])[:5])
    status = "enough" if found >= need else "short"
    ctx.complete(lambda: _finish(store, task, status, detail))


def _run_added(ctx: TaskContext) -> None:
    """Businesses the founder added themselves: nothing is searched. The address they typed is checked; with none, or when it
    does not work, their website is read for one. Someone the checker could not answer for stays as they are, and the next
    run takes them."""
    store, task = ctx.store, ctx.task
    reoon_key = os.environ.get("REOON_API_KEY", "")
    if not reoon_key:
        raise TaskError(NOT_SET_UP)
    blocks: set[str] = set(store.outreach_context(task.user_id).get("blocks") or ())
    started = time.monotonic()
    found = unanswered = 0
    rows = store.outreach_added(task.id)

    def blocked(email: str) -> bool:
        email = email.lower()
        return email in blocks or email.split("@")[-1] in blocks

    with httpx.Client(timeout=httpx.Timeout(60.0, connect=10.0)) as api, web_client() as web:
        reoon = Reoon(reoon_key, api)

        def check(options: list[Candidate]) -> Choice:
            return choose(options, reoon, has_mx=mx_lookup, invalid=store.email_is_invalid, blocked=blocked,
                          add_invalid=lambda e: store.email_invalid_add(e, "reoon_invalid"))

        def work(row: dict[str, Any]) -> Choice:
            typed = row.get("email")
            if typed:
                choice = check([Candidate(typed, BY_FOUNDER)])
                if choice.state != "dropped":
                    return choice
            emails = read_site(row["site"], lambda url: safe_get(url, web), mode="business")
            if not emails.reachable:
                return choice if typed else Choice(state="dropped", reason="site did not open")
            options = [c for c in candidates(emails, row["site"], person_name=row.get("person_name")) if c.email != typed]
            return check(options)

        with ThreadPoolExecutor(max_workers=THREADS, thread_name_prefix="added") as pool:
            pending = {pool.submit(work, row): row for row in rows}
            for future in as_completed(pending):
                row = pending[future]
                if ctx.lost() or time.monotonic() - started > TIME_BUDGET:
                    for other in pending:
                        other.cancel()
                    break
                try:
                    choice = future.result()
                except TransientError:
                    raise
                except Exception:  # one stranger's site never ends the founder's run
                    log.warning("Outreach radar: one added site could not be read", exc_info=True)
                    choice = Choice(state="dropped", reason="site did not open")
                if choice.state == "unchecked":
                    unanswered += 1
                    continue
                lead = Lead(site=row["site"], name=row.get("name") or "", source_url=None, signal=row.get("signal") or "",
                            mode="business", person_name=row.get("person_name"))
                store.outreach_person_save(task.id, _person("", "founder", lead, choice, datetime.now(UTC)))
                found += 1 if choice.email else 0

    if ctx.lost():
        return
    status = "enough" if found == len(rows) else "short"
    detail = {"added": len(rows), "with_address": found, "unanswered": unanswered, "reoon_checks": reoon.calls}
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
        store.outreach_person_save(task.id, _person(row.get("zone_id") or "", row["source"], lead, choice,
                                                    datetime.now(UTC)))
        checked += 1
    return checked


def _finish(store: Any, task: Task, status: str, detail: dict[str, Any]) -> bool:
    store.outreach_radar_finish(task.id, status, detail)
    return store.complete_task(task.id, task.attempt_id, {"status": status, **detail})
