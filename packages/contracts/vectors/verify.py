"""Run with Python 3.12 and the API's jsonschema and cryptography dependencies."""
import hashlib
import json
from pathlib import Path

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from jsonschema import Draft7Validator, FormatChecker

HERE = Path(__file__).resolve().parent
schema = json.loads((HERE.parent / "schema.json").read_text(encoding="utf-8"))
Draft7Validator.check_schema(schema)
definitions = schema["definitions"]
validators = {
    name: Draft7Validator(
        {"definitions": definitions, "$ref": f"#/definitions/{name}"},
        format_checker=FormatChecker(["date", "date-time", "uri", "email"]),
    )
    for name in definitions
}


def require_integer(v):
    if isinstance(v, bool) or not isinstance(v, int) or abs(v) > 2**53 - 1:
        raise ValueError("Expected a safe integer")


def check_json(v):
    if isinstance(v, dict):
        for key, item in v.items():
            if not isinstance(key, str):
                raise ValueError("Expected string key")
            check_json(item)
    elif isinstance(v, list):
        for item in v:
            check_json(item)
    elif v is not None and not isinstance(v, (str, bool)):
        require_integer(v)


def digest(v):
    check_json(v)
    encoded = json.dumps(v, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def approval_digest(request):
    require_integer(request["job_revision"])
    validators["ApprovalRequest"].validate(request)
    return digest(request)


def verify():
    vectors = json.loads((HERE / "phase5-canonicalization.json").read_text(encoding="utf-8"))
    key = Ed25519PublicKey.from_public_bytes(bytes.fromhex(vectors["public_key"]))
    for case in vectors["positive"]:
        record = case["record"]
        validators["ApprovalRecord"].validate(record)
        request = record["request"]
        assert digest(case["inputs"]) == request["inputs_hash"]
        assert approval_digest(request) == record["action_digest"]
        message = ("pebble.approval.v1:" + record["action_digest"]).encode("utf-8")
        key.verify(bytes.fromhex(record["signature"]), message)

    negative = vectors["negative"]
    original = vectors["positive"][0]["record"]
    request = original["request"]
    assert digest(negative["mutated_inputs"]) != request["inputs_hash"]
    try:
        key.verify(
            bytes.fromhex(negative["wrong_signature"]),
            ("pebble.approval.v1:" + original["action_digest"]).encode("utf-8"),
        )
    except InvalidSignature:
        pass
    else:
        raise AssertionError("Accepted wrong signature")

    for value in [json.loads(negative["raw_revision"])["job_revision"], True]:
        try:
            approval_digest({**request, "job_revision": value})
        except ValueError:
            pass
        else:
            raise AssertionError("Accepted float or boolean revision")
    for bad in negative["invalid_ids"]:
        for field in ["job_id", "approval_id", "user_id", "workspace_id", "account_id"]:
            assert not validators["ApprovalRequest"].is_valid({**request, field: bad})
    print(f"Draft 7: {len(definitions)} definitions. {len(vectors['positive'])} input hashes, approval digests and signatures verified.")
    print("Rejected LF/CR/CRLF IDs, 2.0 and boolean revisions, altered inputs and wrong signature.")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions must be enabled")
    verify()
