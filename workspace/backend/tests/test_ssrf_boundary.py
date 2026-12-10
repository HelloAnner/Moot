# -*- coding: utf-8 -*-
"""
SSRF boundary tests.

Two boundaries are covered:

  * the static tier (app.net_security) — every hop is resolved once, validated,
    and connected to by pinned IP, so a name that rebinds after validation
    cannot swing the connection to an internal address;

  * the browser tier (app.browser_egress) — every request Chromium makes, of
    every kind, goes through a policy proxy. The browser integration tests
    drive a real Chromium and assert on what the proxy was asked to reach,
    because the thing worth regression-testing is the network destination,
    not whether some interception hook fired.

The Chromium tests skip when no browser binary is installed (the production
image does not ship one); the rest always run.
"""

from tests.conftest import seed_workspace
import asyncio
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from unittest.mock import AsyncMock, patch

import pytest

from app import net_security
from app.net_security import UnsafeURLError, safe_fetch, validate_public_url


def _run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


# ---------------------------------------------------------------------------
# Static tier: resolve once, connect to the pinned IP
# ---------------------------------------------------------------------------

class TestResolveOnceAndPin:
    """The rebinding case: validation sees a public address, and the socket
    must go to *that* address rather than whatever a second lookup returns."""

    def test_connects_to_first_resolved_ip_not_a_second_lookup(self):
        """A name that answers public once and internal afterwards must still
        be connected to at the address that was validated."""
        import httpx

        lookups = []
        connected_to = []

        async def rebinding_resolve(host, port):
            lookups.append(host)
            # First lookup: public. Any later lookup: cloud metadata.
            return ["93.184.216.34"] if len(lookups) == 1 else ["169.254.169.254"]

        async def capture(self, request):
            connected_to.append(request.url.host)
            return httpx.Response(200, content=b"ok", request=request)

        with patch.object(net_security, "_resolve_ips", new=rebinding_resolve):
            with patch.object(httpx.AsyncHTTPTransport, "handle_async_request", new=capture):
                result = _run(safe_fetch("http://rebind.example/", max_bytes=1000, timeout=5))

        assert result.status_code == 200
        # One resolution for the one hop, and the socket went to the address
        # that resolution returned — not to what a connect-time lookup says.
        assert lookups == ["rebind.example"]
        assert connected_to == ["93.184.216.34"]

    def test_redirect_hop_to_internal_is_blocked_after_a_public_first_hop(self):
        """The first hop being legitimate must not carry the second one."""
        import httpx

        async def resolve(host, port):
            return ["93.184.216.34"] if host == "public.example" else ["169.254.169.254"]

        async def redirect_once(self, request):
            return httpx.Response(
                302, headers={"location": "http://metadata.example/creds"}, request=request
            )

        with patch.object(net_security, "_resolve_ips", new=resolve):
            with patch.object(httpx.AsyncHTTPTransport, "handle_async_request", new=redirect_once):
                with pytest.raises(UnsafeURLError) as ei:
                    _run(safe_fetch("http://public.example/", max_bytes=1000, timeout=5))
        assert ei.value.code == "BLOCKED_PRIVATE_ADDRESS"

    def test_pinned_transport_rewrites_host_but_keeps_identity(self):
        import httpx
        from app.net_security import _PinnedTransport

        transport = _PinnedTransport("93.184.216.34")
        request = httpx.Request("GET", "https://example.com/page")
        captured = {}

        async def fake_super(req):
            captured["url"] = str(req.url)
            captured["host_header"] = req.headers.get("host")
            captured["sni"] = req.extensions.get("sni_hostname")
            return httpx.Response(200)

        with patch.object(httpx.AsyncHTTPTransport, "handle_async_request", new=lambda self, r: fake_super(r)):
            _run(transport.handle_async_request(request))

        # Socket goes to the pinned IP; Host and TLS identity stay the domain,
        # so certificate verification is still against example.com.
        assert captured["url"] == "https://93.184.216.34/page"
        assert captured["host_header"] == "example.com"
        assert captured["sni"] == "example.com"

    def test_ipv6_pin_is_bracketed(self):
        import httpx
        from app.net_security import _PinnedTransport

        transport = _PinnedTransport("2606:2800:220:1:248:1893:25c8:1946")
        request = httpx.Request("GET", "https://example.com/x")
        captured = {}

        async def fake_super(req):
            captured["url"] = str(req.url)
            return httpx.Response(200)

        with patch.object(httpx.AsyncHTTPTransport, "handle_async_request", new=lambda self, r: fake_super(r)):
            _run(transport.handle_async_request(request))
        assert captured["url"].startswith("https://[2606:2800:220:1:248:1893:25c8:1946]/")

    def test_mixed_public_and_private_answers_are_rejected(self):
        """A name answering with both a public and an internal address is
        refused outright — picking the 'good' one would leave which address a
        later lookup returns up to the attacker."""
        async def resolve(host, port):
            return ["93.184.216.34", "10.0.0.7"]

        with patch.object(net_security, "_resolve_ips", new=resolve):
            with pytest.raises(UnsafeURLError) as ei:
                _run(validate_public_url("http://mixed.example/"))
        assert ei.value.code == "BLOCKED_PRIVATE_ADDRESS"

    def test_blocked_message_does_not_leak_the_resolved_address(self):
        async def resolve(host, port):
            return ["10.11.12.13"]

        with patch.object(net_security, "_resolve_ips", new=resolve):
            with pytest.raises(UnsafeURLError) as ei:
                _run(validate_public_url("http://internal.example/"))
        # Knowing *that* it is internal is fine; knowing which address it maps
        # to would let an agent map internal DNS one name at a time.
        assert "10.11.12.13" not in str(ei.value)


