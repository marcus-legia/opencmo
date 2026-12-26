"""Where a zone finds its people (cold outreach spec 01 §4, spec 08 §4). Code only, no model.

A zone is a kind of customer with several ways to search (`Plan`: a source and a query). Each source reads one page at a
time for one place, so the coverage book (`walk.py`) can remember where it stopped and go on there the next day.

- `maps`: businesses with an address, Google Maps around a city's centre (20 a page, 10 pages).
- `launches`: makers who just launched, from Show HN, four subreddits and DevHunt.
- `hiring`: companies hiring in the zone's field, and the person there, checked on LinkedIn.
- `google`: Google results that are a business's own site (lists and directories are skipped).
- `instagram`: profiles whose name or bio matches; their link and any address on the profile.
- `youtube`: channels; the link and address in their description.
- `meta_ads`: businesses running Facebook or Instagram ads now in the country; their page's site and address.
- `fb_events`: public events; the organiser's page, its site and address.
- `news`: Google News headlines that name a business doing something new (opening, launching, raising); the business
  is then looked up on Google Maps in the same place.
- `reddit`: posts anywhere on Reddit that link the poster's own site.
- `tiktok`: the accounts behind videos for a keyword; their bio link and address.
- `similar` (spec 08 §6): accounts Instagram suggests next to a customer who replied; not a way of searching the model
  picks, the radar adds it once someone replies.

Ads, events, news, Reddit posts, TikTok accounts, similar accounts and DevHunt tools are read in two steps: a cheap page
that lists them, then one call per lead made only when the run asks for one more person (`Lead.later`).

Measured 2026-12-24 on three made-up founders (spec 08 §14): every source above clears one address per ten credits.
"""

from __future__ import annotations

import html
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from urllib.parse import urlsplit

from opencmo.outreach.clients import (
    Lurk,
    Post,
    ScrapeCreators,
    SourceError,
    devhunt_new,
    devhunt_tool,
    hn_show,
)
from opencmo.outreach.site_email import (
    EMAIL,
    JUNK,
    NOT_FOR_US,
    THIRD_PARTY,
    Mode,
    registered_domain,
    unglue,
)

LAUNCH_SUBREDDITS = ("SideProject", "SaaS", "microsaas", "buildinpublic")
#: Lurk serves ten pages of twenty places for one search around one point (docs, 2026-12-24).
MAPS_PAGES = 10
#: People checked on LinkedIn per company before the company is given up (2026-12-21: 4 missed real people, 12 found them).
MAX_PROFILES = 12

