"""The sources, with fake services: what becomes a lead and what is dropped on proof (specs 01 §4 and 08 §4)."""

from __future__ import annotations

from opencmo.outreach import sources
from opencmo.outreach.clients import Job, Place, Post, SearchResult
from opencmo.outreach.sources import Area, Plan, Services, found_emails, own_site, read_page

NOW = 1_766_400_000.0


class FakeLurk:
    def __init__(self, *, places=(), posts=(), jobs=(), companies=None, profiles=None):
        self.places, self.posts, self.jobs_, self.companies, self.profiles = list(places), list(posts), list(jobs), companies or {}, profiles or {}
        self.maps_pages, self.profiles_read = [], []

    def maps(self, query, location, page=1, *, lat=None, lng=None, zoom=None):
        self.maps_pages.append((page, lat, lng, location))
        return self.places if page == 1 else []

    def subreddit(self, name, *, after=None):
        return (self.posts if name == "SideProject" else []), None

    def jobs(self, query, location, date, *, cursor=None):
        return self.jobs_, None

    def company(self, url):
        return self.companies.get(url, {})

    def profile(self, url):
        self.profiles_read.append(url)
        return self.profiles.get(url, {})


class FakeSC:
    def __init__(self, results):
        self.results = results

    def google(self, query, *, region=None, page=None):
        return self.results


def test_own_site():
    assert own_site(["https://github.com/me/x", "https://www.inkbox.test/pricing"]) == "inkbox.test"
    assert own_site(["https://cool.vercel.app"]) == "cool.vercel.app"
    assert own_site(["https://shop.example.co.uk/x"]) == "example.co.uk"
    assert own_site(["https://www.yelp.com/biz/x"]) is None


def test_maps_leads_skip_closed_and_shared(monkeypatch):
    lurk = FakeLurk(places=[
        Place("Barr Mansion", "barrmansion.com", "Wedding venue", False),
        Place("Closed Hall", "https://closed.com", "Wedding venue", True),
        Place("On Yelp", "https://www.yelp.com/biz/x", "Venue", False),
        Place("No site", None, "Venue", False),
    ])
    austin = Area("US-TX-austin", "Austin", "city", "US", 30.27, -97.74)
    leads = _all(Plan("maps", "wedding venue"), austin, Services(lurk, None, None, first_run=True))
    assert [(l.site, l.signal, l.mode) for l in leads] == [("barrmansion.com", "Wedding venue", "business")]
    assert lurk.maps_pages == [(1, 30.27, -97.74, None), (2, 30.27, -97.74, None)], "around the city's centre; stops at the first empty page"
    text = read_page(Plan("maps", "wedding venue"), Area("text:austin", "Austin, Texas", "text"), None, Services(lurk, None, None, first_run=True))
    assert text.cursor == 2 and lurk.maps_pages[-1] == (1, None, None, "Austin, Texas"), "a place without a point is searched by name"


def test_launches_drop_only_on_proof(monkeypatch):
    monkeypatch.setattr(sources, "hn_show", lambda http, since: [
        Post("Show HN: Pearlin – private notes", "", "kh", "https://news.ycombinator.com/item?id=1", ("https://pearlin.app",), NOW),
        Post("Show HN: Tiny SFO", "I'm a senior at high school and built this", "n", "u", ("https://sfo.example.com",), NOW),
    ])
    lurk = FakeLurk(posts=[
        Post("Found this cool tool", "found this on twitter https://other.io", "a", "u1", (), NOW),
        Post("My app for invoices", "https://invoicely.co is my side project", "b", "u2", (), NOW),
        Post("Old post", "https://old.io", "c", "u3", (), NOW - 30 * 86_400),
    ])
    leads = read_page(Plan("launches", "*"), None, None, Services(lurk, None, None, first_run=False, now=lambda: NOW)).leads
    assert [l.site for l in leads] == ["pearlin.app", "invoicely.co"]
    assert leads[0].name == "Pearlin – private notes" and leads[0].mode == "launch"