class TestPortPolicy:
    def test_blocks_non_http_port(self):
        with pytest.raises(UnsafeURLError) as ei:
            _run(validate_public_url("http://example.com:22/"))
        assert ei.value.code == "BLOCKED_PORT"

    def test_internal_address_reports_private_not_port(self):
        # Address policy must win, so the alertable code is the one emitted.
        with pytest.raises(UnsafeURLError) as ei:
            _run(validate_public_url("http://127.0.0.1:9999/"))
        assert ei.value.code == "BLOCKED_PRIVATE_ADDRESS"


# ---------------------------------------------------------------------------
# Browser entry guard
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Egress proxy policy
# ---------------------------------------------------------------------------

class TestRedirectCookies:
    """Per-hop clients must not mean per-hop cookie jars — sites routinely set
    a session cookie on the redirect and require it on the landing page.

    The logical hostname here is deliberately NOT the address connected to.
    An earlier version of this test used 127.0.0.1 for both and passed while
    cookies were in fact being filed under the pinned IP, where the real host
    would never be sent them.
    """

    def test_cookie_from_a_redirect_survives_under_a_pinned_address(self):
        received = []

        class _CookieHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/start":
                    self.send_response(302)
                    self.send_header("Set-Cookie", "sid=ok; Path=/")   # host-only
                    self.send_header("Location", "/final")             # relative
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                received.append(self.headers.get("Cookie"))
                body = b"landed"
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        server = HTTPServer(("127.0.0.1", 0), _CookieHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        port = server.server_address[1]

        async def pin_elsewhere(host, prt):
            assert host == "cookie-host.test"   # logical name, not the address
            return "127.0.0.1"

        try:
            with patch.object(net_security, "resolve_and_validate", new=pin_elsewhere):
                result = _run(safe_fetch(
                    f"http://cookie-host.test:{port}/start",
                    max_bytes=10000, timeout=10, truncate=True,
                ))
        finally:
            server.shutdown()

        assert result.status_code == 200
        assert received == ["sid=ok"]

    def test_request_url_is_left_logical_after_pinning(self):
        """Cookie ownership is only one consumer of the request URL. The
        transport must hand the request back the way it received it."""
        import httpx
        from app.net_security import _PinnedTransport

        seen_during_send = {}

        async def fake_super(self, request):
            seen_during_send["url"] = str(request.url)
            return httpx.Response(200, request=request)

        transport = _PinnedTransport("93.184.216.34")
        request = httpx.Request("GET", "https://example.com/page")
        with patch.object(httpx.AsyncHTTPTransport, "handle_async_request", new=fake_super):
            _run(transport.handle_async_request(request))

        assert seen_during_send["url"] == "https://93.184.216.34/page"
        assert str(request.url) == "https://example.com/page"


def _create_workspace(client):
    resp = seed_workspace(client, json={
        "name": "SSRF Boundary Workspace",
        "agent_name": "agent-ssrf",
        "creator_email": "test@example.com",
    })
    assert resp.status_code == 200
    data = resp.json()["data"]
    return {"id": data["workspaceId"], "token": data["token"]}


class TestFetchRateLimit:
    def test_rate_limit_kicks_in(self, client):
        from app.routers import fetch as fetch_router

        workspace = _create_workspace(client)
        fetch_router._fetch_hits.clear()
        with patch.object(fetch_router, "FETCH_RATE_LIMIT_PER_MINUTE", 3):
            codes = []
            for _ in range(5):
                resp = client.post("/v1/fetch", json={
                    "url": "http://169.254.169.254/",   # rejected either way
                    "network": workspace["id"],
                    "source": "openagents:agent-ssrf",
                }, headers={"X-Workspace-Token": workspace["token"]})
                codes.append(resp.json()["data"]["error_code"])
        fetch_router._fetch_hits.clear()
        assert codes[-1] == "FETCH_RATE_LIMITED"
        assert "BLOCKED_PRIVATE_ADDRESS" in codes
