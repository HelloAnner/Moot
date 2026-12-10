"""Password credentials for independently hosted workspaces."""

import base64
import hashlib
import hmac
import re
import secrets
import time
from collections import OrderedDict
from datetime import datetime, timezone
from threading import BoundedSemaphore, Lock

from app import cache
from app.config import config
from app.firebase_auth import mint_workspace_session

MIN_PASSWORD_LENGTH = 10
MAX_PASSWORD_LENGTH = 1024
_SCRYPT_N = 2**15
_SCRYPT_R = 8
_SCRYPT_P = 1
_HASH_SLOTS = BoundedSemaphore(4)
_LOGIN_WINDOW = 900
_LOGIN_ATTEMPTS = 10
_LOGIN_COUNTERS = OrderedDict()
_LOGIN_LOCK = Lock()


def normalize_email(value: str) -> str:
    email = value.strip().lower()
    if len(email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+", email) or email.endswith("@guest.invalid"):
        raise ValueError("Enter a valid email address")
    return email


def _derive(password: str, salt: bytes) -> bytes:
    with _HASH_SLOTS:
        return hashlib.scrypt(
            password.encode(),
            salt=salt,
            n=_SCRYPT_N,
            r=_SCRYPT_R,
            p=_SCRYPT_P,
            dklen=32,
            maxmem=64 * 1024**2,
        )


def hash_password(password: str) -> str:
    if not MIN_PASSWORD_LENGTH <= len(password) <= MAX_PASSWORD_LENGTH:
        raise ValueError("Password must be between 10 and 1024 characters")
    salt = secrets.token_bytes(16)
    digest = _derive(password, salt)
    return "$".join(
        (
            "scrypt",
            str(_SCRYPT_N),
            str(_SCRYPT_R),
            str(_SCRYPT_P),
            base64.b64encode(salt).decode(),
            base64.b64encode(digest).decode(),
        )
    )


def verify_password(password: str, encoded: str | None) -> bool:
    salt, expected = bytes(16), bytes(32)
    valid = False
    if encoded:
        try:
            scheme, n, r, p, salt_b64, hash_b64 = encoded.split("$")
            if (scheme, n, r, p) == ("scrypt", str(_SCRYPT_N), str(_SCRYPT_R), str(_SCRYPT_P)):
                decoded_salt = base64.b64decode(salt_b64, validate=True)
                decoded_hash = base64.b64decode(hash_b64, validate=True)
                if len(decoded_salt) == 16 and len(decoded_hash) == 32:
                    salt, expected, valid = decoded_salt, decoded_hash, True
        except ValueError:
            pass
    matches = hmac.compare_digest(_derive(password, salt), expected)
    return valid and matches


def login_limited(ip: str, email: str) -> bool:
    window = int(time.time()) // _LOGIN_WINDOW
    counts = []
    for dimension, value in (("ip", ip), ("email", email)):
        key = f"local-login:{window}:{dimension}:{hashlib.sha256(value.encode()).hexdigest()}"
        count = cache.increment_with_expiry(key, _LOGIN_WINDOW)
        if count is None:
            with _LOGIN_LOCK:
                count = _LOGIN_COUNTERS.get(key, 0) + 1
                _LOGIN_COUNTERS[key] = count
                _LOGIN_COUNTERS.move_to_end(key)
                if len(_LOGIN_COUNTERS) > 4096:
                    _LOGIN_COUNTERS.popitem(last=False)
        counts.append(count)
    return max(counts) > _LOGIN_ATTEMPTS


def local_sessions_enabled() -> bool:
    return len(config.WORKSPACE_SESSION_SECRET.encode()) >= 32


def session_data(user) -> dict:
    token, expires_at = mint_workspace_session(
        {
            "email": user.email,
            "display_name": user.display_name,
            "email_verified": user.email_verified_at is not None,
            "amr": "pwd",
            "sep": user.session_epoch,
            "local_uid": str(user.id),
        }
    )
    return {
        "session_token": token,
        "expires_at": datetime.fromtimestamp(expires_at, tz=timezone.utc).isoformat(),
        "email": user.email,
        "display_name": user.display_name,
    }
