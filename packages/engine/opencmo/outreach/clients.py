"""The outside services the radar reads: Lurk (Google Maps, Reddit, LinkedIn, YouTube, Facebook pages, the Meta ad
library), ScrapeCreators (Google, Instagram, Facebook events) and Hacker News (Algolia, no key).

A failed call is a `SourceError`, never an empty list: on 2026-12-21 the research script read an X search that had
failed as "nobody posted", and drew a wrong conclusion from it.
"""

from __future__ import annotations

import html
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import httpx

LURK_URL = "https://api.lurkapi.com"
SC_URL = "https://api.scrapecreators.com"
HN_URL = "https://hn.algolia.com/api/v1/search_by_date"
USER_AGENT = "ferreto-radar/1.0"
_TIMEOUT = httpx.Timeout(70.0, connect=10.0)
#: Waits between tries of a busy service.
BACKOFF = (3.0, 7.0, 15.0)
_RETRY_CODES = {"429", "500", "502", "503", "504", "rate_limited"}
_sleep: Callable[[float], None] = time.sleep


class SourceError(Exception):
    """A source could not be read. `retryable`: a later run may get through."""

    def __init__(self, message: str, *, retryable: bool = True) -> None:
        super().__init__(message)
        self.retryable = retryable


@dataclass(frozen=True)
class Place:
    name: str
    website: str | None
    category: str
    closed: bool


@dataclass(frozen=True)
class Post:
    title: str
    text: str
    author: str
    url: str
    links: tuple[str, ...]
    created_at: float


@dataclass(frozen=True)
class Job:
    title: str
    url: str
    company: str
    company_url: str


@dataclass(frozen=True)
class SearchResult:
    title: str
    url: str
    description: str


@dataclass
class Spend:
    """Credits the services reported charging in this run."""

    lurk: int = 0
    scrapecreators: int = 0
    calls: dict[str, int] = field(default_factory=dict)


_URL = re.compile(r"https?://[^\s)\]>\"'|*]+")


def _get(http: httpx.Client, url: str, params: dict[str, Any], headers: dict[str, str], what: str) -> dict[str, Any]:
    last = "no answer"
    for attempt in range(len(BACKOFF) + 1):
        try:
            resp = http.get(url, params=params, headers={"User-Agent": USER_AGENT, **headers}, timeout=_TIMEOUT)
        except httpx.HTTPError as error:
            last = type(error).__name__
        else:
            try:
                data = resp.json()
            except ValueError:
                data = None
            if not isinstance(data, dict):
                last = f"HTTP {resp.status_code}"
                if resp.status_code < 500 and resp.status_code != 429:
                    raise SourceError(f"{what}: {last}", retryable=False)
            elif resp.status_code == 200 and data.get("success", True) is not False:
                return data
            else:
                code = str(data.get("code") or resp.status_code)
                last = f"{code} {str(data.get('error') or data.get('message') or '')[:80]}".strip()
                if code not in _RETRY_CODES and resp.status_code < 500:
                    raise SourceError(f"{what}: {last}", retryable=False)
        if attempt < len(BACKOFF):
            _sleep(BACKOFF[attempt])
    raise SourceError(f"{what}: {last}")


