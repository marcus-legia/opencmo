"""Read a stranger's web page without being steered into our own network.

Every address the radar opens comes from a stranger: a launch post, a Google Maps listing, a LinkedIn company page.
Such an address can name 127.0.0.1, the LAN or the cloud's metadata service, directly or through a redirect or a DNS
answer. So on every hop: http/https on ports 80/443 only, no user:pass, a plain DNS name; resolve it once, refuse
unless every answer is a public address, and connect to exactly the address that passed (the Host header and TLS name
stay the real host), so a DNS answer that changes between the check and the connect cannot point us inward. The web
app's `lib/cmo/site.ts` follows the same rules.
"""

from __future__ import annotations

import ipaddress
import re
import socket
import time
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

import httpx

MAX_REDIRECTS = 3
DEFAULT_CAP = 400_000
TIMEOUT = httpx.Timeout(10.0, connect=6.0)
#: One page, redirects included, stops reading after this; a read already waiting ends within TIMEOUT, so a page
#: that drips its bytes costs at most DEADLINE + TIMEOUT.
DEADLINE = 20.0
USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
_HOST = re.compile(r"^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$")

Resolver = Callable[[str], list[str]]


@dataclass(frozen=True)
class Page:
    url: str
    text: str


def _system_resolve(host: str) -> list[str]:
    return sorted({info[4][0] for info in socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)})


def public_address(host: str, resolve: Resolver = _system_resolve) -> str | None:
    """The address to connect to for `host`, or None when any answer is not public (or there is none)."""
    if not _HOST.match(host):
        return None
    try:
        answers = resolve(host)
    except OSError:
        return None
    try:
        ips = [ipaddress.ip_address(a.split("%")[0]) for a in answers]
    except ValueError:
        return None
    if not ips or not all(ip.is_global for ip in ips):
        return None
    # IPv4 first: the worker's network may have no IPv6 route.
    return str(min(ips, key=lambda ip: ip.version))


def _target(url: str) -> tuple[str, str, int, str] | None:
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return None
    if parts.scheme not in ("http", "https") or parts.username or parts.password or not parts.hostname:
        return None
    port = port or (443 if parts.scheme == "https" else 80)
    if port not in (80, 443):
        return None
    path = parts.path or "/"
    if parts.query:
        path += "?" + parts.query
    return parts.scheme, parts.hostname.lower().rstrip("."), port, path


def safe_get(
    url: str,
    http: httpx.Client,
    *,
    cap: int = DEFAULT_CAP,
    resolve: Resolver = _system_resolve,
) -> Page | None:
    """The page's text, or None when it is not a public HTML page we may read.

    Bodies are asked for uncompressed and read raw: a small gzip bomb cannot expand past `cap` in one chunk.
    """
    deadline = time.monotonic() + DEADLINE
    for _ in range(MAX_REDIRECTS + 1):
        target = _target(url)
        if target is None:
            return None
        scheme, host, port, path = target
        ip = public_address(host, resolve)
        if ip is None:
            return None
        literal = f"[{ip}]" if ":" in ip else ip
        try:
            with http.stream(
                "GET",
                f"{scheme}://{literal}:{port}{path}",
                headers={"Host": host if port in (80, 443) else f"{host}:{port}", "User-Agent": USER_AGENT,
                         "Accept": "text/html,*/*;q=0.5", "Accept-Encoding": "identity"},
                extensions={"sni_hostname": host},
                timeout=TIMEOUT,
                follow_redirects=False,
            ) as resp:
                if resp.is_redirect:
                    location = resp.headers.get("location")
                    if not location:
                        return None
                    url = urljoin(f"{scheme}://{host}{path}", location)
                    if time.monotonic() > deadline:
                        return None
                    continue
                kind = resp.headers.get("content-type", "")
                encoding = resp.headers.get("content-encoding", "identity").strip().lower()
                if resp.status_code != 200 or ("html" not in kind and "text" not in kind) or encoding not in ("", "identity"):
                    return None
                body = b""
                for chunk in resp.iter_raw():
                    body += chunk
                    if len(body) >= cap:
                        break
                    if time.monotonic() > deadline:
                        return None
        except (httpx.HTTPError, OSError, ValueError):
            return None
        try:
            text = body[:cap].decode(resp.encoding or "utf-8", "ignore")
        except LookupError:
            text = body[:cap].decode("utf-8", "ignore")
        return Page(url=f"{scheme}://{host}{path}", text=text)
    return None
