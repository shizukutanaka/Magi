"""Magi FastAPI application."""

import base64
import hashlib
import logging
import os
import re
import sys
from collections.abc import Awaitable, Callable
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.responses import Response
from starlette.types import Scope

from app.api.v1.router import router
from app.core.config import (
    ConfigError,
    get_rate_limit_per_minute,
    get_trust_proxy_headers,
    validate_environment,
)
from app.divination import engines as _engines  # noqa: F401

logger = logging.getLogger(__name__)
DEFAULT_STATIC_DIR = Path(__file__).resolve().parents[2] / "frontend"


def _configure_logging() -> None:
    root_logger = logging.getLogger()
    if root_logger.handlers:
        return

    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter("%(levelname)s:%(name)s:%(message)s"))
    root_logger.addHandler(handler)
    root_logger.setLevel(logging.INFO)


CONTENT_SECURITY_POLICY = (
    "default-src 'self'; base-uri 'none'; object-src 'none'; "
    "frame-ancestors 'none'; form-action 'self'; img-src 'self' data:; "
    "script-src 'self'; style-src 'self'; connect-src 'self'"
)
SECURITY_HEADERS: dict[str, str] = {
    "Content-Security-Policy": CONTENT_SECURITY_POLICY,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
}


def _csp_hash(source: str) -> str:
    digest = hashlib.sha256(source.encode("utf-8")).digest()
    return "'sha256-" + base64.b64encode(digest).decode("ascii") + "'"


def _inline_block(html: str, tag: str) -> str | None:
    match = re.search(rf"<{tag}(?:\s[^>]*)?>(.*?)</{tag}>", html, re.DOTALL)
    return match.group(1) if match else None


def _tarot_content_security_policy(tarot_path: Path) -> str:
    try:
        html = tarot_path.read_text(encoding="utf-8")
    except (OSError, UnicodeError):
        return CONTENT_SECURITY_POLICY
    script = _inline_block(html, "script")
    style = _inline_block(html, "style")
    if script is None or style is None:
        return CONTENT_SECURITY_POLICY
    return CONTENT_SECURITY_POLICY.replace(
        "script-src 'self'",
        f"script-src 'self' {_csp_hash(script)}",
    ).replace(
        "style-src 'self'",
        f"style-src 'self' {_csp_hash(style)}",
    )


app = FastAPI(title="Magi API", docs_url=None, redoc_url=None)
app.include_router(router, prefix="/api/v1")


def _sanitize_error_value(value: object, depth: int = 0) -> object:
    """検証エラーの detail を、応答として描画できる形に整える。

    既定のハンドラはエラー対象の入力値をそのまま detail に埋め込むため、
    ローンサロゲートを含む文字列や極端に深い入れ子が入力に混ざると、
    422 を返すはずの経路自体が符号化・再帰の失敗で 500 になってしまう。
    ここでは文字列のサロゲートを置換文字へ落とし、深さに上限を付け、
    さらに長い文字列は先頭 200 字で切り詰めてから描画する（入力値の
    反響は診断用であり、原形の保持は要らない。切り詰めのない応答は
    巨大入力を全文反響して帯域を浪費する）。
    """
    if isinstance(value, str):
        replaced = value.encode("utf-8", "replace").decode("utf-8")
        return replaced[:200] + "…" if len(replaced) > 200 else replaced
    if depth >= 10:
        return "<...>"
    if isinstance(value, dict):
        return {
            _sanitize_error_value(key, depth + 1): _sanitize_error_value(item, depth + 1) for key, item in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [_sanitize_error_value(item, depth + 1) for item in value]
    return value


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    # 先に深さ上限つきで整えてから符号化する。逆順だと、入れ子の深い
    # 入力値の反響を jsonable_encoder 自身が再帰で辿って落ちる。
    detail = jsonable_encoder(_sanitize_error_value(exc.errors()))
    return JSONResponse(status_code=422, content={"detail": detail})


@app.middleware("http")
async def add_security_headers(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    response = await call_next(request)
    for name, value in SECURITY_HEADERS.items():
        response.headers.setdefault(name, value)
    return response


class NoCacheStaticFiles(StaticFiles):
    """ETag/Last-Modified での再検証を必ず行わせる静的配信。"""

    def file_response(
        self,
        full_path: str | os.PathLike[str],
        stat_result: os.stat_result,
        scope: Scope,
        status_code: int = 200,
    ) -> Response:
        response = super().file_response(full_path, stat_result, scope, status_code)
        response.headers["Cache-Control"] = "no-cache"
        path = Path(full_path)
        if path.name == "tarot.html":
            response.headers["Content-Security-Policy"] = _tarot_content_security_policy(path)
        return response


def mount_frontend(application: FastAPI) -> None:
    configured_dir = os.getenv("MAGI_STATIC_DIR")
    configured_dir = configured_dir.strip() if configured_dir is not None else None
    if configured_dir:
        static_dir = Path(configured_dir).expanduser().resolve()
        if not static_dir.is_dir():
            raise ConfigError(f"MAGI_STATIC_DIR で指定されたディレクトリが存在しません: {static_dir}")
        will_mount = True
    else:
        static_dir = DEFAULT_STATIC_DIR
        will_mount = static_dir.is_dir()

    logger.info(
        "Magi configuration: rate_limit_per_minute=%d, trust_proxy_headers=%s, static_dir=%s (%s)",
        get_rate_limit_per_minute(),
        get_trust_proxy_headers(),
        static_dir,
        "mounted" if will_mount else "api-only",
    )
    if not will_mount:
        logger.warning(
            "フロントエンドディレクトリ %s が見つからないため、API-onlyで起動します",
            static_dir,
        )
        return

    application.mount("/", NoCacheStaticFiles(directory=static_dir, html=True), name="frontend")


@app.get("/health")
def health():
    return {"status": "ok"}


_configure_logging()
validate_environment()
mount_frontend(app)
