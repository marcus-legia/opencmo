"""The addresses a website publishes (cold outreach spec 01 §4, measured 2026-12-22 on 551 sites).

Two readers, one per kind of zone:

- `business` (Google Maps, job posts): a local business often writes from a sister domain (thelindenhall.test uses
  @lindenhall.test), so an address on a domain of the same brand counts. Contact pages linked from the home page are read
  too, and addresses Cloudflare hides are decoded. Together these took the sites with an address from 41% to 54%.
- `launch` (Show HN, Reddit): a maker's page links to other people's products, so only the product's own domain counts.

Never guessed here: an address is only one the site prints. Guessing belongs to `email_check`.
"""

from __future__ import annotations

import html
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal
from urllib.parse import unquote, urljoin, urlsplit

from opencmo.outreach.web import Page

Mode = Literal["business", "launch"]
Fetch = Callable[[str], Page | None]

#: Bounded and anchored, so a long run of letters with no "@" costs one pass, not a pass per letter.
EMAIL = re.compile(r"(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9.\-]{1,253}\.[A-Za-z]{2,24}(?![A-Za-z])")
FREEMAIL = re.compile(
    r"@(gmail|googlemail|outlook|hotmail|live|proton|protonmail|icloud|me|yahoo|aol|fastmail|hey|pm|duck)\.(com|me|ch)$",
    re.IGNORECASE,
)
#: Placeholders, image names and tracking domains that look like addresses.
JUNK = re.compile(
    r"(^|[.@])(example|test|sentry|sentry-next|email|domain|yourdomain|company|acme|yoursite|wixpress|godaddy)\."
    r"|^(you|your|name|user|john|jane|jdoe|johndoe|someone|email|me|foo|test|u003e.*)@"
    r"|\.(png|jpe?g|gif|svg|webp|css|js|woff2?)$",
    re.IGNORECASE,
)
#: Mailboxes nobody reads for a sales email.
NOT_FOR_US = re.compile(
    r"^(abuse|dmca|legal|privacy|security|billing|noreply|no-reply|donotreply|do-not-reply|press|jobs|careers|"
    r"recruit\w*|postmaster|webmaster|hostmaster|dpo|gdpr|verify|copyright|unsubscribe|bounce|mailer|notifications?|"
    r"alerts?|report|invest\w*|fraud|trust|compliance|accessibility|opt-?out|optout|remove)\b",
    re.IGNORECASE,
)
#: A phone number glued to an address where two lines of a page ran together: "512-471-5482info@museum.org"
#: (found measuring, 2026-12-24). The digits are cut off; what is left is the address.
_GLUED_PHONE = re.compile(r"^[\d().\-+]{7,}(?=[a-z])")


def unglue(email: str) -> str:
    local, _, domain = email.partition("@")
    return f"{_GLUED_PHONE.sub('', local)}@{domain}"


#: Addresses of a tool or a web designer that sit on a client's page.
THIRD_PARTY = re.compile(r"^(bugs?|wordpress|wp)@|@(wix|squarespace|godaddy|sentry|mailchimp|hubspot|moatable)\.", re.IGNORECASE)
GENERIC = frozenset({
    "info", "support", "hello", "hi", "hey", "contact", "team", "help", "sales", "admin", "office", "general", "mail",
    "inquiries", "enquiries", "inquiry", "events", "catering", "bookings", "booking", "reservations", "orders", "service",
    "studio", "marketing", "partners", "media", "welcome", "ask", "connect", "reach", "talk", "inbox", "founders",
})
LAUNCH_PATHS = ("/pricing", "/about", "/contact", "/privacy", "/terms", "/support", "/imprint", "/impressum",
                "/privacy-policy", "/legal")
BUSINESS_PATHS = tuple(sorted(set(LAUNCH_PATHS) | {"/contact-us", "/contactus", "/about-us", "/locations", "/team",
                                                    "/our-team", "/catering", "/events", "/private-events"}))
_LINK_WORD = re.compile(r"contact|about|team|location|reach|connect|staff|people|events|catering|inquir|enquir", re.IGNORECASE)
MAX_PAGES = {"business": 24, "launch": 11}
#: No new page of one site is opened after this many seconds: a site that drips its bytes cannot hold a worker thread
#: for minutes, and the run ends inside the task's time limit.
SITE_BUDGET = 60.0
_SECOND_LEVEL = {"co", "com", "org", "net", "ac", "gov", "edu"}


@dataclass
class SiteEmails:
    """`emails`: usable addresses, a person's before a shared mailbox. `backups`: the site's own addresses we would
    rather not write to first. `how`: what found them (brand_domain, cloudflare)."""

    reachable: bool
    emails: list[str] = field(default_factory=list)
    backups: list[str] = field(default_factory=list)
    how: set[str] = field(default_factory=set)
    pages: int = 0


