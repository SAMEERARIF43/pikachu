Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
"""Server-only approval issuance. A verified record never grants dispatch authority."""

import hashlib
import json
import os
from dataclasses import dataclass
from datetime import datetime, timedelta

from cryptography.exceptions import InvalidSignature, UnsupportedAlgorithm
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

from .contracts import InvalidOutput, validate

DOMAIN = b"pebble.approval.v1:"
MAX_INTEGER = 2**53 - 1


def _check(value):
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise TypeError("Invalid field")
            _check(item)
    elif isinstance(value, list):
        for item in value:
            _check(item)
    elif (
        value is not None
        and not isinstance(value, (str, bool))
        and (type(value) is not int or abs(value) > MAX_INTEGER)
    ):
        raise ValueError("Expected safe integer")


def canonical(value) -> bytes:
    _check(value)
    return json.dumps(
        value, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode("utf-8")


def parse_wire(raw: bytes):
    def unique(pairs):
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise ValueError("Duplicate field")
        return obj

    value = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
    canonical(value)
    return value


def digest(value) -> str:
    return hashlib.sha256(canonical(value)).hexdigest()


def verify_record(record, public: Ed25519PublicKey, current: dict, now: datetime):
    try:
        validate("ApprovalRecord", record)
        request = record["request"]
        action_digest = digest(request)
        if action_digest != record["action_digest"] or canonical(request) != canonical(current):
            raise InvalidOutput("ApprovalRecord")
        public.verify(bytes.fromhex(record["signature"]), DOMAIN + action_digest.encode("ascii"))
        start = datetime.fromisoformat(request["issued_at_utc"])
        expiry = datetime.fromisoformat(request["expires_at_utc"])
        if not start <= now < expiry <= start + timedelta(minutes=10):
            raise InvalidOutput("ApprovalRecord")
    except (InvalidSignature, ValueError, TypeError, OverflowError, UnsupportedAlgorithm):
        raise InvalidOutput("ApprovalRecord") from None


@dataclass(frozen=True, repr=False)
class ApprovalKeys:
    private: Ed25519PrivateKey
    public: Ed25519PublicKey

    def __post_init__(self):
        if self.private.public_key().public_bytes_raw() != self.public.public_bytes_raw():
            raise ValueError("Approval key configuration mismatch")

    @property
    def key_id(self) -> str:
        return hashlib.sha256(self.public.public_bytes_raw()).hexdigest()

    @classmethod
    def from_env(cls):
        # Provision separately via the backend secret manager. Never generate a
        # fallback key on restart. Missing or invalid keys must leave Stop usable.
        try:
            private = bytes.fromhex(os.environ["PEBBLE_APPROVAL_PRIVATE_KEY"])
            public = bytes.fromhex(os.environ["PEBBLE_APPROVAL_PUBLIC_KEY"])
            return cls(
                Ed25519PrivateKey.from_private_bytes(private),
                Ed25519PublicKey.from_public_bytes(public),
            )
        except (KeyError, ValueError, UnsupportedAlgorithm):
            return None

    def issue(self, request: dict, now: datetime) -> dict:
        validate("ApprovalRequest", request)
        action_digest = digest(request)
        try:
            signature = self.private.sign(DOMAIN + action_digest.encode("ascii"))
        except (ValueError, UnsupportedAlgorithm):
            raise InvalidOutput("ApprovalRecord") from None
        record = {"request": request, "action_digest": action_digest, "signature": signature.hex()}
        verify_record(record, self.public, request, now)
        return record
