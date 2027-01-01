"""Icons of channels and groups: an uploaded picture, a brand the console ships, or a few characters."""

import re
from typing import Annotated, Final

from pydantic import AfterValidator, Field

_STORED: Final = re.compile(r"data:image/png;base64,[A-Za-z0-9+/]+={0,2}|brand:[a-z0-9]{1,30}")
_MAX_LETTERS: Final = 16


def _check(icon: str) -> str:
    if len(icon) > _MAX_LETTERS and not _STORED.fullmatch(icon):
        raise ValueError("icon must be a PNG data URL, a built-in brand, or a few characters")
    return icon


Icon = Annotated[str, Field(max_length=60_000), AfterValidator(_check)]
