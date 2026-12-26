"""Spec 02 "done when": one address with a label or a reason; invalid never chosen; role accounts; catch-all asked
once; Reoon down means unchecked; the shared and personal block lists; 30 days."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import dns.resolver
import httpx
import pytest

from opencmo.outreach.email_check import (
    Candidate,
    candidates,
    choose,
    guesses,
    mx_lookup,
    needs_recheck,
    read_verdict,
)
from opencmo.outreach.reoon import Reoon, ReoonUnavailable, Verdict
from opencmo.outreach.site_email import SiteEmails


class FakeReoon:
    def __init__(self, answers: dict[str, Verdict | Exception]):
        self.answers, self.asked = answers, []

    def verify(self, email: str) -> Verdict:
        self.asked.append(email)
        answer = self.answers.get(email, Verdict("invalid", False, {"status": "invalid"}))
        if isinstance(answer, Exception):
            raise answer
        return answer


SAFE = Verdict("safe", True, {"status": "safe"})
CATCH_ALL = Verdict("catch_all", None, {"status": "catch_all"})


def _choose(options, reoon, *, invalid=(), blocked=(), mx=True):
    added = []
    choice = choose(options, reoon, has_mx=lambda _d: mx, invalid=lambda e: e in invalid,
                    blocked=lambda e: e in blocked, add_invalid=added.append)
    return choice, added


def test_candidates_order_and_guesses():
    found = SiteEmails(reachable=True, emails=["rosa@venue.com", "info@venue.com"])
    got = [c.email for c in candidates(found, "venue.com", person_name="Rosa Núñez")]
    assert got[:2] == ["rosa@venue.com", "info@venue.com"]
    assert got[2:] == ["rosa.nunez@venue.com", "rnunez@venue.com", "rosanunez@venue.com", "rosan@venue.com"], \
        "first@ was already on the site; accents are dropped"
    assert guesses("Cher", "x.com") == ["cher@x.com"]


def test_first_sure_address_wins_and_invalid_is_shared():
    reoon = FakeReoon({"jane.doe@acme.com": SAFE})
    options = [Candidate(e, "guessed") for e in ("jane@acme.com", "jane.doe@acme.com", "jdoe@acme.com")]
    choice, added = _choose(options, reoon)
    assert (choice.state, choice.email, choice.label) == ("waiting", "jane.doe@acme.com", "sure")
    assert added == ["jane@acme.com"], "an address the server refused joins the shared list"
    assert reoon.asked == ["jane@acme.com", "jane.doe@acme.com"]


def test_invalid_is_never_chosen():
    choice, _ = _choose([Candidate("a@x.com", "on x.com")], FakeReoon({}))
    assert choice.state == "dropped" and choice.email is None and "invalid" in choice.reason


def test_role_account_that_takes_mail_is_sure():
    role = Verdict("role_account", True, {"status": "role_account", "is_deliverable": True})
    assert read_verdict(role) == "sure"
    assert read_verdict(Verdict("role_account", False, {})) is None
    choice, _ = _choose([Candidate("info@venue.com", "on venue.com")], FakeReoon({"info@venue.com": role}))
    assert choice.label == "sure"


def test_catch_all_domain_is_asked_once():
    reoon = FakeReoon({"jane@big.com": CATCH_ALL, "jane.doe@big.com": CATCH_ALL})
    options = [Candidate(e, "guessed") for e in ("jane@big.com", "jane.doe@big.com", "jdoe@big.com")]
    choice, _ = _choose(options, reoon)
    assert reoon.asked == ["jane@big.com"]
    assert (choice.email, choice.label) == ("jane@big.com", "unclear")


def test_at_most_six_checks():
    reoon = FakeReoon({})
    options = [Candidate(f"p{i}@x.com", "guessed") for i in range(9)]
    _choose(options, reoon)
    assert len(reoon.asked) == 6


def test_reoon_down_keeps_the_person_unchecked():
    choice, added = _choose([Candidate("rosa@venue.com", "on venue.com")],
                            FakeReoon({"rosa@venue.com": ReoonUnavailable("out of credits")}))
    assert (choice.state, choice.email, choice.label, choice.checked) == ("unchecked", "rosa@venue.com", "unclear", False)
    assert added == []


def test_shared_list_block_list_and_mx_cost_nothing():
    reoon = FakeReoon({})
    choice, _ = _choose([Candidate("gone@x.com", "on x.com"), Candidate("blocked@x.com", "on x.com")], reoon,
                        invalid={"gone@x.com"}, blocked={"blocked@x.com"})
    assert choice.state == "dropped" and reoon.asked == []
    choice, _ = _choose([Candidate("a@nomail.com", "on nomail.com")], reoon, mx=False)
    assert choice.reason == "domain takes no mail" and reoon.asked == []


@pytest.mark.parametrize(("mx", "a", "expect"), [
    (dns.resolver.NXDOMAIN(), None, False),
    (dns.resolver.NoAnswer, dns.resolver.NoAnswer, False),
    (dns.resolver.NoAnswer, dns.resolver.LifetimeTimeout, None),
    (dns.resolver.NoAnswer, [], True),
    (dns.resolver.LifetimeTimeout, None, None),
    (dns.resolver.NoNameservers, None, None),
])
def test_mx_lookup_says_no_only_when_dns_does(monkeypatch, mx, a, expect):
    def resolve(_self, _domain, kind):
        answer = mx if kind == "MX" else a
        if isinstance(answer, list):
            return answer
        raise answer if isinstance(answer, Exception) else answer()

    monkeypatch.setattr(dns.resolver.Resolver, "resolve", resolve)
    assert mx_lookup("venue.com") is expect


def test_dns_that_does_not_answer_never_drops_anyone():
    option = [Candidate("rosa@venue.com", "on venue.com")]
    choice, _ = _choose(option, FakeReoon({"rosa@venue.com": SAFE}), mx=None)
    assert (choice.state, choice.label) == ("waiting", "sure"), "Reoon decides"
    choice, _ = _choose(option, FakeReoon({"rosa@venue.com": ReoonUnavailable("down")}), mx=None)
    assert choice.state == "unchecked", "neither answered: the next run checks again"


def test_recheck_after_30_days():
    now = datetime(2027, 1, 31, tzinfo=UTC)
    assert not needs_recheck(now - timedelta(days=30), now)
    assert needs_recheck(now - timedelta(days=31), now)
    assert needs_recheck(None, now)


@pytest.mark.parametrize(("status", "body", "expect"), [
    (200, {"status": "safe", "is_deliverable": "true", "overall_score": 98}, "safe"),
    (200, {"status": "error", "reason": "Not enough credits"}, ReoonUnavailable),
    (402, {"reason": "no credits"}, ReoonUnavailable),
])
def test_reoon_client(status, body, expect):
    http = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(status, json=body)))
    if expect is ReoonUnavailable:
        with pytest.raises(ReoonUnavailable):
            Reoon("k", http).verify("a@x.com")
    else:
        verdict = Reoon("k", http).verify("a@x.com")
        assert verdict.status == expect and verdict.deliverable is True and verdict.raw["overall_score"] == 98
    with pytest.raises(ReoonUnavailable):
        Reoon("", http).verify("a@x.com")
