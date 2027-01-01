"""What users read when a request fails. Providers' own messages can name them, so only administrators see those."""

from collections.abc import Mapping, Sequence
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Final

from loom_server.upstream import Step

_UNKNOWN: Final = "APIError"
_ADVICE: Final[Mapping[str, str]] = {
    "ContextWindowExceededError": "The input is longer than this model allows.",
    "ContentPolicyViolationError": "The content filter refused this request.",
    "UnsupportedParamsError": "This model does not support one of the request's parameters.",
    "UnprocessableEntityError": "The request was refused as invalid. Check its parameters and messages.",
    "BadRequestError": "The request was refused as invalid. Check its parameters and messages.",
    "AuthenticationError": "This service is not set up correctly. Tell the administrator.",
    "PermissionDeniedError": "This service is not set up correctly. Tell the administrator.",
    "NotFoundError": "This model is not available. Tell the administrator.",
    "RateLimitError": "Too many requests right now. Try again shortly.",
    "RouterRateLimitError": "Too many requests right now. Try again shortly.",
    "Timeout": "The model took too long to answer.",
    "ServiceUnavailableError": "The model is unavailable right now. Try again shortly.",
    "InternalServerError": "The model failed to answer. Try again shortly.",
    _UNKNOWN: "The model failed to answer. Try again shortly.",
}
# These come from LiteLLM and Loom themselves, and tell users what to do about their balance, key or request.
_OWN: Final = frozenset({"BudgetExceededError", "HTTPException", "ProxyException"})


@dataclass(slots=True)
class Told:
    """What the caller of one request should read instead of the error's own message."""

    message: str | None = None


_told: Final[ContextVar[Told | None]] = ContextVar("loom_told", default=None)


def listen() -> Told:
    """Tasks started for the request copy the variable, and so share this object."""
    told: Final = Told()
    _told.set(told)
    return told


def tell(kind: str, steps: Sequence[Step]) -> None:
    told: Final = _told.get()
    if told is not None:
        told.message = None if is_own(kind) else advice(kind, steps)


def kind_of(error: type[BaseException]) -> str:
    """The closest kind users may read. A class of its own can carry a provider's name."""
    names: Final = (base.__name__ for base in error.__mro__)
    return next((name for name in names if name in _ADVICE or name in _OWN), _UNKNOWN)


def known_kind(name: str | None) -> str:
    """For logged errors, of which only the name is left."""
    return name if name in _ADVICE or name in _OWN else _UNKNOWN


def is_own(kind: str) -> bool:
    return kind in _OWN


def advice(kind: str, steps: Sequence[Step]) -> str:
    """Names each group once per outcome, because several of its channels can fail alike."""
    tried: Final = dict.fromkeys(
        f"{step.name} ({step.code or step.kind if step.result == 'failed' else 'not tried'})"
        for step in steps
        if step.name is not None and step.result != "answered"
    )
    return f"{_ADVICE[kind]} Groups: {', '.join(tried)}" if tried else _ADVICE[kind]
