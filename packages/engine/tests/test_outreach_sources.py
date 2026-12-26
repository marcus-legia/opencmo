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
    read_page(Plan("maps", "wedding venue"), None, None, Services(lurk, None, None, first_run=True))
    assert lurk.maps_pages[-1] == (1, None, None, "United States"), "no place chosen: all of the US, as the app says"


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
    monkeypatch.setattr(sources, "devhunt_new", lambda http, since: ["https://devhunt.org/tool/hops", "https://devhunt.org/tool/x"])
    tools = {"https://devhunt.org/tool/hops": Post("HopsDB", "A database for hops", "", "https://devhunt.org/tool/hops",
                                                   ("https://hopsdb.dev/",), 0.0)}
    monkeypatch.setattr(sources, "devhunt_tool", lambda http, url: tools.get(url))
    page = read_page(Plan("launches", "*"), None, None, Services(lurk, None, None, first_run=False, now=lambda: NOW))
    assert [l.site for l in page.leads if not l.later] == ["pearlin.app", "invoicely.co"]
    assert page.leads[0].name == "Pearlin – private notes" and page.leads[0].mode == "launch"
    assert [l.site for l in _ready(page.leads[2:]) if l] == ["hopsdb.dev"], "a DevHunt tool page is read only when wanted"


def test_launches_go_on_when_devhunt_is_down(monkeypatch):
    from opencmo.outreach.clients import SourceError

    def down(http, since):
        raise SourceError("DevHunt: HTTP 503")
    monkeypatch.setattr(sources, "hn_show", lambda http, since: [
        Post("Show HN: Pearlin", "", "kh", "u", ("https://pearlin.app",), NOW)])
    monkeypatch.setattr(sources, "devhunt_new", down)
    page = read_page(Plan("launches", "*"), None, None, Services(FakeLurk(), None, None, first_run=False, now=lambda: NOW))
    assert [l.site for l in page.leads] == ["pearlin.app"]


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
        self.pages_read: list[str] = []

    def meta_ads(self, query, country, *, cursor=None):
        self.country = country
        return self.ads, None

    def facebook_page(self, url):
        self.pages_read.append(url)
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


def _ready(leads):
    """The leads a run would get, reading each one that waits."""
    return [l.later() if l.later else l for l in leads]


def test_meta_ads_read_each_advertiser_once_and_only_when_wanted():
    lurk = FakeMeta(ads=[
        {"snapshot": {"page_profile_uri": "https://facebook.com/smiles", "link_url": "https://lp.smiles.com/x?utm_source=meta", "title": "Implants"}},
        {"snapshot": {"page_profile_uri": "https://facebook.com/smiles", "link_url": "https://lp.smiles.com/y"}},
        {"snapshot": {"page_profile_uri": "https://facebook.com/nosite"}},
    ], pages={"https://facebook.com/smiles": {"name": "Smiles", "email": "hi@smiles.com", "websites": [], "address": "Houston, TX"}})
    page = read_page(Plan("meta_ads", "dental implants"), Area("country:US", "United States", "country", "US"), None,
                     Services(lurk, None, None, first_run=True))
    assert lurk.pages_read == [], "the page of ads costs one call; no advertiser is read yet"
    assert len(page.leads) == 2 and all(l.later and l.site == "" for l in page.leads)
    leads = [l for l in _ready(page.leads) if l]
    assert [(l.site, l.emails, l.signal) for l in leads] == [("smiles.com", ("hi@smiles.com",), "Advertising: Implants")]
    assert lurk.pages_read == ["https://facebook.com/smiles", "https://facebook.com/nosite"]
    assert lurk.country == "US"


def test_a_facebook_page_that_is_gone_loses_one_lead_not_the_source():
    import pytest

    from opencmo.outreach.clients import SourceError

    class Gone(FakeMeta):
        def facebook_page(self, url):
            raise SourceError("Lurk /v1/facebook/profile: 404", retryable=url.endswith("down"))

    ads = [{"snapshot": {"page_profile_uri": "https://facebook.com/gone", "link_url": "https://gone-clinic.com/offer"}}]
    page = read_page(Plan("meta_ads", "x"), None, None, Services(Gone(ads=ads), None, None, first_run=True))
    assert [l.site for l in _ready(page.leads)] == ["gone-clinic.com"], "the ad's own link is still a site"
    ads = [{"snapshot": {"page_profile_uri": "https://facebook.com/down"}}]
    page = read_page(Plan("meta_ads", "x"), None, None, Services(Gone(ads=ads), None, None, first_run=True))
    with pytest.raises(SourceError):
        page.leads[0].later()


