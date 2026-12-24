"""Apply the repo's Draft 7 definitions individually, never the root anyOf."""

import json
from pathlib import Path
from typing import Literal, get_args

from jsonschema import Draft7Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((ROOT / "packages/contracts/schema.json").read_text())
Draft7Validator.check_schema(SCHEMA)
DEFINITIONS = SCHEMA["definitions"]
STATES = tuple(DEFINITIONS["JobState"]["enum"])
FORMATS = FormatChecker(["date", "date-time", "uri", "email"])
VALIDATORS = {
    name: Draft7Validator(
        {"definitions": DEFINITIONS, "$ref": f"#/definitions/{name}"}, format_checker=FORMATS
    )
    for name in DEFINITIONS
}


class InvalidOutput(ValueError):
    """Safe to classify without exposing the offending payload."""


def validate(name: str, payload):
    if not VALIDATORS[name].is_valid(payload):
        raise InvalidOutput(name)
    return payload


Scenario = Literal["standard", "ambiguous-meeting", "revoked-gmail", "changed-intent"]
FIXTURES = {
    name: validate("Scenario", json.loads((ROOT / f"fixtures/northwind/{name}.json").read_text()))
    for name in get_args(Scenario)
}
