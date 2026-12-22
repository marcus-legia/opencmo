"""Where a zone finds its people (cold outreach spec 01 §4). Code only, no model.

- `maps`: businesses with an address, from Google Maps (measured 2026-12-22: 33-54% of their sites print an address).
- `launches`: makers who just launched, from Show HN and four subreddits.
- `hiring`: companies hiring in the zone's field, and the person there, checked on LinkedIn.

Each source yields `Lead`s lazily, so a run stops calling a paid service the moment it has enough people.
"""

from __future__ import annotations

import html
import re
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from urllib.parse import urlsplit

from opencmo.outreach.clients import Lurk, Post, ScrapeCreators, SourceError, hn_show
from opencmo.outreach.site_email import Mode, registered_domain

LAUNCH_SUBREDDITS = ("SideProject", "SaaS", "microsaas", "buildinpublic")
MAPS_PAGES = 5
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
    r"yelp\.com|tripadvisor\.com|opentable\.com|theknot\.com|weddingwire\.com|wix\.com|squarespace\.com)$",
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


@dataclass(frozen=True)
class Zone:
    id: str
    who: str
    source: str
    query: str
    location: str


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


def _maps(zone: Zone, lurk: Lurk) -> Iterator[Lead]:
    for page in range(1, MAPS_PAGES + 1):
        places = lurk.maps(zone.query, zone.location, page=page)
        if not places:
            return
        for place in places:
            website = place.website if place.website and "://" in place.website else f"https://{place.website}"
            site = own_site([website]) if place.website else None
            if site and not place.closed:
                yield Lead(site=site, name=place.name, source_url=website if place.website else None,
                           signal=(place.category or zone.who)[:300], mode="business")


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


def _launches(zone: Zone, lurk: Lurk, http, *, days: int, now: Callable[[], float]) -> Iterator[Lead]:
    since = now() - days * 86_400
    words = [] if zone.query.strip() in ("*", "") else _words(zone.query)
    for post in hn_show(http, since=since):
        lead = _launch_lead(post, words)
        if lead:
            yield lead
    for sub in LAUNCH_SUBREDDITS:
        after = None
        for _ in range(5):
            posts, after = lurk.subreddit(sub, after=after)
            for post in posts:
                if post.created_at >= since:
                    lead = _launch_lead(post, words)
                    if lead:
                        yield lead
            if not after or not posts or min(p.created_at for p in posts) < since:
                break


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


def _hiring(zone: Zone, lurk: Lurk, sc: ScrapeCreators, *, first_run: bool) -> Iterator[Lead]:
    seen: set[str] = set()
    cursor = None
    for _ in range(3):
        jobs, cursor = lurk.jobs(zone.query, zone.location, "past-week" if first_run else "past-24h", cursor=cursor)
        for job in jobs:
            # A school or a showcase page is not a company page Lurk reads (found running it, 2026-12-22).
            if job.company_url in seen or STAFFING.search(job.company) or "/company/" not in job.company_url:
                continue
            seen.add(job.company_url)
            try:
                info = lurk.company(job.company_url)
                website = str(info.get("website") or "")
                site = own_site([website if "://" in website else f"https://{website}"]) if website else None
                if site is None or STAFFING.search(str(info.get("industry") or "")):
                    continue
                person = _person(job.company, job.company_url, lurk, sc)
            except SourceError as error:
                if error.retryable:
                    raise
                continue  # one company the service refuses is not the zone's end
            if person is None:
                continue  # not sure who works there: a wrong person is proof of nothing, so the company is skipped
            yield Lead(site=site, name=job.company, source_url=job.url or None, signal=f"Hiring: {job.title}"[:300],
                       mode="business", person_name=person)
        if not cursor:
            return


def find(zone: Zone, *, lurk: Lurk, sc: ScrapeCreators | None, http, first_run: bool,
         now: Callable[[], float] = time.time) -> Iterator[Lead]:
    if zone.source == "maps":
        yield from _maps(zone, lurk)
    elif zone.source == "launches":
        yield from _launches(zone, lurk, http, days=7 if first_run else 2, now=now)
    elif zone.source == "hiring":
        if sc is None:
            raise SourceError("Google search is not set up on this server.", retryable=False)
        yield from _hiring(zone, lurk, sc, first_run=first_run)
    else:
        raise SourceError(f"Unknown zone source {zone.source!r}.", retryable=False)
