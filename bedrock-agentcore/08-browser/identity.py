"""
OneX Agent - Module 08: who is asking (inbound identity).

Module 08 change: User also keeps the verified ID token (id_token). The
Browser tools (browser.py) load it into the legacy Ticket App website, which
calls the Ticket API with the ID token, so the website shows the user's own
session. Everything else is module 06, unchanged:

Module 06:

The OneX UI signs the user in to the Ticket App's Cognito user pool (client
onex-ui, authorization code + PKCE) and sends two tokens with every request:

  Authorization: Bearer <access token>
      AgentCore Runtime's JWT authorizer validates it before agent code runs
      (signature, issuer, expiry, client_id = onex-ui). The agent forwards the
      same token to AgentCore Gateway, whose JWT authorizer validates it again.
  X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token: <ID token>
      Carries the email for display and for the system prompt. The Runtime
      does NOT validate custom headers; it only forwards them (request header
      allowlist). The course code decoded this token without checking it, so
      anyone with a valid access token could claim any email.

verify() checks both tokens here, with the user pool's public keys (JWKS):
signature (RS256), issuer, expiry, token_use, client (client_id for the access
token, aud for the ID token), and that both tokens belong to the same user
(same sub). Checking the access token again costs one cached JWKS lookup and
makes the local run (no Runtime authorizer in front) just as strict.

The verified sub is the user's stable ID: it is the Memory actorId (emails
contain '@' and '.', which actorId does not allow) and the key under which
AgentCore Identity stores the user's Ticket App token.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping
from dataclasses import dataclass

import jwt

logger = logging.getLogger("onex.identity")

ID_TOKEN_HEADER = "X-Amzn-Bedrock-AgentCore-Runtime-Custom-Id-Token"
AUTHORIZATION_HEADER = "Authorization"
ALGORITHMS = ["RS256"]          # Cognito signs with RS256
LEEWAY_SECONDS = 30             # clock skew between Cognito and the microVM
JWKS_LIFESPAN_SECONDS = 3600    # Cognito rotates keys rarely; refetch at most hourly
JWKS_TIMEOUT_SECONDS = 5
MAX_TOKEN_CHARS = 16 * 1024
_JWT_RE = re.compile(r"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$")
_SUB_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


class IdentityError(Exception):
    """The request has no verified user. code is safe to return to the client."""

    def __init__(self, code: str, reason: str = ""):
        super().__init__(code)
        self.code = code
        self.reason = reason


@dataclass(frozen=True)
class User:
    sub: str           # Cognito user ID (UUID): Memory actorId, token vault key
    email: str         # from the verified ID token; '' if the pool has none
    access_token: str  # forwarded to AgentCore Gateway; never logged
    id_token: str = ""  # module 08: loaded into the Ticket App website by browser.py; never logged

    def __repr__(self) -> str:  # keep the token out of logs and tracebacks
        return f"User(sub={self.sub!r}, email={self.email!r})"


def _header(headers: Mapping[str, str] | None, name: str) -> str:
    if not headers:
        return ""
    wanted = name.lower()
    for key, value in headers.items():
        if isinstance(key, str) and key.lower() == wanted and isinstance(value, str):
            return value.strip()
    return ""


def tokens_from_headers(headers: Mapping[str, str] | None) -> tuple[str, str]:
    """(access token, ID token) from the request headers; '' when missing or malformed."""
    authorization = _header(headers, AUTHORIZATION_HEADER)
    scheme, _, access = authorization.partition(" ")
    access = access.strip() if scheme.lower() == "bearer" else ""
    id_token = _header(headers, ID_TOKEN_HEADER)

    def clean(token: str) -> str:
        return token if len(token) <= MAX_TOKEN_CHARS and _JWT_RE.match(token) else ""

    return clean(access), clean(id_token)


class TokenVerifier:
    """Verifies Cognito tokens of one user pool and one app client."""

    def __init__(self, issuer: str, client_id: str, jwks_client=None):
        self.issuer = issuer
        self.client_id = client_id
        self._jwks = jwks_client or jwt.PyJWKClient(
            f"{issuer}/.well-known/jwks.json",
            cache_keys=True,
            lifespan=JWKS_LIFESPAN_SECONDS,
            timeout=JWKS_TIMEOUT_SECONDS,
        )

    def _decode(self, token: str, kind: str, audience: str | None) -> dict:
        try:
            key = self._jwks.get_signing_key_from_jwt(token).key
            return jwt.decode(
                token,
                key,
                algorithms=ALGORITHMS,
                issuer=self.issuer,
                audience=audience,
                leeway=LEEWAY_SECONDS,
                options={"require": ["exp", "iat", "iss", "sub", "token_use"],
                         "verify_aud": audience is not None},
            )
        except jwt.ExpiredSignatureError as error:
            raise IdentityError("TOKEN_EXPIRED", f"{kind} token expired") from error
        except jwt.PyJWKClientConnectionError as error:
            raise IdentityError("IDENTITY_UNAVAILABLE", "cannot read the user pool keys") from error
        except (jwt.PyJWKClientError, jwt.InvalidTokenError) as error:
            raise IdentityError("INVALID_TOKEN", f"{kind} token: {type(error).__name__}") from error

    def verify(self, access_token: str, id_token: str) -> User:
        if not access_token:
            raise IdentityError("SIGN_IN_REQUIRED", "no bearer token")
        if not id_token:
            raise IdentityError("SIGN_IN_REQUIRED", "no ID token header")

        # Access token: Cognito puts the app client in client_id (no aud claim).
        access = self._decode(access_token, "access", audience=None)
        if access.get("token_use") != "access":
            raise IdentityError("INVALID_TOKEN", "access token: token_use is not access")
        if access.get("client_id") != self.client_id:
            raise IdentityError("INVALID_TOKEN", "access token: other app client")

        # ID token: the app client is the audience.
        claims = self._decode(id_token, "ID", audience=self.client_id)
        if claims.get("token_use") != "id":
            raise IdentityError("INVALID_TOKEN", "ID token: token_use is not id")

        sub = access.get("sub")
        if not isinstance(sub, str) or not _SUB_RE.match(sub):
            raise IdentityError("INVALID_TOKEN", "access token: sub is not a Cognito user ID")
        if claims.get("sub") != sub:
            raise IdentityError("INVALID_TOKEN", "the ID token belongs to another user")

        email = claims.get("email") if claims.get("email_verified") in (True, "true") else ""
        return User(sub=sub, email=email if isinstance(email, str) else "", access_token=access_token,
                    id_token=id_token)


def verify_request(verifier: TokenVerifier | None, headers: Mapping[str, str] | None) -> User:
    """The verified user of this request, or IdentityError."""
    if verifier is None:
        raise IdentityError("SIGN_IN_NOT_CONFIGURED", "cognito_user_pool_id/cognito_client_id not set")
    access, id_token = tokens_from_headers(headers)
    return verifier.verify(access, id_token)
