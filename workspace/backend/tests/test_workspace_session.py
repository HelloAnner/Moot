"""Workspace-issued session validation and renewal."""

import time

import jwt
import pytest

from app import session_auth

# Always patch/read config through session_auth.config, never a separately
# imported handle: test_identity_defaults reloads app.config mid-session, so a
# module-level `from app.config import config` here would go stale.

# ≥32 bytes keeps PyJWT's HMAC key-length warning quiet.
SECRET = "test-session-secret-0123456789abcdef0123456789abcdef"
CLAIMS = {
    "provider": "firebase",
    "email": "Wei@Example.com",
    "display_name": "Wei",
}


@pytest.fixture
def session_secret(monkeypatch):
    monkeypatch.setattr(session_auth.config, "WORKSPACE_SESSION_SECRET", SECRET)
    yield SECRET


# ---------------------------------------------------------------------------
# Mint / verify
# ---------------------------------------------------------------------------

class TestMintVerify:
    def test_roundtrip_normalises_email(self, session_secret):
        token, exp = session_auth.mint_workspace_session(CLAIMS)
        assert exp > time.time()
        claims = session_auth.verify_workspace_session(token)
        assert claims == {
            "provider": "workspace_session",
            "email": "wei@example.com",
            "display_name": "Wei",
            "email_verified": False,
        }

    def test_mint_requires_secret(self, monkeypatch):
        monkeypatch.setattr(session_auth.config, "WORKSPACE_SESSION_SECRET", "")
        with pytest.raises(RuntimeError):
            session_auth.mint_workspace_session(CLAIMS)

    def test_tampered_signature_rejected(self, session_secret):
        token, _ = session_auth.mint_workspace_session(CLAIMS)
        forged = jwt.encode(
            jwt.decode(token, options={"verify_signature": False}),
            "another-secret",
            algorithm="HS256",
        )
        assert session_auth.verify_workspace_session(forged) is None

    def test_expired_rejected(self, session_secret):
        payload = {
            "iss": "openagents-workspace", "sub": "x", "email": "a@b.co",
            "iat": int(time.time()) - 100, "exp": int(time.time()) - 10,
        }
        token = jwt.encode(payload, SECRET, algorithm="HS256")
        assert session_auth.verify_workspace_session(token) is None

    def test_wrong_issuer_not_recognised(self, session_secret):
        payload = {"iss": "someone-else", "email": "a@b.co",
                   "exp": int(time.time()) + 100}
        token = jwt.encode(payload, SECRET, algorithm="HS256")
        assert session_auth.verify_workspace_session(token) is None

    def test_verify_disabled_without_secret(self, session_secret, monkeypatch):
        token, _ = session_auth.mint_workspace_session(CLAIMS)
        monkeypatch.setattr(session_auth.config, "WORKSPACE_SESSION_SECRET", "")
        assert session_auth.verify_workspace_session(token) is None

    def test_opaque_strings_are_not_sessions(self):
        assert session_auth.verify_workspace_session("opaque") is None


# ---------------------------------------------------------------------------
class TestSessionRenewal:
    def _session(self, **overrides):
        now = int(time.time())
        payload = {
            "iss": "openagents-workspace", "sub": "uid-123",
            "email": "wei@example.com", "name": "Wei",
            "iat": now - 86400, "exp": now + 86400, "auth_time": now - 86400,
        }
        payload.update(overrides)
        payload = {k: v for k, v in payload.items() if v is not None}
        return jwt.encode(payload, SECRET, algorithm="HS256")

    def _renew(self, client, token):
        return client.post(
            "/v1/auth/session/renew", headers={"Authorization": f"Bearer {token}"}
        )

    def test_disabled_returns_503(self, client, monkeypatch):
        monkeypatch.setattr(session_auth.config, "WORKSPACE_SESSION_SECRET", "")
        assert self._renew(client, "anything").status_code == 503

    def test_missing_bearer_401(self, client, session_secret):
        assert client.post("/v1/auth/session/renew").status_code == 401

    def test_non_session_bearer_401(self, client, session_secret):
        assert self._renew(client, "opaque-firebase-token").status_code == 401

    def test_expired_session_401(self, client, session_secret):
        now = int(time.time())
        resp = self._renew(client, self._session(iat=now - 100, exp=now - 10))
        assert resp.status_code == 401

    def test_renewal_extends_expiry_and_keeps_identity(self, client, session_secret):
        old = self._session()
        resp = self._renew(client, old)
        assert resp.status_code == 200, resp.text
        data = resp.json()["data"]
        assert data["email"] == "wei@example.com"
        assert data["display_name"] == "Wei"

        before = jwt.decode(old, options={"verify_signature": False})
        after = jwt.decode(data["session_token"], options={"verify_signature": False})
        assert after["exp"] > before["exp"]
        assert after["email"] == before["email"]
        # The original sign-in time survives, so the maximum age still counts
        # from the sign-in and not from the latest renewal.
        assert after["auth_time"] == before["auth_time"]
        assert session_auth.verify_identity_token(data["session_token"]) == "wei@example.com"

    def test_session_without_auth_time_counts_from_iat(self, client, session_secret):
        old = self._session(auth_time=None)
        resp = self._renew(client, old)
        assert resp.status_code == 200, resp.text
        before = jwt.decode(old, options={"verify_signature": False})
        after = jwt.decode(
            resp.json()["data"]["session_token"], options={"verify_signature": False}
        )
        assert after["auth_time"] == before["iat"]

    def test_past_maximum_age_401(self, client, session_secret, monkeypatch):
        monkeypatch.setattr(session_auth.config, "WORKSPACE_SESSION_MAX_AGE_DAYS", 10)
        now = int(time.time())
        resp = self._renew(client, self._session(auth_time=now - 11 * 86400))
        assert resp.status_code == 401


# ---------------------------------------------------------------------------
# Sign in with Apple verification — real RS256 tokens against a local key
# ---------------------------------------------------------------------------
#
# Only Apple's JWKS fetch is replaced: the client hands back a PyJWK built from
# a locally generated RSA key, exactly what PyJWKClient returns, so signature,
# algorithm, issuer, audience and expiry checks all run for real.

import base64
import hashlib
import hmac
import json