#: Pages many people share: the domain is nobody's own.
SHARED = re.compile(
    r"(^|\.)(github\.(com|io)|gitlab\.com|apple\.com|google\.com|youtube\.com|youtu\.be|reddit\.com|redd\.it|imgur\.com|"
    r"x\.com|twitter\.com|t\.co|medium\.com|substack\.com|linkedin\.com|producthunt\.com|facebook\.com|instagram\.com|"
    r"tiktok\.com|discord\.(gg|com)|notion\.(site|so)|ycombinator\.com|npmjs\.com|pypi\.org|huggingface\.co|arxiv\.org|"
    r"wikipedia\.org|bit\.ly|tinyurl\.com|loom\.com|amazon\.[a-z.]+|steampowered\.com|itch\.io|threads\.(net|com)|"
    r"stripe\.com|openai\.com|anthropic\.com|claude\.ai|chatgpt\.com|apify\.com|payhip\.com|etsy\.com|whop\.com|"
    r"microsoft\.com|mozilla\.org|kickstarter\.com|patreon\.com|ko-fi\.com|buymeacoffee\.com|shopify\.com|dev\.to|"
    r"hashnode\.dev|sourceforge\.net|figma\.com|canva\.com|cloudflare\.com|spotify\.com|gitbook\.io|readthedocs\.io|"
    r"polar\.sh|devpost\.com|tally\.so|typeform\.com|linktr\.ee|lever\.co|greenhouse\.io|ashbyhq\.com|workable\.com|"
    r"yelp\.com|tripadvisor\.com|opentable\.com|theknot\.com|weddingwire\.com|wix\.com|squarespace\.com|"
    # Link-in-bio pages, donation and ticket platforms: their address is the platform's (found measuring, 2026-12-24).
    r"instabio\.cc|flowcode\.com|pixieset\.com|mypixieset\.com|direct\.me|givebutter\.com|betterunite\.com|onecause\.com|"
    r"beacons\.ai|stan\.store|hoo\.be|bio\.site|linkin\.bio|lnk\.bio|campsite\.bio|later\.com|milkshake\.app|"
    # Link-in-bio shops and cards, found running TikTok and similar accounts (2026-12-25).
    r"blinq\.me|like2b\.uy|likeshop\.me|liketoknow\.it|shopltk\.com|msha\.ke|snipfeed\.co|taplink\.cc|solo\.to|"
    r"eventbrite\.[a-z.]+|zeffy\.com|classy\.org|ticketleap\.com|tixr\.com|universe\.com|honeybook\.com|"
    r"dubsado\.com|calendly\.com|square\.site|squareup\.com|godaddysites\.com|google\.[a-z.]+|goo\.gl|"
    r"thumbtack\.com|bark\.com|angi\.com|houzz\.com|bbb\.org|yellowpages\.com|mapquest\.com|nextdoor\.com|"
    r"indeed\.com|glassdoor\.com|ziprecruiter\.com|zocdoc\.com|healthgrades\.com|clutch\.co|upcity\.com|"
    r"peerspace\.com|tagvenue\.com|cvent\.com|10times\.com|allevents\.in|meetup\.com|forbes\.com|bizjournals\.com|"
    r"wikimedia\.org|issuu\.com|scribd\.com|groupon\.com|pinterest\.[a-z.]+|quora\.com|zillow\.com|realtor\.com)$",
    re.IGNORECASE,
)
#: Free hosting: the subdomain is the maker's, the registered domain is not.
HOSTED = re.compile(
    r"\.(vercel\.app|netlify\.app|lovable\.app|pages\.dev|web\.app|replit\.app|streamlit\.app|onrender\.com|"
    r"herokuapp\.com|workers\.dev|fly\.dev|up\.railway\.app|framer\.(website|app)|carrd\.co|gumroad\.com|"
    r"blogspot\.com|wordpress\.com|github\.io)$",
    re.IGNORECASE,
)
#: The post itself says the maker is under 18 (proof; spec 01 §4b).
MINOR = re.compile(
    r"\b(year (7|8|9|10|11|12|13) student|(high|middle|secondary) school(er| student)?|(1[0-7])[- ]?(years?[- ]old|yo|y/o)|"
    r"i'?m (1[0-7])\b|teen(ager)? (founder|dev|builder))",
    re.IGNORECASE,
)
#: The post itself says the product is someone else's (proof). A company name on the site is not (2026-12-22).
OTHERS = re.compile(
    r"\b(found this|came across|stumbled (upon|on)|not (mine|my (own )?(app|tool|product))|not affiliated|"
    r"my (friend|friends|buddy|colleague|cousin|brother|sister)'?s? (built|made|launched|app|tool|startup)|"
    r"(friend|friends|buddy|colleague) of mine (built|made|launched))",
    re.IGNORECASE,
)
STAFFING = re.compile(r"\b(recruit\w*|staffing|talent\w*|headhunt\w*|search (group|partners)|sourcing|placement)\b", re.IGNORECASE)
_URL = re.compile(r"https?://[^\s)\]>\"'|*]+")
_ROLE_RANK = (
    (re.compile(r"\b(co-?founder|founder|ceo|chief executive|owner|president|managing director)\b", re.IGNORECASE), 0),
    (re.compile(r"\b(cro|chief revenue|vp,? (of )?sales|head of sales|sales director)\b", re.IGNORECASE), 1),
    (re.compile(r"\b(cmo|chief marketing|head of (growth|marketing)|vp,? (of )?marketing|growth lead)\b", re.IGNORECASE), 2),
    (re.compile(r"\b(coo|cto|chief|vp|head of|director)\b", re.IGNORECASE), 3),
)
_NOT_A_LEAD = re.compile(r"\b(recruit|talent acquisition|staffing|headhunt|hr manager|people partner)\b", re.IGNORECASE)
_NAME_WORD = re.compile(r"[A-Z][A-Za-zÀ-ÿ'’.\-]{0,20}")