def registered_domain(host: str) -> str:
    parts = host.lower().strip(".").split(".")
    if len(parts) > 2 and parts[-2] in _SECOND_LEVEL and len(parts[-1]) == 2:
        return ".".join(parts[-3:])
    return ".".join(parts[-2:])


def _core(domain: str) -> str:
    label = registered_domain(domain).split(".")[0]
    return re.sub(r"[^a-z0-9]", "", re.sub(r"^(the|www)", "", label))


def _longest_common(a: str, b: str) -> int:
    best = 0
    for i in range(len(a)):
        for j in range(i + best + 1, len(a) + 1):
            if a[i:j] in b:
                best = j - i
            else:
                break
    return best


def same_brand(email_domain: str, site: str) -> bool:
    """True for the site's own domain and for a sister domain of the same name (lindenhall.test for thelindenhall.test)."""
    if registered_domain(email_domain) == registered_domain(site):
        return True
    a, b = _core(email_domain), _core(site)
    return len(a) >= 4 and len(b) >= 4 and (a in b or b in a or _longest_common(a, b) >= 6)


def cloudflare_emails(raw: str) -> set[str]:
    """Addresses behind Cloudflare's email protection: a hex key byte, then the address XORed with it."""
    found = set()
    for hexed in re.findall(r'data-cfemail="([0-9a-fA-F]+)"', raw) + re.findall(r"email-protection#([0-9a-fA-F]+)", raw):
        try:
            key = int(hexed[:2], 16)
            found.add("".join(chr(int(hexed[i:i + 2], 16) ^ key) for i in range(2, len(hexed), 2)).lower())
        except ValueError:
            continue
    return {e for e in found if EMAIL.fullmatch(e)}


def _contact_links(page: Page, site: str) -> list[str]:
    out = []
    for href in re.findall(r'href="([^"#]{1,500})"', page.text)[:400]:
        try:
            parts = urlsplit(urljoin(page.url, html.unescape(href)))
            host = (parts.hostname or "").removeprefix("www.")
        except ValueError:
            continue
        if host == site.removeprefix("www.") and _LINK_WORD.search(parts.path) and len(parts.path) < 60:
            out.append(parts.path.rstrip("/") or "/")
    return out


def _rank(email: str) -> tuple[int, str]:
    local = email.split("@")[0].split("+")[0]
    return (1 if local in GENERIC else 0, email)


def read_site(site: str, fetch: Fetch, *, mode: Mode) -> SiteEmails:
    """`site` is a bare host (venue.com). `fetch` is `web.safe_get` bound to a client."""
    started = time.monotonic()
    root = f"https://{site}"
    home = fetch(root) or fetch(f"https://www.{site}") or fetch(root)  # one retry: sites time out now and then
    if home is None:
        return SiteEmails(reachable=False)
    paths = list(BUSINESS_PATHS if mode == "business" else LAUNCH_PATHS)
    if mode == "business":
        paths += [p for p in _contact_links(home, site) if p not in paths]
    pages = [home]
    base = home.url.split("/", 3)
    origin = "/".join(base[:3])
    for path in paths[: MAX_PAGES[mode]]:
        if time.monotonic() - started > SITE_BUDGET:
            break
        page = fetch(origin + path)
        if page is not None and page.text != home.text:
            pages.append(page)
    hidden: set[str] = set()
    found: set[str] = set()
    for page in pages:
        hidden |= cloudflare_emails(page.text)
        found |= {unglue(e.lower().strip(".")) for e in EMAIL.findall(unquote(html.unescape(page.text)))}
    found |= hidden
    found = {e for e in found if len(e) <= 254 and "@www." not in e and not e.startswith("@")
             and not JUNK.search(e) and not THIRD_PARTY.search(e)}

    def ours(email: str) -> bool:
        domain = email.split("@")[1]
        if mode == "launch":
            return registered_domain(domain) == registered_domain(site)
        return same_brand(domain, site)

    own = {e for e in found if ours(e)}
    usable = sorted((e for e in own if not NOT_FOR_US.search(e.split("@")[0])), key=_rank)
    free = sorted(e for e in found if FREEMAIL.search(e))
    how = set()
    if any(e in hidden for e in usable + free):
        how.add("cloudflare")
    if any(registered_domain(e.split("@")[1]) != registered_domain(site) for e in usable):
        how.add("brand_domain")
    return SiteEmails(reachable=True, emails=usable + free, backups=sorted(own - set(usable)), how=how, pages=len(pages))
