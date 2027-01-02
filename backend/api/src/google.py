"""Bounded Google OAuth and read-only data access, with injectable HTTP transport."""

import asyncio
import logging
import os
import re
from dataclasses import dataclass, field
from urllib.parse import quote

import httpx
from cryptography.fernet import Fernet, InvalidToken

from .limits import provider_deadline, remaining, reserve_provider

SCOPES = {
    "calendar": "https://www.googleapis.com/auth/calendar.events.readonly",
    "gmail": "https://www.googleapis.com/auth/gmail.readonly",
}
CALLBACK = "http://127.0.0.1:8000/v1/connections/callback"
AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN = "https://oauth2.googleapis.com/token"
CALENDAR = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me"
EMAIL = re.compile(r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$")


class ProviderLogFilter(logging.Filter):
    def filter(self, record):
        # httpx's request summary includes the full URL and query string.
        return not any(
            host in record.getMessage()
            for host in ("googleapis.com", "accounts.google.com", "/v1/connections/callback")
        )


logging.getLogger("httpx").addFilter(ProviderLogFilter())
logging.getLogger("httpx2").addFilter(ProviderLogFilter())
logging.getLogger("httpcore").setLevel(logging.WARNING)


class GoogleUnavailable(Exception):
    pass


class GrantRevoked(GoogleUnavailable):
    pass


@dataclass(frozen=True)
class GoogleConfig:
    client_id: str
    secret: str = field(repr=False)
    cipher: Fernet = field(repr=False)

    @classmethod
    def from_env(cls):
        client = os.getenv("GOOGLE_CLIENT_ID", "")
        secret = os.getenv("GOOGLE_CLIENT_SECRET", "")
        redirect = os.getenv("GOOGLE_REDIRECT_URI", "")
        key = os.getenv("PEBBLE_GOOGLE_TOKEN_KEY", "")
        if not (
            re.fullmatch(r"[a-z0-9][a-z0-9-]*\.apps\.googleusercontent\.com", client)
            and re.fullmatch(r"[A-Za-z0-9_-]+", secret)
            and not secret.startswith("REPLACE_WITH_")
            and redirect == CALLBACK
        ):
            return None
        try:
            return cls(client, secret, Fernet(key.encode()))
        except (TypeError, ValueError):
            return None

    def seal(self, value):
        return self.cipher.encrypt(value.encode()).decode()

    def open(self, value):
        try:
            return self.cipher.decrypt(value.encode()).decode()
        except (InvalidToken, UnicodeError):
            raise GoogleUnavailable from None


class GoogleReader:
    def __init__(self, config: GoogleConfig, transport=None):
        self.config = config
        self.transport = transport

    def _call(self, url, *, params=None, access=None, form=None):
        async def request(deadline):
            async with (
                asyncio.timeout(remaining(deadline)),
                httpx.AsyncClient(
                    trust_env=False, follow_redirects=False, transport=self.transport
                ) as client,
            ):
                headers = {"Authorization": f"Bearer {access}"} if access else {}
                method = "POST" if form is not None else "GET"
                # Client setup can outlast the job or a concurrent Stop.
                with reserve_provider(expires_at=deadline) as timeout:
                    async with client.stream(
                        method, url, data=form, params=params, headers=headers, timeout=timeout
                    ) as response:
                        content = bytearray()
                        async for data in response.aiter_bytes():
                            content.extend(data)
                            if len(content) > 2 * 1024 * 1024:
                                raise GoogleUnavailable
                        return httpx.Response(
                            response.status_code, content=bytes(content), request=response.request
                        )

        try:
            deadline = provider_deadline()
            response = asyncio.run(request(deadline))
            remaining(deadline)
            if response.status_code == 401:
                raise GrantRevoked
            if response.status_code == 403:
                error = response.json().get("error", {})
                if isinstance(error, dict) and any(
                    isinstance(item, dict)
                    and item.get("reason") in ("insufficientPermissions", "authError")
                    for item in error.get("errors", [])
                ):
                    raise GrantRevoked
            if (
                url == TOKEN
                and response.status_code == 400
                and response.json().get("error") == "invalid_grant"
            ):
                raise GrantRevoked
            response.raise_for_status()
            data = response.json()
            if not isinstance(data, dict):
                raise GoogleUnavailable
            return data
        except (httpx.TimeoutException, TimeoutError):
            raise TimeoutError from None
        except (httpx.HTTPError, ValueError, AttributeError, TypeError):
            # Provider URLs, bodies and credentials must never reach logs or responses.
            raise GoogleUnavailable from None

    def _token(self, params, service, *, rotation=False):
        result = self._call(
            TOKEN,
            form={
                **params,
                "client_id": self.config.client_id,
                "client_secret": self.config.secret,
            },
        )
        scope = result.get("scope")
        if (scope is not None or not rotation) and scope != SCOPES[service]:
            raise GrantRevoked
        access = result.get("access_token")
        refresh = result.get("refresh_token")
        if not isinstance(access, str) or not access or (rotation and refresh is not None):
            # Google refresh normally retains the existing refresh credential.
            raise GoogleUnavailable
        return access, refresh

    def exchange(self, service, code, verifier, expected_account):
        access, refresh = self._token(
            {
                "grant_type": "authorization_code",
                "redirect_uri": CALLBACK,
                "code": code,
                "code_verifier": verifier,
            },
            service,
        )
        if service == "gmail":
            account = self._call(GMAIL + "/profile", access=access).get("emailAddress")
        else:
            # Google supplies organizer.self for the calendar on which the event
            # copy appears. Read that structured identity on the owner's primary
            # calendar without requesting an additional profile permission.
            primary = self._call(
                CALENDAR,
                access=access,
                params={"maxResults": 250, "fields": "accessRole,items(organizer(email,self))"},
            )
            identities = {
                organizer["email"].casefold()
                for event in primary.get("items", [])[:250]
                if isinstance(event, dict)
                and isinstance(organizer := event.get("organizer"), dict)
                and organizer.get("self") is True
                and isinstance(organizer.get("email"), str)
            }
            if primary.get("accessRole") != "owner" or identities != {expected_account}:
                raise GoogleUnavailable
            account = expected_account
        if (
            not isinstance(account, str)
            or account.casefold() != expected_account
            or not isinstance(refresh, str)
            or not refresh
        ):
            raise GoogleUnavailable
        return self.config.seal(refresh)

    def access(self, service, encrypted_refresh):
        token, _ = self._token(
            {
                "grant_type": "refresh_token",
                "refresh_token": self.config.open(encrypted_refresh),
            },
            service,
            rotation=True,
        )
        return token

    def events(self, access, start, end):
        result = self._call(
            CALENDAR,
            access=access,
            params={
                "singleEvents": "true",
                "orderBy": "startTime",
                "timeMin": start,
                "timeMax": end,
                "maxResults": 25,
                "fields": "items(id,start,organizer(email),attendees(email))",
            },
        )
        return result.get("items", [])[:25]

    def threads(self, access, organizer, after, before, authorize):
        result = self._call(
            GMAIL + "/threads",
            access=access,
            params={
                "q": f"from:{organizer} after:{after} before:{before}",
                "maxResults": 5,
                "fields": "threads(id)",
            },
        )
        for item in result.get("threads", [])[:5]:
            thread_id = item.get("id", "")
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", thread_id):
                continue
            authorize()
            thread = self._call(
                GMAIL + "/threads/" + quote(thread_id, safe=""),
                access=access,
                params={
                    "format": "metadata",
                    "metadataHeaders": "From",
                    "fields": "id,messages(id,internalDate,payload(headers))",
                },
            )
            if thread.get("id") != thread_id:
                raise GoogleUnavailable
            yield thread
