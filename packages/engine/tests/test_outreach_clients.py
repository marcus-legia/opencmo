"""The radar's outside services: parsing, retries, and a failed call never read as "nothing found"."""

from __future__ import annotations

import json

import httpx
import pytest

from opencmo.outreach import clients
from opencmo.outreach.clients import Lurk, ScrapeCreators, SourceError, hn_show


@pytest.fixture(autouse=True)
def _no_wait(monkeypatch):
    monkeypatch.setattr(clients, "_sleep", lambda _s: None)


def _client(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_maps_reads_places_and_counts_credits():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["path"], seen["key"], seen["q"] = request.url.path, request.headers["x-api-key"], dict(request.url.params)
        return httpx.Response(200, json={"success": True, "credits_charged": 1, "places": [
            {"name": "Barr Mansion", "website": "https://barrmansion.com/", "categories": ["Wedding venue"]},
            {"name": "Gone Hall", "website": None, "categories": [], "permanentlyClosed": True},
            "junk",
        ]})

    lurk = Lurk("k", _client(handler))
    places = lurk.maps("wedding venue", "Austin, Texas", page=2)
    assert seen == {"path": "/v1/google/maps/search", "key": "k",
                    "q": {"query": "wedding venue", "location": "Austin, Texas", "page": "2"}}
    assert [p.name for p in places] == ["Barr Mansion", "Gone Hall"]
    assert places[0].website == "https://barrmansion.com/" and places[0].category == "Wedding venue"
    assert places[1].closed and places[1].website is None
    assert lurk.spend.lurk == 1


def test_a_failed_call_is_an_error_not_an_empty_list():
    lurk = Lurk("k", _client(lambda _r: httpx.Response(200, json={"success": False, "code": "upstream_error"})))
    with pytest.raises(SourceError):
        lurk.maps("x", "y")


def test_busy_service_is_tried_again():
    answers = iter([httpx.Response(429, json={"code": "429"}), httpx.Response(200, json={"success": True, "places": []})])
    assert Lurk("k", _client(lambda _r: next(answers))).maps("x", "y") == []


def test_a_bad_key_is_not_retried():
    calls = []

    def handler(request):
        calls.append(1)
        return httpx.Response(401, json={"success": False, "code": "unauthorized"})

    with pytest.raises(SourceError) as error:
        Lurk("k", _client(handler)).maps("x", "y")
    assert not error.value.retryable and len(calls) == 1


def test_no_key_means_not_set_up():
    with pytest.raises(SourceError, match="not set up"):
        Lurk("", _client(lambda _r: httpx.Response(200)))


def test_subreddit_posts_keep_their_links():
    body = {"success": True, "after": "t3_x", "posts": [
        {"title": "I built Inkbox", "selftext": "see https://inkbox.test and https://x.com/me", "author": "dm",
         "permalink": "/r/SideProject/comments/1/", "url": "https://www.reddit.com/r/SideProject/comments/1/",
         "created_utc": 1766300000},
    ]}
    posts, after = Lurk("k", _client(lambda _r: httpx.Response(200, json=body))).subreddit("SideProject")
    assert after == "t3_x"
    assert posts[0].url == "https://www.reddit.com/r/SideProject/comments/1/"
    assert "https://inkbox.test" in posts[0].links


def test_jobs_skip_a_job_without_a_company_page():
    body = {"success": True, "cursor": None, "jobs": [
        {"title": "Head of Marketing", "url": "https://linkedin.com/jobs/1", "company": {"name": "Acme", "url": "https://linkedin.com/company/acme?trk=x"}},
        {"title": "No company", "url": "https://linkedin.com/jobs/2", "company": {}},
    ]}
    jobs, cursor = Lurk("k", _client(lambda _r: httpx.Response(200, json=body))).jobs("marketing", "United States", "past-24h")
    assert [(j.company, j.company_url) for j in jobs] == [("Acme", "https://linkedin.com/company/acme")]
    assert cursor is None


def test_google_results_and_hn():
    sc = ScrapeCreators("k", _client(lambda _r: httpx.Response(200, json={"results": [
        {"title": "Jane Doe - Head of Growth - Acme | LinkedIn", "url": "https://www.linkedin.com/in/janedoe", "description": "Acme"},
        {"title": "no url"},
    ]})))
    assert [r.url for r in sc.google('site:linkedin.com/in "Acme"')] == ["https://www.linkedin.com/in/janedoe"]

    def hn(request):
        assert request.url.params["tags"] == "show_hn"
        return httpx.Response(200, content=json.dumps({"hits": [
            {"title": "Show HN: Pearlin", "author": "kh", "objectID": "42", "url": "https://pearlin.app", "created_at_i": 1766300000},
        ]}))

    posts = hn_show(_client(hn), since=1766200000)
    assert posts[0].url == "https://news.ycombinator.com/item?id=42" and posts[0].links == ("https://pearlin.app",)
