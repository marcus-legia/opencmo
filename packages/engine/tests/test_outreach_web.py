"""Opening a stranger's page: public addresses only, on every hop, and connected to the address that was checked."""

from __future__ import annotations

import httpx

from opencmo.outreach.web import public_address, safe_get

PUBLIC = "93.184.215.14"


def _resolver(table):
    return lambda host: table[host]


def test_public_address_refuses_inward_answers():
    assert public_address("venue.com", _resolver({"venue.com": [PUBLIC]})) == PUBLIC
    assert public_address("venue.com", _resolver({"venue.com": [PUBLIC, "10.0.0.5"]})) is None, "one private answer is enough"
    assert public_address("meta.evil", _resolver({"meta.evil": ["169.254.169.254"]})) is None
    assert public_address("v6.evil", _resolver({"v6.evil": ["::1"]})) is None
    assert public_address("127.0.0.1", _resolver({})) is None, "an IP literal is not a DNS name"
    assert public_address("localhost", _resolver({"localhost": ["127.0.0.1"]})) is None


def test_connects_to_the_checked_address_with_the_real_host():
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.url.host, request.headers["host"], request.extensions.get("sni_hostname")))
        return httpx.Response(200, headers={"content-type": "text/html"}, stream=httpx.ByteStream(b"<p>hi</p>"))

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        page = safe_get("https://venue.com/contact", http, resolve=_resolver({"venue.com": [PUBLIC]}))
    assert page is not None and page.url == "https://venue.com/contact" and "hi" in page.text
    assert seen == [(PUBLIC, "venue.com", "venue.com")]


def test_a_redirect_inward_is_not_followed():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "http://internal.evil/admin"})

    table = {"venue.com": [PUBLIC], "internal.evil": ["192.168.1.1"]}
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        assert safe_get("https://venue.com/", http, resolve=_resolver(table)) is None


def test_refuses_odd_urls_and_non_html():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"content-type": "application/pdf"}, content=b"%PDF")

    resolve = _resolver({"venue.com": [PUBLIC]})
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        assert safe_get("https://venue.com/menu.pdf", http, resolve=resolve) is None
        assert safe_get("https://user:pw@venue.com/", http, resolve=resolve) is None
        assert safe_get("https://venue.com:8443/", http, resolve=resolve) is None
        assert safe_get("ftp://venue.com/", http, resolve=resolve) is None


def test_a_compressed_body_is_refused():
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["accept-encoding"] == "identity"
        return httpx.Response(200, headers={"content-type": "text/html", "content-encoding": "gzip"}, stream=httpx.ByteStream(b"x"))

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        assert safe_get("https://venue.com/", http, resolve=_resolver({"venue.com": [PUBLIC]})) is None


def test_a_server_that_drips_its_headers_is_cut_off(monkeypatch):
    import socket
    import threading
    import time

    from opencmo.outreach import web

    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(1)
    port = server.getsockname()[1]

    def drip():
        conn, _ = server.accept()
        conn.recv(4096)
        try:
            conn.sendall(b"HTTP/1.1 200 OK\r\n")
            for _ in range(100):
                conn.sendall(b"X")  # a header that never ends, one byte at a time
                time.sleep(0.2)
        except OSError:
            pass
        finally:
            conn.close()

    threading.Thread(target=drip, daemon=True).start()
    monkeypatch.setattr(web, "DEADLINE", 1.0)
    # The address check refuses loopback, so connect the client straight at the dripping server, under the deadline.
    monkeypatch.setattr(web, "public_address", lambda host, resolve=None: "127.0.0.1")
    monkeypatch.setattr(web, "_target", lambda url: ("http", "slow.example", port, "/"))
    with web.web_client() as http:
        started = time.monotonic()
        assert web.safe_get("http://slow.example/", http) is None
        assert time.monotonic() - started < 3, "cut off at the deadline, not after every header byte"
    server.close()
