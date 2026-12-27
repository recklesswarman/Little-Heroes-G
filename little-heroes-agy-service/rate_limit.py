"""
rate_limit.py
─────────────
Bounded-memory, thread-safe sliding-window rate limiter for the
Little Heroes AGY FastAPI microservice.
"""

from __future__ import annotations

from collections import OrderedDict, deque
import math
import os
import threading
import time
from collections.abc import Callable


def _parse_positive_int(env_name: str, default: int) -> int:
    raw = os.environ.get(env_name, "").strip()
    if not raw:
        return default
    try:
        val = int(raw)
        return val if val > 0 else default
    except ValueError:
        return default


def _parse_positive_float(env_name: str, default: float) -> float:
    raw = os.environ.get(env_name, "").strip()
    if not raw:
        return default
    try:
        val = float(raw)
        return val if val > 0 else default
    except ValueError:
        return default


class SlidingWindowRateLimiter:
    """In-memory sliding-window rate limiter with bounded key cardinality."""

    def __init__(
        self,
        *,
        max_requests: int = 20,
        window_seconds: float = 60.0,
        max_keys: int = 4096,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        if max_requests <= 0:
            raise ValueError("max_requests must be positive")
        if window_seconds <= 0:
            raise ValueError("window_seconds must be positive")
        if max_keys <= 0:
            raise ValueError("max_keys must be positive")
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self._clock = clock
        self._lock = threading.Lock()
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

    @classmethod
    def from_env(cls) -> SlidingWindowRateLimiter:
        return cls(
            max_requests=_parse_positive_int("AGY_RATE_LIMIT_MAX_REQUESTS", 20),
            window_seconds=_parse_positive_float("AGY_RATE_LIMIT_WINDOW_SECONDS", 60.0),
            max_keys=_parse_positive_int("AGY_RATE_LIMIT_MAX_KEYS", 4096),
        )

    def _prune_bucket(self, timestamps: deque[float], cutoff: float) -> None:
        while timestamps and timestamps[0] <= cutoff:
            timestamps.popleft()

    def _evict_if_full(self, cutoff: float) -> None:
        # First sweep up to 64 oldest-touched entries for expired buckets.
        checked = 0
        while len(self._buckets) >= self.max_keys and checked < 64:
            oldest_key, oldest_ts = next(iter(self._buckets.items()))
            self._prune_bucket(oldest_ts, cutoff)
            if not oldest_ts:
                self._buckets.popitem(last=False)
            else:
                break
            checked += 1
        # Hard bound: evict least-recently-used key(s) if still at capacity.
        while len(self._buckets) >= self.max_keys:
            self._buckets.popitem(last=False)

    def check(self, key: str) -> tuple[bool, int]:
        """Record a hit for `key` if under limit.

        Returns `(allowed, retry_after_seconds)`.
        """
        now = self._clock()
        cutoff = now - self.window_seconds
        with self._lock:
            timestamps = self._buckets.get(key)
            if timestamps is not None:
                self._prune_bucket(timestamps, cutoff)
                self._buckets.move_to_end(key)
            else:
                if len(self._buckets) >= self.max_keys:
                    self._evict_if_full(cutoff)
                timestamps = deque()
                self._buckets[key] = timestamps

            if len(timestamps) >= self.max_requests:
                oldest = timestamps[0]
                retry_after = max(1, math.ceil(self.window_seconds - (now - oldest)))
                return False, retry_after

            timestamps.append(now)
            return True, 0

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()

    def __len__(self) -> int:
        with self._lock:
            return len(self._buckets)
