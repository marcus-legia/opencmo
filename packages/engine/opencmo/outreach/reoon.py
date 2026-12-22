"""Reoon, the mail-server check (chosen 2026-12-21: it rejected 8/8 made-up addresses on domains that answer).

The fields are the ones Reoon's results carry (status, is_deliverable, is_role_account, is_catch_all, is_disabled,
is_spamtrap, has_inbox_full). A failed call, an empty balance or an answer we cannot read is `ReoonUnavailable`:
the person then waits unchecked and is never sent to (spec 02 §8).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import httpx

URL = "https://emailverifier.reoon.com/api/v1/verify"
TIMEOUT = httpx.Timeout(60.0, connect=10.0)
#: Fields kept in `outreach_people.verify`: enough to show the founder why, nothing else.
KEPT = ("status", "is_deliverable", "is_role_account", "is_catch_all", "is_disabled", "is_spamtrap", "has_inbox_full",
        "is_disposable", "mx_accepts_mail", "overall_score")


class ReoonUnavailable(Exception):
    pass


@dataclass(frozen=True)
class Verdict:
    status: str
    deliverable: bool | None
    raw: dict[str, Any]


def _bool(value: Any) -> bool | None:
    if isinstance(value, bool):
        return value
    if isinstance(value, str) and value.lower() in ("true", "false"):
        return value.lower() == "true"
    return None


class Reoon:
    def __init__(self, key: str, http: httpx.Client) -> None:
        self._key, self._http = key, http
        self.calls = 0

    @property
    def ready(self) -> bool:
        return bool(self._key)

    def verify(self, email: str) -> Verdict:
        # Reoon takes its key only in the query string: httpx must not log URLs at INFO (modal_app.py quiets it),
        # and an error below never carries the URL.
        if not self._key:
            raise ReoonUnavailable("Reoon is not set up on this server.")
        self.calls += 1
        try:
            resp = self._http.get(URL, params={"email": email, "key": self._key, "mode": "power"}, timeout=TIMEOUT)
            data = resp.json()
        except (httpx.HTTPError, ValueError) as error:
            raise ReoonUnavailable(type(error).__name__) from None
        if resp.status_code != 200 or not isinstance(data, dict) or not isinstance(data.get("status"), str):
            reason = data.get("reason") if isinstance(data, dict) else None
            raise ReoonUnavailable(f"HTTP {resp.status_code} {str(reason or '')[:80]}".strip())
        status = data["status"].lower()
        if status == "error":
            raise ReoonUnavailable(str(data.get("reason") or "error")[:80])
        raw = {k: data[k] for k in KEPT if k in data}
        return Verdict(status=status, deliverable=_bool(data.get("is_deliverable")), raw=raw)
