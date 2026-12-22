"""The three sources, with fake services: what becomes a lead and what is dropped on proof."""

from __future__ import annotations

from opencmo.outreach import sources
from opencmo.outreach.clients import Job, Place, Post, SearchResult
from opencmo.outreach.sources import Zone, find, own_site

NOW = 1_766_400_000.0


class FakeLurk:
    def __init__(self, *, places=(), posts=(), jobs=(), companies=None, profiles=None):
        self.places, self.posts, self.jobs_, self.companies, self.profiles = list(places), list(posts), list(jobs), companies or {}, profiles or {}
        self.maps_pages, self.profiles_read = [], []

    def maps(self, query, location, page=1):
        self.maps_pages.append(page)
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

    def google(self, query):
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
    leads = list(find(Zone("z", "Wedding venues", "maps", "wedding venue", "Austin, Texas"), lurk=lurk, sc=None, http=None, first_run=True))
    assert [(l.site, l.signal, l.mode) for l in leads] == [("barrmansion.com", "Wedding venue", "business")]
    assert lurk.maps_pages == [1, 2], "stops at the first empty page"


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
    zone = Zone("z", "Solo founders", "launches", "*", "")
    leads = list(find(zone, lurk=lurk, sc=None, http=None, first_run=False, now=lambda: NOW))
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
    leads = list(find(Zone("z", "Growing companies", "hiring", "head of marketing", "United States"), lurk=lurk, sc=sc, http=None, first_run=True))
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
    leads = list(find(Zone("z", "x", "hiring", "marketing", "Austin"), lurk=lurk, sc=sc, http=None, first_run=True))
    assert [l.site for l in leads] == ["acme.io"]
