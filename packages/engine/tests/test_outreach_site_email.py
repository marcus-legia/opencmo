"""Reading the addresses a site prints (measured 2026-12-22): brand domains, Cloudflare, contact pages, junk."""

from __future__ import annotations

from opencmo.outreach.site_email import cloudflare_emails, read_site, same_brand
from opencmo.outreach.web import Page


def _site(pages: dict[str, str]):
    def fetch(url: str) -> Page | None:
        path = "/" + url.split("/", 3)[3] if url.count("/") >= 3 else "/"
        path = path if path == "/" else path.rstrip("/")
        text = pages.get(path)
        return None if text is None else Page(url=url if url.count("/") >= 3 else url + "/", text=text)

    return fetch


def _cf(email: str, key: int = 0x42) -> str:
    return f"{key:02x}" + "".join(f"{ord(c) ^ key:02x}" for c in email)


def test_same_brand():
    assert same_brand("lindenhall.test", "thelindenhall.test")
    assert same_brand("realtystetson.com", "stetson.management")
    assert not same_brand("breadstreetkitchen.com", "gordonramsayrestaurants.com")
    assert not same_brand("ab.com", "abc.com"), "short names are never matched by a fragment"


def test_cloudflare_decoded():
    assert cloudflare_emails(f'<a data-cfemail="{_cf("hello@venue.com")}">[email protected]</a>') == {"hello@venue.com"}
    assert cloudflare_emails('<a href="/cdn-cgi/l/email-protection#zz">x</a>') == set()


def test_business_site_reads_contact_pages_brand_domains_and_hidden_addresses():
    fetch = _site({
        "/": '<a href="/visit-us/contact-the-team">Contact</a> Call us. <a href="mailto:events@lindenhall.test">events</a>',
        "/visit-us/contact-the-team": f'<span data-cfemail="{_cf("ella@thelindenhall.test")}"></span>',
        "/privacy": "Questions: privacy@thelindenhall.test, bugs@moatable.com, you@example.com",
    })
    found = read_site("thelindenhall.test", fetch, mode="business")
    assert found.reachable
    assert found.emails == ["ella@thelindenhall.test", "events@lindenhall.test"], "a person before a shared mailbox"
    assert found.backups == ["privacy@thelindenhall.test"]
    assert found.how == {"cloudflare", "brand_domain"}


def test_launch_site_keeps_only_its_own_domain():
    fetch = _site({"/": "Built by me: dana@inkbox.test. Also try ann@othertool.com", "/pricing": "$9/mo"})
    found = read_site("inkbox.test", fetch, mode="launch")
    assert found.emails == ["dana@inkbox.test"]


def test_unreachable_site():
    assert read_site("gone.com", _site({}), mode="business").reachable is False


def test_a_long_run_without_an_at_sign_is_read_fast():
    import time

    fetch = _site({"/": "a" * 300_000 + " hello@venue.com"})
    started = time.monotonic()
    assert read_site("venue.com", fetch, mode="launch").emails == ["hello@venue.com"]
    assert time.monotonic() - started < 2


def test_a_slow_site_stops_opening_pages(monkeypatch):
    from opencmo.outreach import site_email

    clock = iter(range(0, 10_000, 40))
    monkeypatch.setattr(site_email.time, "monotonic", lambda: next(clock))
    opened = []

    def fetch(url):
        opened.append(url)
        return Page(url=url, text="hello@venue.com")

    read_site("venue.com", fetch, mode="business")
    assert len(opened) <= 3, "past the site's budget no new page is opened"