def test_hiring_needs_a_checked_person():
    jobs = [Job("Head of Marketing", "https://linkedin.com/jobs/1", "Acme", "https://www.linkedin.com/company/acme"),
            Job("Recruiter", "https://linkedin.com/jobs/2", "Talent Partners", "https://www.linkedin.com/company/tp"),
            Job("Growth", "https://linkedin.com/jobs/3", "Nobody Co", "https://www.linkedin.com/company/nobody")]
    lurk = FakeLurk(jobs=jobs, companies={
        "https://www.linkedin.com/company/acme": {"website": "https://acme.io", "industry": "Software"},
        "https://www.linkedin.com/company/nobody": {"website": "nobody.co"},
    }, profiles={
        "https://www.linkedin.com/in/janedoe": {"name": "Jane Doe", "experience": [{"companyUrl": "https://www.linkedin.com/company/acme/"}]},
    })
    sc = FakeSC([SearchResult("Jane Doe - Founder & CEO - Acme | LinkedIn", "https://www.linkedin.com/in/janedoe?trk=x", "Acme"),
                 SearchResult("Bob Roe - Talent Acquisition - Acme | LinkedIn", "https://www.linkedin.com/in/bob", "Acme recruiter")])
    leads = _all(Plan("hiring", "head of marketing"), Area("country:US", "United States", "country", "US"), Services(lurk, sc, None, first_run=True))
    assert [(l.site, l.person_name, l.signal) for l in leads] == [("acme.io", "Jane Doe", "Hiring: Head of Marketing")]
    assert "https://www.linkedin.com/in/bob" not in lurk.profiles_read, "a recruiter is never the lead"


def test_hiring_skips_a_company_the_service_refuses_not_the_zone():
    from opencmo.outreach.clients import SourceError

    jobs = [Job("Events Manager", "https://linkedin.com/jobs/1", "A University", "https://www.linkedin.com/school/uni/"),
            Job("Marketing", "https://linkedin.com/jobs/2", "Broken Co", "https://www.linkedin.com/company/broken"),
            Job("Head of Marketing", "https://linkedin.com/jobs/3", "Acme", "https://www.linkedin.com/company/acme")]

    class Refusing(FakeLurk):
        def company(self, url):
            if "broken" in url:
                raise SourceError("Lurk said: invalid_params", retryable=False)
            return super().company(url)

    lurk = Refusing(jobs=jobs, companies={"https://www.linkedin.com/company/acme": {"website": "acme.io"}}, profiles={
        "https://www.linkedin.com/in/janedoe": {"name": "Jane Doe", "experience": [{"companyUrl": "https://www.linkedin.com/company/acme"}]},
    })
    sc = FakeSC([SearchResult("Jane Doe - Founder - Acme | LinkedIn", "https://www.linkedin.com/in/janedoe", "Acme")])
    leads = _all(Plan("hiring", "marketing"), Area("text:austin", "Austin", "text"), Services(lurk, sc, None, first_run=True))
    assert [l.site for l in leads] == ["acme.io"]


def _all(plan, place, svc):
    """Every page of one cell, as the coverage book would read them one by one."""
    leads, cursor = [], None
    for _ in range(20):
        page = read_page(plan, place, cursor, svc)
        leads += page.leads
        cursor = page.cursor
        if cursor is None:
            break
    return leads


class FakeSocial(FakeSC):
    """ScrapeCreators' Instagram, Google pages and Facebook events, as the docs show them (2026-12-24)."""

    def __init__(self, *, profiles=(), events=(), details=None, results=()):
        super().__init__(list(results))
        self.profiles, self.events, self.details, self.asked = list(profiles), list(events), details or {}, []

    def google(self, query, *, region=None, page=None):
        self.asked.append((query, region, page))
        return self.results if page == 1 else []

    def instagram_profiles(self, query):
        return self.profiles

    def facebook_events(self, query, *, cursor=None):
        self.asked.append((query, None, cursor))
        return self.events, None

    def facebook_event(self, url):
        return self.details[url]


class FakeMeta(FakeLurk):
    def __init__(self, *, ads=(), pages=None, channels=(), channel=None):
        super().__init__()
        self.ads, self.pages, self.channels, self.channel = list(ads), pages or {}, list(channels), channel or {}

    def meta_ads(self, query, country, *, cursor=None):
        self.country = country
        return self.ads, None

    def facebook_page(self, url):
        return self.pages.get(url, {})

    def youtube_channels(self, query, region, *, token=None):
        return self.channels, None

    def youtube_channel(self, url):
        return self.channel.get(url, {})


def test_google_skips_lists_and_directories_and_names_the_place():
    sc = FakeSocial(results=[
        SearchResult("Top 10 Wedding Planners in Austin", "https://blog.example.org/top", ""),
        SearchResult("Austin Events Co | Planning", "https://www.austineventsco.com/about", "We plan"),
        SearchResult("Austin event planners - Yelp", "https://www.yelp.com/search?x", ""),
    ])
    page = read_page(Plan("google", "wedding planner"), Area("US-TX", "Texas", "region", "US"), None, Services(FakeLurk(), sc, None, first_run=True))
    assert [l.site for l in page.leads] == ["austineventsco.com"] and page.cursor == 2
    assert sc.asked[0] == ("wedding planner Texas", "US", 1)
    read_page(Plan("google", "planner"), Area("country:GB", "United Kingdom", "country", "GB"), None, Services(FakeLurk(), sc, None, first_run=True))
    assert sc.asked[-1] == ("planner", "UK", 1), "a country is a region code, not words in the query"


