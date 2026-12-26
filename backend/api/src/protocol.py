"""HTTP-only shapes. The wire jobs and events are governed by contracts.py."""

from dataclasses import dataclass
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .contracts import Scenario


@dataclass(frozen=True)
class Owner:
    user_id: str
    workspace_id: str


class Problem(Exception):
    def __init__(self, status: int, message: str, recovery: str, *, reason=None):
        super().__init__(message)
        self.reason = reason
        self.status = status
        self.message = message
        self.recovery = recovery


def conflict() -> Problem:
    return Problem(409, "Job version, state or key conflict.", "Reload the job before retrying.")


def unavailable() -> Problem:
    return Problem(404, "Resource unavailable.", "Refresh your history.")


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


Key = Annotated[str, Field(pattern=r"^[A-Za-z0-9._:-]{1,128}$")]


class Options(Input):
    scenario: Scenario = "standard"


class Submit(Input):
    request_key: Key
    scenario: Scenario = "standard"
    intent: Literal["meeting_brief"] = "meeting_brief"
    text: str | None = Field(default=None, min_length=1, max_length=2000)
    connection: Literal["northwind", "google"] | None = None

    @model_validator(mode="before")
    @classmethod
    def normalize_options(cls, data):
        if not isinstance(data, dict) or "options" not in data:
            return data
        values = data.copy()
        options = Options.model_validate(values.pop("options"))
        if "scenario" in options.model_fields_set:
            if "scenario" in values:
                raise ValueError("Specify scenario once")
            values["scenario"] = options.scenario
        return values


class Command(Input):
    command_key: Key
    expected_version: int = Field(ge=1, le=9007199254740991)
    command: Literal["pause", "resume", "stop", "clarify", "change", "retry", "calendar_only"]
    meeting_id: Literal["northwind", "alpine", "alpine-tuesday"] | None = None

    @model_validator(mode="after")
    def check_target(self) -> Self:
        if self.command in ("clarify", "change"):
            if self.meeting_id is None:
                raise ValueError("Missing meeting")
        elif self.meeting_id is not None:
            raise ValueError("Unexpected meeting")
        return self