@dataclass(frozen=True)
class Lead:
    site: str  # bare host: venue.com, or maker.vercel.app
    name: str
    source_url: str | None
    signal: str
    mode: Mode
    person_name: str | None = None
    #: Addresses printed on the profile or page itself (Marcus 2026-12-24: a free mailbox such as gmail counts there).
    emails: tuple[str, ...] = ()
    #: Where the lead says it is, in its own words (an event's city, a page's address), for the place check.
    where: str | None = None
    #: A lead not read yet: the paid call that makes it, made only when the run asks for one more person
    #: (`walk.py`). `site` is empty until then. None: the lead is ready.
    later: Callable[[], Lead | None] | None = field(default=None, compare=False, repr=False)


@dataclass(frozen=True)
class Plan:
    source: str
    query: str

    @property
    def key(self) -> str:
        return f"{self.source}:{self.query.strip().lower()}"[:240]


@dataclass(frozen=True)
class Area:
    """One stop on the way down (spec 08 §3): a country, a region, a city, or free text from before places existed."""

    key: str
    name: str
    level: str  # country | region | city | text
    country: str | None = None  # ISO 3166 alpha-2
    lat: float | None = None
    lng: float | None = None


@dataclass(frozen=True)
class Zone:
    id: str
    who: str
    plans: tuple[Plan, ...]
    #: The zone's scope as chosen, top first; `cities`: the cities inside it, nearest the office (or biggest) first.
    places: tuple[Area, ...] = ()
    cities: tuple[Area, ...] = ()


@dataclass(frozen=True)
class Page:
    leads: list[Lead]
    cursor: object | None  # where the next page starts; None: this place is done for this way of searching


@dataclass(frozen=True)
class Source:
    name: str
    #: How it narrows by place: point (a city's centre), text (a place name in the query), country (a code), none.
    geo: str
    #: A finished place opens again after this many days: daily for sources with fresh signals, a month for static ones.
    reopen_days: int
    read: Callable[..., Page]


class Services:
    """What a source may call. `sc` is None on a server without ScrapeCreators."""

    def __init__(self, lurk: Lurk, sc: ScrapeCreators | None, http, *, first_run: bool,
                 now: Callable[[], float] = time.time) -> None:
        self.lurk, self.sc, self.http, self.first_run, self.now = lurk, sc, http, first_run, now

    def need_sc(self) -> ScrapeCreators:
        if self.sc is None:
            raise SourceError("Google search is not set up on this server.", retryable=False)
        return self.sc


def host_of(url: str) -> str | None:
    try:
        host = (urlsplit(html.unescape(url)).hostname or "").lower().strip(".")
    except ValueError:
        return None
    host = host.removeprefix("www.")
    return host if "." in host and re.fullmatch(r"[a-z0-9.\-]{3,253}", host) else None


def own_site(urls: list[str] | tuple[str, ...]) -> str | None:
    """The first link that is a site of its own: a registered domain, or a maker's subdomain on free hosting."""
    for url in urls:
        host = host_of(url)
        if host is None:
            continue
        if HOSTED.search(host):
            return host
        if not SHARED.search(registered_domain(host)) and not SHARED.search(host):
            return registered_domain(host)
    return None


def _words(query: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9]+", query.lower()) if len(w) >= 3 and w not in {"and", "for", "the", "with", "tool", "tools", "app", "apps"}]


def _launch_lead(post: Post, words: list[str]) -> Lead | None:
    text = f"{post.title}\n{post.text}"
    if MINOR.search(text) or OTHERS.search(text):
        return None
    if words and not any(w in text.lower() for w in words):
        return None
    site = own_site(list(post.links) or _URL.findall(text))
    if site is None:
        return None
    title = re.sub(r"^show hn:\s*", "", post.title, flags=re.IGNORECASE)
    return Lead(site=site, name=title[:200], source_url=post.url, signal=post.title[:300], mode="launch")