def test_fb_events_follow_the_organiser_and_skip_past_events():
    sc = FakeSocial(events=[
        {"url": "https://facebook.com/events/1", "name": "Austin Summit"},
        {"url": "https://facebook.com/events/2", "name": "Old", "is_past": True},
    ], details={"https://facebook.com/events/1": {"hosts": [{"url": "https://facebook.com/hostorg"}], "city": "Austin, Texas",
                                                    "description": "Tickets on https://summit.org"}})
    lurk = FakeMeta(pages={"https://facebook.com/hostorg": {"name": "Host Org", "websites": ["hostorg.org"], "email": None}})
    page = read_page(Plan("fb_events", "summit"), Area("US-TX-austin", "Austin", "city", "US"), None, Services(lurk, sc, None, first_run=True))
    assert lurk.pages_read == [], "no event is opened before the run wants a person"
    assert [(l.site, l.where, l.signal) for l in _ready(page.leads)] == [("hostorg.org", "Austin, Texas", "Event: Austin Summit")]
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


def test_a_headline_names_the_business_or_no_one():
    from opencmo.outreach.sources import news_subject

    assert news_subject("Personal Warehouse® Opens in Georgetown With a Grand Opening") == "Personal Warehouse"
    assert news_subject("Reston Hospital Center opens new imaging and emergency center in Leesburg") == "Reston Hospital Center"
    assert news_subject("Exclusive | Bloom Dental raises $4M to open three clinics") == "Bloom Dental"
    assert news_subject("New dental clinic opens in Austin") is None, "no name, only a kind of business"
    assert news_subject("How one bakery survived the winter") is None
    assert news_subject("City council votes on budget") is None


class FakeNewsLurk(FakeLurk):
    def __init__(self, *, articles=(), places_by_query=None, posts=(), post=None, videos=(), tiktok=None, similar=(),
                 instagram=None):
        super().__init__()
        self.articles, self.by_query = list(articles), places_by_query or {}
        self.search_posts, self.post, self.videos, self.tiktok = list(posts), post or {}, list(videos), tiktok or {}
        self.similar, self.instagram = list(similar), instagram or {}
        self.asked, self.read = [], []

    def news(self, query, region, date_posted):
        self.asked.append((query, region, date_posted))
        return self.articles

    def maps(self, query, location, page=1, *, lat=None, lng=None, zoom=None):
        self.read.append(("maps", query, location))
        return self.by_query.get(query, [])

    def reddit_search(self, query, timeframe, *, after=None):
        self.asked.append((query, timeframe, after))
        return self.search_posts, "t3_next"

    def reddit_post(self, permalink):
        self.read.append(("post", permalink))
        return self.post.get(permalink)

    def tiktok_videos(self, query, *, cursor=None):
        return self.videos, None

    def tiktok_profile(self, handle):
        self.read.append(("tiktok", handle))
        return self.tiktok.get(handle, {})

    def instagram_similar(self, username):
        self.asked.append(("similar", username))
        return self.similar

    def instagram_profile(self, username):
        self.read.append(("instagram", username))
        return self.instagram.get(username, {})


def test_news_looks_the_business_up_on_maps_only_when_wanted():
    lurk = FakeNewsLurk(articles=[
        {"title": "Bloom Dental opens second clinic in Austin", "google_news_url": "https://news.google.com/rss/articles/1"},
        {"title": "Bloom Dental opens second clinic in Austin", "google_news_url": "https://news.google.com/rss/articles/2"},
        {"title": "New gym opens downtown", "google_news_url": "https://news.google.com/rss/articles/3"},
        {"title": "Ghost Co opens", "google_news_url": "https://news.google.com/rss/articles/4"},
    ], places_by_query={
        "Bloom Dental": [Place("Bloom Dental Austin", "https://www.bloomdental.com/", "Dentist", False)],
        "Ghost Co": [Place("Another Business", "https://another.com", "Shop", False)],
    })
    austin = Area("US-TX-1", "Austin", "city", "US", 30.2, -97.7)
    page = read_page(Plan("news", "opens clinic"), austin, None, Services(lurk, None, None, first_run=False))
    assert lurk.asked == [("opens clinic Austin", "US", "last-week")] and lurk.read == []
    assert len(page.leads) == 2, "one lead per business named, none for a headline without a name"
    leads = _ready(page.leads)
    assert [(l.site, l.signal) for l in leads if l] == [("bloomdental.com", "In the news: Bloom Dental opens second clinic in Austin")]
    assert leads[1] is None, "a place with another name is not the business in the news"
    assert lurk.read == [("maps", "Bloom Dental", "Austin"), ("maps", "Ghost Co", "Austin")]


