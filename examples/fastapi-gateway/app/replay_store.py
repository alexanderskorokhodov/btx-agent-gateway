from __future__ import annotations

from threading import Lock
from time import monotonic


class InMemoryReplayStore:
    """Process-local replay protection placeholder.

    Use Redis, a database, or another shared store before running multiple API
    workers or instances.
    """

    def __init__(self) -> None:
        self._items: dict[str, float] = {}
        self._lock = Lock()

    def has(self, key: str) -> bool:
        with self._lock:
            self._prune_expired()
            return key in self._items

    def mark_seen(self, key: str, *, ttl_seconds: int) -> bool:
        expires_at = monotonic() + max(ttl_seconds, 1)

        with self._lock:
            self._prune_expired()
            if key in self._items:
                return False

            self._items[key] = expires_at
            return True

    def _prune_expired(self) -> None:
        now = monotonic()
        expired_keys = [key for key, expires_at in self._items.items() if expires_at <= now]

        for key in expired_keys:
            self._items.pop(key, None)
