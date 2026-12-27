"""Small in-memory fixed-window rate limiter for abuse prevention."""

import math
import time
from collections import OrderedDict
from collections.abc import Callable
from ipaddress import ip_address
from threading import Lock

from fastapi import HTTPException, Request

from app.core.config import get_rate_limit_per_minute, get_trust_proxy_headers
from app.i18n import resolve_lang, t


class RateLimitExceeded(Exception):  # noqa: N818
    def __init__(self, retry_after: int):
        self.retry_after = retry_after
        super().__init__(f"rate limit exceeded; retry after {retry_after} seconds")


class RateLimiter:
    def __init__(
        self,
        limit: int,
        window_seconds: int,
        clock: Callable[[], float] = time.monotonic,
        *,
        max_keys: int = 10_000,
    ):
        if max_keys < 1:
            raise ValueError("max_keys must be positive")
        self.limit = limit
        self.window_seconds = window_seconds
        self.clock = clock
        self.max_keys = max_keys
        self._windows: OrderedDict[str, tuple[float, int]] = OrderedDict()
        self._lock = Lock()

    def check(self, key: str) -> None:
        if self.limit <= 0:
            return
        with self._lock:
            # 固定窓の開始順を保つため、ロック内で時刻を読み、更新時は並べ替えない。
            now = self.clock()
            while self._windows:
                oldest_start, _ = next(iter(self._windows.values()))
                remaining = self.window_seconds - (now - oldest_start)
                if remaining <= 0:
                    self._windows.popitem(last=False)
                    continue
                # 有効な窓を追い出すと、その IP の制限をリセットできてしまう。
                if len(self._windows) >= self.max_keys and key not in self._windows:
                    raise RateLimitExceeded(retry_after=math.ceil(remaining))
                break

            started_at, count = self._windows.get(key, (now, 0))
            if count >= self.limit:
                retry_after = max(1, math.ceil(self.window_seconds - (now - started_at)))
                raise RateLimitExceeded(retry_after=retry_after)
            self._windows[key] = (started_at, count + 1)


rate_limiter = RateLimiter(limit=get_rate_limit_per_minute(), window_seconds=60)


def _client_key(request: Request) -> str:
    peer = request.client.host if request.client else "unknown"
    if not get_trust_proxy_headers():
        return peer

    # 信頼するのは直前のプロキシが最後に追加した IP だけ。重複ヘッダーも順序を保つ。
    forwarded = request.headers.getlist("x-forwarded-for")
    if not forwarded:
        return peer
    candidate = forwarded[-1].rpartition(",")[2].strip()
    if "%" in candidate:  # IPv6 の任意のゾーン ID をキーに含めない。
        return peer
    try:
        return str(ip_address(candidate))
    except ValueError:
        return peer


def rate_limit(request: Request) -> None:
    try:
        rate_limiter.check(_client_key(request))
    except RateLimitExceeded as exc:
        lang = resolve_lang(None, request.headers.get("accept-language"))
        raise HTTPException(
            status_code=429,
            detail=t(lang, "error.rate_limited"),
            headers={"Retry-After": str(exc.retry_after)},
        ) from exc
