"""Choose one address to write to, check it, label it sure or unclear (cold outreach spec 02).

The one place the radar is strict: a letter to an address that does not exist bounces, and bounces hurt the founder's
own Gmail. So an address is dropped only on proof (the mail server says no, the domain takes no mail, a throwaway
domain, the shared invalid list, the founder's block list), and "unclear" is still sent.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Literal

from opencmo.outreach.reoon import Reoon, ReoonUnavailable, Verdict
from opencmo.outreach.site_email import GENERIC, SiteEmails

#: The order guesses are tried in (measured 2026-12-21: within these five, 23/26 people found).
PATTERNS = ("first", "first.last", "flast", "firstlast", "firstl")
#: Reoon calls per person at most: five guesses and one shared mailbox.
MAX_CHECKS = 6
#: An address checked longer ago than this is checked again right before it is sent (owner, 2026-12-22).
RECHECK_AFTER = timedelta(days=30)
SURE_STATUSES = frozenset({"safe", "valid"})
UNCLEAR_STATUSES = frozenset({"catch_all", "unknown"})
DROP_STATUSES = frozenset({"invalid", "disabled", "disposable", "spamtrap", "inbox_full"})
DISPOSABLE = frozenset({
    "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "temp-mail.org", "yopmail.com",
    "trashmail.com", "sharklasers.com", "getnada.com", "dispostable.com", "maildrop.cc", "throwawaymail.com",
})
_ADDRESS = re.compile(r"^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$")

Label = Literal["sure", "unclear"]
State = Literal["waiting", "unchecked", "dropped"]


@dataclass(frozen=True)
class Candidate:
    email: str
    source: str  # in the founder's words: "on venue.com", "guessed first.last"


@dataclass
class Choice:
    state: State
    email: str | None = None
    label: Label | None = None
    source: str = ""
    verify: dict | None = None
    backups: list[str] = field(default_factory=list)
    reason: str | None = None
    checked: bool = False


def _ascii(text: str) -> str:
    return re.sub(r"[^a-z]", "", unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower())


def guesses(person_name: str, domain: str) -> list[str]:
    words = [_ascii(w) for w in person_name.split()]
    words = [w for w in words if w]
    if len(words) < 2:
        return [f"{words[0]}@{domain}"] if words else []
    first, last = words[0], words[-1]
    made = {"first": first, "first.last": f"{first}.{last}", "flast": f"{first[0]}{last}",
            "firstlast": f"{first}{last}", "firstl": f"{first}{last[0]}"}
    return [f"{made[p]}@{domain}" for p in PATTERNS]


def candidates(found: SiteEmails, site: str, *, person_name: str | None = None) -> list[Candidate]:
    """Spec 02 §2: a person's address on the site, then a shared one, then guesses from a name."""
    personal = [e for e in found.emails if e.split("@")[0].split("+")[0] not in GENERIC]
    shared = [e for e in found.emails if e not in personal]
    out = [Candidate(e, f"on {site}") for e in personal] + [Candidate(e, f"on {site}") for e in shared]
    if person_name:
        domain = site.removeprefix("www.")
        for pattern, email in zip(PATTERNS, guesses(person_name, domain), strict=False):
            out.append(Candidate(email, f"guessed {pattern}"))
    seen: set[str] = set()
    return [c for c in out if not (c.email in seen or seen.add(c.email))]


def free_check(email: str, *, has_mx: Callable[[str], bool | None], invalid: Callable[[str], bool],
               blocked: Callable[[str], bool]) -> str | None:
    """Why the address is out before anyone is asked, or None."""
    if not _ADDRESS.match(email) or len(email) > 254:
        return "not an address"
    domain = email.split("@")[1]
    if domain in DISPOSABLE:
        return "throwaway domain"
    if invalid(email):
        return "known not to exist"
    if blocked(email):
        return "on your block list"
    if has_mx(domain) is False:  # None: DNS did not answer, so Reoon decides
        return "domain takes no mail"
    return None


