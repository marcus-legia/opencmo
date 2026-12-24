"""The outreach radar's reads and writes (migration 20270222015000_outreach_radar)."""

from __future__ import annotations

from typing import Any

from opencmo.backends.supabase.http import _Http


class OutreachMixin(_Http):
    def outreach_context(self, user_id: str) -> dict[str, Any]:
        """The founder's settings, their switched-on zones in order, every site already in their list, their block list,
        and how many turns each zone gets."""
        settings = self._send("GET", "/rest/v1/outreach_settings", idempotent=True,
                              params={"user_id": f"eq.{user_id}", "select": "enabled,per_day,location"}).json()
        zones = self._send("GET", "/rest/v1/outreach_zones", idempotent=True,
                           params={"user_id": f"eq.{user_id}", "enabled": "is.true",
                                   "select": "id,who,source,query,location", "order": "position.asc"}).json()
        sites: set[str] = set()
        offset = 0
        while True:
            rows = self._send("GET", "/rest/v1/outreach_people", idempotent=True,
                              params={"user_id": f"eq.{user_id}", "select": "site", "order": "site.asc",
                                      "limit": "1000", "offset": str(offset)}).json()
            sites.update(str(r["site"]) for r in rows)
            if len(rows) < 1000:
                break
            offset += 1000
        # The founder's own block list (spec 05): addresses and whole domains the radar never brings back.
        blocks = self._send("GET", "/rest/v1/outreach_blocks", idempotent=True,
                            params={"user_id": f"eq.{user_id}", "select": "value", "limit": "5000"}).json()
        # Spec 07: each zone's turns per round, learned from its replies and Not a fit picks (1–3, default 2).
        weights = self._rpc("outreach_zone_weights", {"p_user": user_id}, idempotent=True).json() or []
        return {"settings": settings[0] if settings else None, "zones": zones, "sites": sites,
                "blocks": {str(b["value"]).lower() for b in blocks},
                "weights": {str(w["zone_id"]): int(w["weight"]) for w in weights}}

    def outreach_unchecked(self, user_id: str, limit: int) -> list[dict[str, Any]]:
        """People whose address waits for the mail-server check (Reoon was down or out of credits), oldest first."""
        return self._send("GET", "/rest/v1/outreach_people", idempotent=True, params={
            "user_id": f"eq.{user_id}", "state": "eq.unchecked", "order": "created_at.asc", "limit": str(limit),
            "select": "zone_id,source,site,name,source_url,signal,person_name,email,email_source,backups",
        }).json()

    def outreach_radar_enqueue_due(self, limit: int = 200) -> int:
        """Queue today's run for every founder whose morning has come (the hourly clock)."""
        return int(self._rpc("outreach_radar_enqueue_due", {"p_limit": limit}, idempotent=False).json() or 0)

    def outreach_person_save(self, task_id: str, person: dict[str, Any]) -> str:
        return self._rpc("outreach_person_save", {"p_task": task_id, "p_person": person}, idempotent=True).json()

    def outreach_radar_finish(self, task_id: str, status: str, detail: dict[str, Any]) -> None:
        self._rpc("outreach_radar_finish", {"p_task": task_id, "p_status": status, "p_detail": detail}, idempotent=True)

    def email_is_invalid(self, email: str) -> bool:
        rows = self._send("GET", "/rest/v1/email_invalid_addresses", idempotent=True,
                          params={"email": f"eq.{email.lower()}", "select": "email"}).json()
        return bool(rows)

    def email_invalid_add(self, email: str, reason: str) -> None:
        self._rpc("email_invalid_add", {"p_email": email, "p_reason": reason}, idempotent=True)