class Lurk:
    def __init__(self, key: str, http: httpx.Client, spend: Spend | None = None) -> None:
        if not key:
            raise SourceError("Lurk is not set up on this server.", retryable=False)
        self._key, self._http, self.spend = key, http, spend or Spend()

    def _call(self, path: str, **params: Any) -> dict[str, Any]:
        data = _get(self._http, f"{LURK_URL}{path}", params, {"x-api-key": self._key}, f"Lurk {path}")
        self.spend.lurk += int(data.get("credits_charged") or 0)
        self.spend.calls[path] = self.spend.calls.get(path, 0) + 1
        return data

    def maps(self, query: str, location: str | None, page: int = 1, *, lat: float | None = None, lng: float | None = None,
             zoom: int | None = None) -> list[Place]:
        """One page of 20 places. A point (`lat`, `lng`, `zoom`) searches around it; else `location` is free text."""
        params: dict[str, Any] = {"query": query, "page": page}
        if lat is not None and lng is not None:
            params.update(lat=lat, lng=lng, zoom=zoom or 12)
        elif location:
            params["location"] = location
        data = self._call("/v1/google/maps/search", **params)
        out = []
        for raw in data.get("places") or []:
            if not isinstance(raw, dict):
                continue
            cats = raw.get("categories") or []
            status = str(raw.get("businessStatus") or "")
            out.append(Place(
                name=str(raw.get("name") or "")[:200],
                website=str(raw["website"]) if raw.get("website") else None,
                category=str(cats[0] if isinstance(cats, list) and cats else raw.get("category") or "")[:120],
                closed=bool(raw.get("permanentlyClosed")) or "CLOSED" in status.upper(),
            ))
        return out

    def subreddit(self, name: str, *, after: str | None = None) -> tuple[list[Post], str | None]:
        params: dict[str, Any] = {"subreddit": name, "sort": "new"}
        if after:
            params["after"] = after
        data = self._call("/v1/reddit/subreddit", **params)
        posts = []
        for raw in data.get("posts") or []:
            if not isinstance(raw, dict):
                continue
            text = str(raw.get("selftext") or "")[:3000]
            link = str(raw.get("url") or "")
            permalink = str(raw.get("permalink") or "")
            posts.append(Post(
                title=str(raw.get("title") or "")[:300],
                text=text,
                author=str(raw.get("author") or ""),
                url=f"https://www.reddit.com{permalink}" if permalink.startswith("/") else permalink or link,
                links=tuple(([link] if link.startswith("http") else []) + _URL.findall(text)),
                created_at=float(raw.get("created_utc") or 0),
            ))
        return posts, (str(data["after"]) if data.get("after") else None)

    def jobs(self, query: str, location: str, date: str, *, cursor: str | None = None) -> tuple[list[Job], str | None]:
        params: dict[str, Any] = {"query": query, "location": location, "datePosted": date}
        if cursor:
            params["cursor"] = cursor
        data = self._call("/v1/linkedin/jobs/search", **params)
        jobs = []
        for raw in data.get("jobs") or []:
            company = raw.get("company") if isinstance(raw, dict) else None
            if not isinstance(company, dict) or not company.get("url"):
                continue
            jobs.append(Job(
                title=str(raw.get("title") or "")[:200],
                url=str(raw.get("url") or ""),
                company=str(company.get("name") or "")[:200],
                company_url=str(company["url"]).split("?")[0],
            ))
        return jobs, (str(data["cursor"]) if data.get("cursor") else None)

    def company(self, url: str) -> dict[str, Any]:
        return self._call("/v1/linkedin/company", url=url)

    def profile(self, url: str) -> dict[str, Any]:
        return self._call("/v1/linkedin/profile", url=url)

    def facebook_page(self, url: str) -> dict[str, Any]:
        """A public Facebook page: name, address, `email`, `websites` (spec 08 §4f)."""
        return self._call("/v1/facebook/profile", url=url)

    def meta_ads(self, query: str, country: str, *, cursor: str | None = None) -> tuple[list[dict[str, Any]], str | None]:
        """Ads running now in one country, by keyword (spec 08 §4e)."""
        params: dict[str, Any] = {"query": query, "country": country, "status": "active"}
        if cursor:
            params["cursor"] = cursor
        data = self._call("/v1/facebook/adLibrary/search/ads", **params)
        rows = [r for r in data.get("searchResults") or [] if isinstance(r, dict)]
        return rows, (str(data["cursor"]) if data.get("cursor") else None)

    def youtube_channels(self, query: str, region: str, *, token: str | None = None) -> tuple[list[dict[str, Any]], str | None]:
        params: dict[str, Any] = {"query": query, "type": "channels", "region": region}
        if token:
            params["continuationToken"] = token
        data = self._call("/v1/youtube/search", **params)
        rows = [r for r in data.get("channels") or [] if isinstance(r, dict) and r.get("url")]
        return rows, (str(data["continuationToken"]) if data.get("continuationToken") else None)

    def youtube_channel(self, url: str) -> dict[str, Any]:
        return self._call("/v1/youtube/channel", url=url)


class ScrapeCreators:
    def __init__(self, key: str, http: httpx.Client, spend: Spend | None = None) -> None:
        if not key:
            raise SourceError("Google search is not set up on this server.", retryable=False)
        self._key, self._http, self.spend = key, http, spend or Spend()

    def _call(self, path: str, what: str, **params: Any) -> dict[str, Any]:
        data = _get(self._http, f"{SC_URL}{path}", {k: v for k, v in params.items() if v is not None},
                    {"x-api-key": self._key}, what)
        self.spend.scrapecreators += int(data.get("credits_charged") or 0)
        self.spend.calls[path] = self.spend.calls.get(path, 0) + 1
        return data

    def google(self, query: str, *, region: str | None = None, page: int | None = None) -> list[SearchResult]:
        """One page of Google results; `region` is a two-letter country (ScrapeCreators writes the UK as UK)."""
        data = self._call("/v1/google/search", "Google search", query=query, region=region, page=page)
        return [
            SearchResult(str(r.get("title") or ""), str(r.get("url") or ""), str(r.get("description") or ""))
            for r in data.get("results") or []
            if isinstance(r, dict) and r.get("url")
        ]

    def instagram_profiles(self, query: str) -> list[dict[str, Any]]:
        """Profiles whose name or bio matches (no place filter, no pages)."""
        data = self._call("/v1/instagram/search/profiles", "Instagram search", query=query)
        return [p for p in data.get("profiles") or [] if isinstance(p, dict)]

    def facebook_events(self, query: str, *, cursor: str | None = None) -> tuple[list[dict[str, Any]], str | None]:
        data = self._call("/v1/facebook/events/search", "Facebook events", query=query, cursor=cursor)
        rows = [e for e in data.get("events") or [] if isinstance(e, dict) and e.get("url")]
        return rows, (str(data["cursor"]) if data.get("cursor") else None)

    def facebook_event(self, url: str) -> dict[str, Any]:
        """One event: its hosts (the organisers' pages), city and description."""
        return self._call("/v1/facebook/event/details", "Facebook event", url=url)


def hn_show(http: httpx.Client, *, since: float) -> list[Post]:
    """Show HN posts since a unix time (the Algolia index, free)."""
    data = _get(http, HN_URL, {"tags": "show_hn", "hitsPerPage": 1000, "numericFilters": f"created_at_i>{int(since)}"},
                {}, "Hacker News")
    posts = []
    for raw in data.get("hits") or []:
        if not isinstance(raw, dict):
            continue
        text = html.unescape(re.sub(r"<[^>]+>", " ", str(raw.get("story_text") or "")))[:3000]
        link = str(raw.get("url") or "")
        posts.append(Post(
            title=str(raw.get("title") or "")[:300],
            text=text,
            author=str(raw.get("author") or ""),
            url=f"https://news.ycombinator.com/item?id={raw.get('objectID')}",
            links=tuple([link] if link.startswith("http") else _URL.findall(text)),
            created_at=float(raw.get("created_at_i") or 0),
        ))
    return posts