def test_reddit_keeps_posts_that_link_their_own_site():
    lurk = FakeNewsLurk(posts=[
        {"permalink": "/r/weddingplanning/comments/1/a/", "title": "I started a florist business"},
        {"permalink": "/r/x/comments/2/b/", "title": "nsfw", "over_18": True},
        {"permalink": "/r/x/comments/3/c/", "title": "Found this cool florist"},
    ], post={
        "/r/weddingplanning/comments/1/a/": Post("I started a florist business", "See https://bloomandstem.com", "a",
                                                 "u", ("https://bloomandstem.com",), NOW),
        "/r/x/comments/3/c/": Post("Found this cool florist", "found this https://other.com", "b", "u", ("https://other.com",), NOW),
    })
    page = read_page(Plan("reddit", "florist"), None, None, Services(lurk, None, None, first_run=True))
    assert lurk.asked == [("florist", "month", None)] and page.cursor == {"after": "t3_next", "page": 2}
    assert len(page.leads) == 2 and lurk.read == []
    leads = _ready(page.leads)
    assert [(l.site, l.mode) for l in leads if l] == [("bloomandstem.com", "business")]
    assert leads[1] is None, "a post about someone else's business is proof it is not theirs"
    last = read_page(Plan("reddit", "florist"), None, {"after": "t3_x", "page": 5}, Services(lurk, None, None, first_run=False))
    assert last.cursor is None, "five pages a day at most"


def test_tiktok_reads_each_account_once_and_needs_its_own_site():
    lurk = FakeNewsLurk(videos=[
        {"author": {"uniqueId": "cakesbyanna"}}, {"author": {"uniqueId": "cakesbyanna"}},
        {"author": {"uniqueId": "secret", "privateAccount": True}}, {"author": {"uniqueId": "nolink"}},
    ], tiktok={
        "cakesbyanna": {"user": {"nickname": "Cakes by Anna", "signature": "Austin cakes ✉️ anna@gmail.com",
                                 "bioLink": "https://cakesbyanna.com", "category": "Bakery"}},
        "nolink": {"user": {"nickname": "No Link", "signature": "dm me", "bioLink": "https://linktr.ee/nolink"}},
    })
    page = read_page(Plan("tiktok", "custom cakes"), None, None, Services(lurk, None, None, first_run=True))
    assert len(page.leads) == 2 and lurk.read == []
    leads = [l for l in _ready(page.leads) if l]
    assert [(l.site, l.emails, l.signal, l.source_url) for l in leads] == [
        ("cakesbyanna.com", ("anna@gmail.com",), "Bakery", "https://www.tiktok.com/@cakesbyanna")]


def test_similar_follows_the_accounts_next_to_a_customer_who_replied():
    lurk = FakeNewsLurk(similar=[{"username": "petals.co"}, {"username": "hidden", "is_private": True}], instagram={
        "petals.co": {"full_name": "Petals Co", "biography": "Florist in Austin", "external_url": "https://petals.co",
                      "bio_links": [], "category": "Florist"}})
    page = read_page(Plan("similar", "@bloomandstem"), None, None, Services(lurk, None, None, first_run=True))
    assert lurk.asked == [("similar", "bloomandstem")] and len(page.leads) == 1 and lurk.read == []
    assert [(l.site, l.signal) for l in _ready(page.leads)] == [("petals.co", "Florist")]


def test_link_in_bio_shops_are_not_a_site_of_its_own():
    assert own_site(["https://blinq.me/abc", "https://like2b.uy/brand", "https://likeshop.me/brand"]) is None
    assert own_site(["https://like2b.uy/brand", "https://brand.com"]) == "brand.com"