def read_verdict(verdict: Verdict) -> Label | None:
    """Spec 02 §3: sure, unclear, or None (drop)."""
    if verdict.status in SURE_STATUSES:
        return "sure"
    if verdict.status == "role_account":
        # 2026-12-21: a shared mailbox the server accepts is sure, read from is_deliverable, not dropped.
        return "sure" if verdict.deliverable else ("unclear" if verdict.deliverable is None else None)
    if verdict.status in UNCLEAR_STATUSES:
        return "unclear"
    if verdict.status in DROP_STATUSES or verdict.deliverable is False:
        return None
    return "unclear"


def choose(
    options: list[Candidate],
    reoon: Reoon,
    *,
    has_mx: Callable[[str], bool | None],
    invalid: Callable[[str], bool],
    blocked: Callable[[str], bool],
    add_invalid: Callable[[str], None],
) -> Choice:
    """The first sure address; else the first unclear one; else nothing, with the reason."""
    unclear: tuple[Candidate, Verdict] | None = None
    catch_all: set[str] = set()
    passed: list[Candidate] = []
    reasons: list[str] = []
    checks = 0
    for option in options:
        reason = free_check(option.email, has_mx=has_mx, invalid=invalid, blocked=blocked)
        if reason:
            reasons.append(reason)
            continue
        passed.append(option)
        domain = option.email.split("@")[1]
        if domain in catch_all:
            continue  # the same answer again: one check per catch-all domain
        if checks >= MAX_CHECKS:
            break
        try:
            verdict = reoon.verify(option.email)
        except ReoonUnavailable:
            return _unchecked(options, passed, unclear, reasons)
        checks += 1
        label = read_verdict(verdict)
        if label == "sure":
            return Choice(state="waiting", email=option.email, label="sure", source=option.source, verify=verdict.raw,
                          backups=_rest(options, option), checked=True)
        if label is None:
            add_invalid(option.email)
            reasons.append(f"mail server said {verdict.status}")
            continue
        if verdict.status == "catch_all":
            catch_all.add(domain)
        if unclear is None:
            unclear = (option, verdict)
    if unclear is not None:
        option, verdict = unclear
        return Choice(state="waiting", email=option.email, label="unclear", source=option.source, verify=verdict.raw,
                      backups=_rest(options, option), checked=True)
    return Choice(state="dropped", reason=(reasons[-1] if reasons else "no address on the site")[:120])


def _rest(options: list[Candidate], chosen: Candidate) -> list[str]:
    return [o.email for o in options if o.email != chosen.email][:10]


def _unchecked(options: list[Candidate], passed: list[Candidate], unclear: tuple[Candidate, Verdict] | None,
               reasons: list[str]) -> Choice:
    """Reoon is down or out of credits: keep the best address unchecked; the next run checks it (spec 02 §8)."""
    best = unclear[0] if unclear else (passed[-1] if passed else None)
    if best is None:
        return Choice(state="dropped", reason=(reasons[-1] if reasons else "no address on the site")[:120])
    return Choice(state="unchecked", email=best.email, label="unclear", source=best.source,
                  backups=_rest(options, best))


def needs_recheck(checked_at: datetime | None, now: datetime) -> bool:
    return checked_at is None or now - checked_at > RECHECK_AFTER


def mx_lookup(domain: str) -> bool | None:
    """True when the domain has a mail server (MX, or an address record that takes mail by default); False only when DNS
    says it has none; None when DNS did not answer (a timeout, a broken name server), which proves nothing."""
    import dns.exception
    import dns.resolver

    resolver = dns.resolver.Resolver()
    resolver.lifetime = 5.0
    try:
        answer = resolver.resolve(domain, "MX")
        return any(str(r.exchange).strip(".") for r in answer)
    except dns.resolver.NXDOMAIN:
        return False
    except dns.resolver.NoAnswer:
        try:
            resolver.resolve(domain, "A")
            return True
        except (dns.resolver.NXDOMAIN, dns.resolver.NoAnswer):
            return False
        except dns.exception.DNSException:
            return None
    except dns.exception.DNSException:
        return None
