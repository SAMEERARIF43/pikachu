"""Small deterministic rules for the fictional account. No natural-language routing."""

from datetime import datetime

from .contracts import FIXTURES, InvalidOutput
from .db import Job


def candidates(job: Job) -> list[str]:
    fixture = FIXTURES[job.scenario]
    account = fixture["account"]
    domain = account.split("@")[1]
    now = datetime.fromisoformat(fixture["now_utc"])
    external = [
        (datetime.fromisoformat(m["starts_at_utc"]), m["event_id"])
        for m in fixture["calendar"]
        if account in m["participants"] and m["organizer"].split("@")[1] != domain
    ]
    earliest = min((at for at, _ in external if at > now), default=None)
    return [key for at, key in external if at == earliest]


def meeting(job: Job):
    for item in FIXTURES[job.scenario]["calendar"]:
        if item["event_id"] == job.meeting_id:
            return item
    raise InvalidOutput("Unknown meeting")


def add_facts(brief: dict):
    """Recognize only the two scripted exchanges. Fail closed on changed excerpts."""
    calendar, *mail = brief["evidence"]
    latest = mail[-1]["source_id"]
    excerpts = [m["excerpt"] for m in mail]
    target = brief["meeting"]
    if (
        target["organizer"] == "alex.chen@northwind.example"
        and excerpts
        == [
            "I will deliver the Northwind prototypes on Friday, June 12.",
            "Correction for Northwind. I will deliver the prototypes on Monday, June 15 instead of Friday, June 12.",
        ]
        and mail[0]["timestamp_utc"] < mail[1]["timestamp_utc"]
    ):
        owner, deliverable, due = "Alex Chen", "Northwind prototypes", "2026-06-15"
        decision = "Delivery moved from Friday, June 12 to Monday, June 15."
        question = "Is Monday’s delivery still on track?"
        body = "Hi Alex, can we confirm the revised Monday delivery at our review?"
    elif target["organizer"] == "alex.lee@alpine.example" and excerpts == [
        "I will bring Alpine packaging samples to our Friday review on June 12."
    ]:
        owner, deliverable, due = "Alex Lee", "Alpine packaging samples", "2026-06-12"
        decision = "Alex Lee will bring packaging samples on Friday."
        question = "Which packaging samples should we review?"
        body = "Hi Alex, shall we review your packaging samples on Friday?"
    else:
        raise InvalidOutput("Unverified message")
    brief["last_decision"] = {"statement": decision, "source_ids": [m["source_id"] for m in mail]}
    brief["commitments"] = [
        {"owner": owner, "deliverable": deliverable, "due_date": due, "source_ids": [latest]}
    ]
    brief["suggested_agenda"] = [question]
    brief["draft"] = {
        "job_id": brief["job_id"],
        "revision": brief["revision"],
        "kind": "private",
        "recipient": target["organizer"],
        "subject": target["title"] + " agenda",
        "body": body,
        "source_ids": [calendar["source_id"], latest],
    }