def _split_title(title: str) -> tuple[str, str]:
    title = re.sub(r"\s*[-–|]\s*LinkedIn\s*$", "", html.unescape(title or "")).strip()
    parts = re.split(r"\s+[-–—|]\s+", title, maxsplit=1)
    return parts[0].strip(), (parts[1].strip() if len(parts) > 1 else "")


def _plausible_name(name: str) -> bool:
    words = name.split()
    return 2 <= len(words) <= 4 and len(name) <= 40 and all(_NAME_WORD.fullmatch(w) for w in words)


def _slug(url: str) -> str:
    match = re.search(r"linkedin\.com/company/([^/?#]+)", url or "")
    return match.group(1).lower() if match else ""


def _person(company: str, company_url: str, lurk: Lurk, sc: ScrapeCreators) -> str | None:
    """The best-ranked person whose LinkedIn says they work at this company now; None when unsure (spec 01 §4c)."""
    key = re.sub(r"[^a-z0-9]", "", company.lower())[:16]
    found: dict[str, tuple[int, str]] = {}
    for query in (f'site:linkedin.com/in "{company}"', f"site:linkedin.com/in {company} founder"):
        for result in sc.google(query):
            if "linkedin.com/in/" not in result.url:
                continue
            name, _role = _split_title(result.title)
            blob = f"{result.title} {result.description}"
            if (key and key not in re.sub(r"[^a-z0-9]", "", blob.lower())) or not _plausible_name(name) or _NOT_A_LEAD.search(blob):
                continue
            rank = next((r for rx, r in _ROLE_RANK if rx.search(blob)), 9)
            if name.lower() not in found or rank < found[name.lower()][0]:
                found[name.lower()] = (rank, result.url.split("?")[0])
        if any(rank <= 1 for rank, _ in found.values()):
            break
    want = _slug(company_url)
    names = {v[1]: k for k, v in found.items()}
    for _rank, url in sorted(found.values())[:MAX_PROFILES]:
        profile = lurk.profile(url)
        jobs = profile.get("experience") or []
        if want and any(_slug(str(j.get("companyUrl") or "")) == want for j in jobs[:5] if isinstance(j, dict)):
            return str(profile.get("name") or names[url]).strip()[:120] or None
    return None


#: Google writes the United Kingdom as UK in ScrapeCreators' `region`.
_SC_REGION = {"GB": "UK"}
COUNTRY_NAMES = {"US": "United States", "GB": "United Kingdom"}
MAPS_ZOOM = 12
GOOGLE_PAGES = 5
#: A Google result whose title says it is a list ("Top 10 …", "The 15 best …") is about others, not one business.
_LISTICLE = re.compile(r"^(top|best|the \d+|\d+ (best|top))\b", re.IGNORECASE)
_EVENTS_PER_PAGE = 10
#: DevHunt tools read in one run at most (50–120 are submitted a day, 2026-12-25).
DEVHUNT_MAX = 150


def _country(place: Area | None) -> str:
    return (place.country if place and place.country else "US").upper()


def _place_words(place: Area | None) -> str:
    if place is None or place.level == "country":
        return ""
    return place.name


def found_emails(text: str | None) -> tuple[str, ...]:
    """Addresses printed in a bio, a description or a page's contact field."""
    out: list[str] = []
    for raw in EMAIL.findall(text or ""):
        email = unglue(raw.lower().strip("."))
        if ("@www." in email or JUNK.search(email) or NOT_FOR_US.search(email) or THIRD_PARTY.search(email)
                or email in out):
            continue
        out.append(email)
    return tuple(out[:5])


def links_in(text: str | None) -> list[str]:
    return _URL.findall(text or "")