def test_instagram_needs_its_own_site_and_keeps_the_address_in_the_bio():
    sc = FakeSocial(profiles=[
        {"username": "anna.photo", "full_name": "Anna Photo", "biography": "Austin weddings | annaphoto@gmail.com",
         "external_url": "https://annaphoto.com", "bio_links": [], "category_name": "Photographer"},
        {"username": "linkonly", "biography": "hi", "external_url": "https://linktr.ee/linkonly", "bio_links": []},
        {"username": "private", "is_private": True, "external_url": "https://private.com"},
        {"username": "pixie", "external_url": "https://pixie.mypixieset.com", "bio_links": []},
    ])
    leads = read_page(Plan("instagram", "wedding photographer"), None, None, Services(FakeLurk(), sc, None, first_run=True)).leads
    assert [(l.site, l.emails, l.signal) for l in leads] == [("annaphoto.com", ("annaphoto@gmail.com",), "Photographer")]
    assert leads[0].source_url == "https://www.instagram.com/anna.photo/" and "Austin" in leads[0].where


def test_meta_ads_read_each_advertiser_once():
    lurk = FakeMeta(ads=[
        {"snapshot": {"page_profile_uri": "https://facebook.com/smiles", "link_url": "https://lp.smiles.com/x?utm_source=meta", "title": "Implants"}},
        {"snapshot": {"page_profile_uri": "https://facebook.com/smiles", "link_url": "https://lp.smiles.com/y"}},
        {"snapshot": {"page_profile_uri": "https://facebook.com/nosite"}},
    ], pages={"https://facebook.com/smiles": {"name": "Smiles", "email": "hi@smiles.com", "websites": [], "address": "Houston, TX"}})
    page = read_page(Plan("meta_ads", "dental implants"), Area("country:US", "United States", "country", "US"), None,
                     Services(lurk, None, None, first_run=True))
    assert [(l.site, l.emails, l.signal) for l in page.leads] == [("smiles.com", ("hi@smiles.com",), "Advertising: Implants")]
    assert lurk.country == "US"


def test_fb_events_follow_the_organiser_and_skip_past_events():
    sc = FakeSocial(events=[
        {"url": "https://facebook.com/events/1", "name": "Austin Summit"},
        {"url": "https://facebook.com/events/2", "name": "Old", "is_past": True},
    ], details={"https://facebook.com/events/1": {"hosts": [{"url": "https://facebook.com/hostorg"}], "city": "Austin, Texas",
                                                    "description": "Tickets on https://summit.org"}})
    lurk = FakeMeta(pages={"https://facebook.com/hostorg": {"name": "Host Org", "websites": ["hostorg.org"], "email": None}})
    page = read_page(Plan("fb_events", "summit"), Area("US-TX-austin", "Austin", "city", "US"), None, Services(lurk, sc, None, first_run=True))
    assert [(l.site, l.where, l.signal) for l in page.leads] == [("hostorg.org", "Austin, Texas", "Event: Austin Summit")]
    assert sc.asked[0][0] == "summit Austin"


def test_youtube_channels_bring_the_site_in_their_description():
    lurk = FakeMeta(channels=[{"url": "https://youtube.com/@studio", "title": "Studio"}],
                    channel={"https://youtube.com/@studio": {"name": "Studio", "description": "Book: https://studio.com hello@studio.com"}})
    page = read_page(Plan("youtube", "wedding photography"), None, None, Services(lurk, None, None, first_run=True))
    assert [(l.site, l.emails) for l in page.leads] == [("studio.com", ("hello@studio.com",))]


def test_addresses_on_a_profile_are_cleaned():
    assert found_emails("call 512-471-5482info@museum.org or optout@museum.org, x@www.museum.org") == ("info@museum.org",)


def test_a_source_that_needs_google_says_so():
    import pytest

    from opencmo.outreach.clients import SourceError

    with pytest.raises(SourceError, match="not set up"):
        read_page(Plan("instagram", "x"), None, None, Services(FakeLurk(), None, None, first_run=True))


def test_found_emails_drops_third_party_addresses():
    assert found_emails("Book: hello@venue.com · site by wix@wix.com") == ("hello@venue.com",)
