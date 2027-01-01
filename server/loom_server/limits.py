"""Slows down visitors who call open routes in bulk. Counted per worker process."""

from collections import deque
from typing import Final


class Limit:
    def __init__(self, times: int, seconds: float) -> None:
        self._times: Final = times
        self._seconds: Final = seconds
        self._recent: Final[dict[str, deque[float]]] = {}

    def allows(self, who: str, now: float) -> bool:
        for known in [known for known, times in self._recent.items() if times[-1] <= now - self._seconds]:
            del self._recent[known]
        times: Final = self._recent.setdefault(who, deque(maxlen=self._times))
        if len(times) == self._times and times[0] > now - self._seconds:
            return False
        times.append(now)
        return True