def _maps(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    page = int(cursor or 1)
    if place is not None and place.lat is not None and place.lng is not None:
        places = svc.lurk.maps(plan.query, None, page=page, lat=place.lat, lng=place.lng, zoom=MAPS_ZOOM)
    else:
        # No place chosen: the whole US, as every other source reads it and as the app says.
        places = svc.lurk.maps(plan.query, place.name if place else COUNTRY_NAMES["US"], page=page)
    leads = []
    for p in places:
        website = p.website if p.website and "://" in p.website else f"https://{p.website}"
        site = own_site([website]) if p.website else None
        if site and not p.closed:
            leads.append(Lead(site=site, name=p.name, source_url=website if p.website else None,
                              signal=(p.category or plan.query)[:300], mode="business"))
    return Page(leads, page + 1 if places and page < MAPS_PAGES else None)


def _launches(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    since = svc.now() - (7 if svc.first_run else 2) * 86_400
    words = [] if plan.query.strip() in ("*", "") else _words(plan.query)
    leads: list[Lead] = []
    for post in hn_show(svc.http, since=since):
        lead = _launch_lead(post, words)
        if lead:
            leads.append(lead)
    for sub in LAUNCH_SUBREDDITS:
        after = None
        for _ in range(5):
            posts, after = svc.lurk.subreddit(sub, after=after)
            for post in posts:
                if post.created_at >= since:
                    lead = _launch_lead(post, words)
                    if lead:
                        leads.append(lead)
            if not after or not posts or min(p.created_at for p in posts) < since:
                break
    try:
        tools = devhunt_new(svc.http, since=since)[:DEVHUNT_MAX]
    except SourceError:
        tools = []  # DevHunt down is not the end of Show HN and Reddit
    for url in tools:
        leads.append(_later(url, "", lambda url=url: _devhunt_lead(url, words, svc)))
    return Page(leads, None)


def _devhunt_lead(url: str, words: list[str], svc: Services) -> Lead | None:
    try:
        post = devhunt_tool(svc.http, url)
    except SourceError as error:
        if error.retryable:
            raise
        return None
    return _launch_lead(post, words) if post else None


def _hiring(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    sc = svc.need_sc()
    location = place.name if place and place.level != "country" else COUNTRY_NAMES.get(_country(place), "United States")
    jobs, nxt = svc.lurk.jobs(plan.query, location, "past-week" if svc.first_run else "past-24h",
                              cursor=cursor if isinstance(cursor, str) else None)
    leads: list[Lead] = []
    seen: set[str] = set()
    for job in jobs:
        # A school or a showcase page is not a company page Lurk reads (found running it, 2026-12-22).
        if job.company_url in seen or STAFFING.search(job.company) or "/company/" not in job.company_url:
            continue
        seen.add(job.company_url)
        try:
            info = svc.lurk.company(job.company_url)
            website = str(info.get("website") or "")
            site = own_site([website if "://" in website else f"https://{website}"]) if website else None
            if site is None or STAFFING.search(str(info.get("industry") or "")):
                continue
            person = _person(job.company, job.company_url, svc.lurk, sc)
        except SourceError as error:
            if error.retryable:
                raise
            continue  # one company the service refuses is not the zone's end
        if person is None:
            continue  # not sure who works there: a wrong person is proof of nothing, so the company is skipped
        leads.append(Lead(site=site, name=job.company, source_url=job.url or None, signal=f"Hiring: {job.title}"[:300],
                          mode="business", person_name=person, where=location))
    return Page(leads, nxt)


def _google(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    page = int(cursor or 1)
    query = f"{plan.query} {_place_words(place)}".strip()
    results = svc.need_sc().google(query, region=_SC_REGION.get(_country(place), _country(place)), page=page)
    leads = []
    for r in results:
        if _LISTICLE.search(html.unescape(r.title)):
            continue
        site = own_site([r.url])
        if site:
            leads.append(Lead(site=site, name=html.unescape(r.title)[:200], source_url=r.url[:2048],
                              signal=html.unescape(r.description or r.title)[:300], mode="business"))
    return Page(leads, page + 1 if results and page < GOOGLE_PAGES else None)


def _instagram(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    leads = []
    for p in svc.need_sc().instagram_profiles(plan.query):
        if p.get("is_private"):
            continue
        links = [str(p.get("external_url") or "")] + [str(b.get("url") or "") for b in p.get("bio_links") or [] if isinstance(b, dict)]
        bio = str(p.get("biography") or "")
        site = own_site([u for u in links + links_in(bio) if u])
        if site is None:
            continue  # spec 08 §4g: a profile with no site of its own waits until people without a site can be kept
        username = str(p.get("username") or "")
        leads.append(Lead(site=site, name=str(p.get("full_name") or username)[:200],
                          source_url=f"https://www.instagram.com/{username}/" if username else None,
                          signal=str(p.get("category_name") or plan.query)[:300], mode="business",
                          emails=found_emails(bio), where=bio[:300]))
    return Page(leads, None)


def _youtube(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    channels, token = svc.lurk.youtube_channels(plan.query, _country(place), token=cursor if isinstance(cursor, str) else None)
    leads = []
    for c in channels[:12]:
        info = svc.lurk.youtube_channel(str(c["url"]))
        text = str(info.get("description") or "")
        extra = [str(x.get("url") if isinstance(x, dict) else x) for x in info.get("links") or []]
        site = own_site(links_in(text) + [u for u in extra if u])
        if site:
            leads.append(Lead(site=site, name=str(info.get("name") or c.get("title") or "")[:200], source_url=str(c["url"]),
                              signal=str(c.get("title") or plan.query)[:300], mode="business", emails=found_emails(text),
                              where=str(info.get("country") or "") or None))
    return Page(leads, token)


def _from_page(url: str, svc: Services, *, signal: str, fallback: list[str]) -> Lead | None:
    """A Facebook page's own site and address; else the site its ad or event links to. A page the service refuses
    (gone, private) is one lead lost, not the source's end."""
    try:
        info = svc.lurk.facebook_page(url)
    except SourceError as error:
        if error.retryable:
            raise
        info = {}
    sites = info.get("websites") or []
    sites = [str(x) for x in (sites if isinstance(sites, list) else [sites]) if x]
    email = info.get("email")
    site = own_site([u if "://" in u else f"https://{u}" for u in sites]) or own_site(fallback)
    if site is None:
        return None
    return Lead(site=site, name=str(info.get("name") or "")[:200], source_url=url[:2048], signal=signal[:300],
                mode="business", emails=found_emails(email if isinstance(email, str) else " ".join(map(str, email or []))),
                where=str(info.get("address") or "") or None)


def _later(source_url: str, signal: str, make: Callable[[], Lead | None]) -> Lead:
    return Lead(site="", name="", source_url=source_url[:2048], signal=signal[:300], mode="business", later=make)


def _meta_ads(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    """One page of ads is one call (about one credit); each advertiser's Facebook page costs more, so it is read only
    when the run needs one more person (spec 08 §15: the first page cost 25 credits before anyone was read)."""
    ads, nxt = svc.lurk.meta_ads(plan.query, _country(place), cursor=cursor if isinstance(cursor, str) else None)
    leads, pages = [], set()
    for ad in ads:
        snap = ad.get("snapshot") if isinstance(ad.get("snapshot"), dict) else {}
        page = str(snap.get("page_profile_uri") or "")
        if not page or page in pages:
            continue
        pages.add(page)
        link = str(snap.get("link_url") or "")
        signal = f"Advertising: {snap.get('title') or plan.query}"
        fallback = [f"https://{registered_domain(h)}" for h in [host_of(link)] if h]
        leads.append(_later(page, signal, lambda page=page, signal=signal, fallback=fallback:
                            _from_page(page, svc, signal=signal, fallback=fallback)))
    return Page(leads, nxt)


def _event_lead(event: dict, plan: Plan, sc: ScrapeCreators, svc: Services) -> Lead | None:
    try:
        info = sc.facebook_event(str(event["url"]))
    except SourceError as error:
        if error.retryable:
            raise
        return None
    hosts = [h for h in info.get("hosts") or [] if isinstance(h, dict) and h.get("url")]
    if not hosts:
        return None
    lead = _from_page(str(hosts[0]["url"]), svc, signal=f"Event: {event.get('name') or plan.query}",
                      fallback=links_in(str(info.get("description") or "")))
    if lead is None:
        return None
    return replace(lead, where=str(info.get("city") or info.get("address") or "") or lead.where)


def _fb_events(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    """Like ads: the event and its organiser's page are read only when the run needs one more person."""
    sc = svc.need_sc()
    query = f"{plan.query} {_place_words(place)}".strip()
    events, nxt = sc.facebook_events(query, cursor=cursor if isinstance(cursor, str) else None)
    leads = []
    for event in events[:_EVENTS_PER_PAGE]:
        if event.get("is_past") or not event.get("url"):
            continue
        leads.append(_later(str(event["url"]), f"Event: {event.get('name') or plan.query}",
                            lambda event=event: _event_lead(event, plan, sc, svc)))
    return Page(leads, nxt)


#: A headline whose subject is a business doing something new: "Personal Warehouse Opens in Georgetown".
_NEWS_VERB = re.compile(
    r"^(?P<who>.{2,80}?)\s+(opens|to open|opening|launches|unveils|debuts|raises|secures|lands|expands|celebrates|"
    r"announces|acquires|hires|names|appoints|relocates|moves|breaks ground|cuts ribbon|marks|wins)\b", re.IGNORECASE)
#: A subject that is not a name: "New dental clinic opens …", "How one bakery …".
_NEWS_NOT_A_NAME = re.compile(r"^(new|a|an|the|local|this|these|how|why|what|when|where|who|area|city|county|state|"
                              r"here'?s|report|watch|video|photos?|exclusive|breaking)\b", re.IGNORECASE)
_LETTERS = re.compile(r"[^a-z0-9]+")


def news_subject(title: str) -> str | None:
    """The business a headline is about, from its words alone; None when the headline names no one."""
    title = re.sub(r"[®™©]", "", html.unescape(title or "")).strip()
    title = re.sub(r"^(exclusive|breaking|update)\s*[|:–-]\s*", "", title, flags=re.IGNORECASE)
    match = _NEWS_VERB.match(title)
    if not match:
        return None
    who = re.sub(r"\s*,.*$", "", match.group("who")).strip(" '\"‘’“”")
    words = who.split()
    if not 1 <= len(words) <= 6 or _NEWS_NOT_A_NAME.match(who) or not any(w[:1].isupper() for w in words):
        return None
    return who[:80]


def _same_name(a: str, b: str) -> bool:
    x, y = _LETTERS.sub("", a.lower()), _LETTERS.sub("", b.lower())
    return len(x) >= 4 and len(y) >= 4 and (x in y or y in x)


def _news_lead(who: str, title: str, url: str, place: Area | None, svc: Services) -> Lead | None:
    """The business on Google Maps by its name in the same place: its site, if one place there has that name."""
    where = place.name if place and place.level != "country" else COUNTRY_NAMES.get(_country(place), "United States")
    try:
        places = svc.lurk.maps(who, where, page=1)[:5]
    except SourceError as error:
        if error.retryable:
            raise
        return None
    for p in places:
        if not _same_name(who, p.name) or p.closed or not p.website:
            continue
        site = own_site([p.website if "://" in p.website else f"https://{p.website}"])
        if site:
            return Lead(site=site, name=p.name, source_url=url[:2048], signal=f"In the news: {title}"[:300],
                        mode="business", where=where)
    return None


def _news(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    query = f"{plan.query} {_place_words(place)}".strip()
    articles = svc.lurk.news(query, _country(place), "last-month" if svc.first_run else "last-week")
    leads, names = [], set()
    for a in articles:
        title = str(a.get("title") or "")
        who = news_subject(title)
        if who is None or who.lower() in names:
            continue
        names.add(who.lower())
        url = str(a.get("google_news_url") or "")
        leads.append(_later(url, f"In the news: {title}",
                            lambda who=who, title=title, url=url: _news_lead(who, title, url, place, svc)))
    return Page(leads, None)


#: Reddit pages read for one search before it waits for the next day.
REDDIT_PAGES = 5


def _reddit_lead(permalink: str, words: list[str], svc: Services) -> Lead | None:
    try:
        post = svc.lurk.reddit_post(permalink)
    except SourceError as error:
        if error.retryable:
            raise
        return None
    if post is None:
        return None
    lead = _launch_lead(post, words)
    return replace(lead, mode="business") if lead and not HOSTED.search(lead.site) else lead


def _reddit(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    """Posts anywhere on Reddit for the zone's words; only posts that link the poster's own site become leads."""
    state = cursor if isinstance(cursor, dict) else {}
    page = int(state.get("page") or 1)
    posts, after = svc.lurk.reddit_search(plan.query, "month" if svc.first_run else "week", after=state.get("after"))
    words = _words(plan.query)
    leads = []
    for raw in posts:
        if raw.get("over_18") or raw.get("quarantine"):
            continue
        permalink = str(raw["permalink"])
        leads.append(_later(f"https://www.reddit.com{permalink}", str(raw.get("title") or "")[:300],
                            lambda permalink=permalink: _reddit_lead(permalink, words, svc)))
    return Page(leads, {"after": after, "page": page + 1} if after and page < REDDIT_PAGES else None)


def _profile_lead(*, links: list[str], bio: str, name: str, url: str, signal: str) -> Lead | None:
    site = own_site([u for u in links + links_in(bio) if u])
    if site is None:
        return None  # spec 08 §4g: a profile with no site of its own waits until people without a site can be kept
    return Lead(site=site, name=name[:200], source_url=url, signal=signal[:300], mode="business",
                emails=found_emails(bio), where=bio[:300] or None)


def _tiktok_lead(handle: str, signal: str, svc: Services) -> Lead | None:
    try:
        info = svc.lurk.tiktok_profile(handle)
    except SourceError as error:
        if error.retryable:
            raise
        return None
    user = info.get("user") if isinstance(info.get("user"), dict) else {}
    if not user or user.get("privateAccount"):
        return None
    return _profile_lead(links=[str(user.get("bioLink") or "")], bio=str(user.get("signature") or ""),
                         name=str(user.get("nickname") or handle), url=f"https://www.tiktok.com/@{handle}",
                         signal=str(user.get("category") or signal))


def _tiktok(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    videos, nxt = svc.lurk.tiktok_videos(plan.query, cursor=cursor if isinstance(cursor, str) else None)
    leads, seen = [], set()
    for v in videos:
        author = v["author"]
        handle = str(author.get("uniqueId") or "")
        if not handle or handle in seen or author.get("privateAccount"):
            continue
        seen.add(handle)
        leads.append(_later(f"https://www.tiktok.com/@{handle}", plan.query,
                            lambda handle=handle: _tiktok_lead(handle, plan.query, svc)))
    return Page(leads, nxt)


def _similar_lead(username: str, svc: Services) -> Lead | None:
    try:
        p = svc.lurk.instagram_profile(username)
    except SourceError as error:
        if error.retryable:
            raise
        return None
    if not p or p.get("is_private"):
        return None
    links = [str(p.get("external_url") or "")] + [str(b.get("url") or "") for b in p.get("bio_links") or [] if isinstance(b, dict)]
    return _profile_lead(links=links, bio=str(p.get("biography") or ""), name=str(p.get("full_name") or username),
                         url=f"https://www.instagram.com/{username}/", signal=str(p.get("category") or "Instagram"))


def _similar(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    """Spec 08 §6: the query is the Instagram name of a customer who replied; the leads are the accounts next to it."""
    leads = []
    for p in svc.lurk.instagram_similar(plan.query.strip().lstrip("@")):
        if p.get("is_private"):
            continue
        username = str(p["username"])
        leads.append(_later(f"https://www.instagram.com/{username}/", "",
                            lambda username=username: _similar_lead(username, svc)))
    return Page(leads, None)


SOURCES: dict[str, Source] = {s.name: s for s in (
    Source("maps", "point", 30, _maps),
    Source("launches", "none", 1, _launches),
    Source("hiring", "text", 1, _hiring),
    Source("google", "text", 30, _google),
    Source("instagram", "none", 30, _instagram),
    Source("youtube", "country", 30, _youtube),
    Source("meta_ads", "country", 7, _meta_ads),
    Source("fb_events", "text", 7, _fb_events),
    Source("news", "text", 1, _news),
    Source("reddit", "none", 1, _reddit),
    Source("tiktok", "none", 30, _tiktok),
    Source("similar", "none", 30, _similar),
)}
#: Ways of searching the model may pick. `similar` comes from people who replied, never from the model.
PICKED = tuple(name for name in SOURCES if name != "similar")


def read_page(plan: Plan, place: Area | None, cursor, svc: Services) -> Page:
    source = SOURCES.get(plan.source)
    if source is None:
        raise SourceError(f"Unknown source {plan.source!r}.", retryable=False)
    return source.read(plan, place, cursor, svc)
