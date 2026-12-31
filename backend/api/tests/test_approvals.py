Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
Failed to create stream fd: Operation not permitted
import json
from copy import deepcopy
from datetime import UTC, datetime, timedelta

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

from src.approvals import ApprovalKeys, canonical, digest, parse_wire, verify_record
from src.contracts import ROOT, InvalidOutput

NOW = datetime(2026, 12, 31, tzinfo=UTC)
VECTORS = json.loads(
    (ROOT / "packages/contracts/vectors/phase5-canonicalization.json").read_text(encoding="utf-8")
)


def test_shared_web_crypto_vectors():
    key = Ed25519PublicKey.from_public_bytes(bytes.fromhex(VECTORS["public_key"]))
    for case in VECTORS["positive"]:
        record = case["record"]
        request = record["request"]
        assert digest(case["inputs"]) == request["inputs_hash"]
        verify_record(record, key, request, datetime.fromisoformat(request["issued_at_utc"]))
    with pytest.raises(InvalidOutput):
        verify_record(
            {**record, "signature": VECTORS["negative"]["wrong_signature"]},
            key,
            request,
            datetime.fromisoformat(request["issued_at_utc"]),
        )


@pytest.mark.parametrize(
    "raw",
    [
        b'{"n":1,"n":2}',
        b'{"n":1,"\\u006e":2}',
        b"1e2",
        b"2.0",
        b"NaN",
        b"Infinity",
        b"9007199254740992",
        b'"\\ud800"',
        b"\xff",
        b"{}{}",
    ],
)
def test_ambiguous_wire_json(raw):
    with pytest.raises(ValueError):
        parse_wire(raw)


def test_canonical():
    assert canonical(parse_wire(b'{"2":-0,"10":true}')) == b'{"10":true,"2":0}'
    for invalid in (1.0, {1: "x"}, (1,), -(2**53)):
        with pytest.raises((ValueError, TypeError)):
            canonical(invalid)


@pytest.fixture
def signed():
    private = Ed25519PrivateKey.generate()
    keys = ApprovalKeys(private, private.public_key())
    request = {
        **VECTORS["positive"][0]["record"]["request"],
        "issued_at_utc": "2026-12-31T00:00:00Z",
        "expires_at_utc": "2026-12-31T00:10:00Z",
    }
    return keys, request, keys.issue(request, NOW)


@pytest.mark.parametrize(
    "field,value",
    [
        ("job_revision", 3),
        ("job_revision", 2.0),
        ("job_id", "other"),
        ("workspace_id", "other"),
        ("user_id", "other"),
        ("approval_id", "new"),
        ("account_id", "other"),
        ("action", "send_invite"),
        ("risk_class", "payment"),
        ("target", {"tool": "mcp", "resource_id": "different"}),
        ("proposed_effect", "Different effect"),
        ("inputs_hash", "0" * 64),
        ("inputs_summary", "Different summary"),
        ("expires_at_utc", "2026-12-31T00:09:59Z"),
    ],
)
def test_tampered_or_superseded_intent(signed, field, value):
    keys, request, record = signed
    changed = {**request, field: value}
    with pytest.raises(InvalidOutput):
        verify_record(record, keys.public, changed, NOW)
    fake = {**record, "request": changed}
    if type(value) is not float:
        fake["action_digest"] = digest(changed)
    with pytest.raises(InvalidOutput):
        verify_record(fake, keys.public, changed, NOW)


def test_only_pinned_keys_and_valid_lifetimes(signed):
    keys, request, record = signed
    other = Ed25519PrivateKey.generate()
    with pytest.raises(ValueError):
        ApprovalKeys(other, keys.public)
    with pytest.raises(InvalidOutput):
        verify_record(record, other.public_key(), request, NOW)
    for offset in (-1, 600):
        with pytest.raises(InvalidOutput):
            verify_record(record, keys.public, request, NOW + timedelta(seconds=offset))
    with pytest.raises(InvalidOutput):
        keys.issue({**request, "expires_at_utc": "2026-12-31T00:10:01Z"}, NOW)
    for bad in (None, {}, {**record, "public_key": "x"}, {**record, "signature": "0" * 128}):
        with pytest.raises(InvalidOutput):
            verify_record(bad, keys.public, request, NOW)
    unsigned = deepcopy(record)
    del unsigned["signature"]
    with pytest.raises(InvalidOutput):
        verify_record(unsigned, keys.public, request, NOW)
