import base64
import hashlib
import re
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import CONTENT_SECURITY_POLICY, app

client = TestClient(app)
FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"


def assert_security_headers(response):
    assert response.headers["content-security-policy"] == CONTENT_SECURITY_POLICY
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "no-referrer"


def test_static_response_has_security_headers():
    response = client.get("/")
    assert response.status_code == 200
    assert_security_headers(response)
    assert response.headers["cache-control"] == "no-cache"


def test_json_api_response_has_security_headers():
    response = client.get("/api/v1/systems?lang=ja")
    assert response.status_code == 200
    assert_security_headers(response)


def test_error_response_has_security_headers():
    response = client.post("/api/v1/readings", json={})
    assert response.status_code == 422
    assert_security_headers(response)


def test_interactive_docs_are_disabled_but_openapi_remains_available():
    assert client.get("/docs").status_code == 404
    assert client.get("/redoc").status_code == 404
    assert client.get("/openapi.json").status_code == 200


def test_content_security_policy_does_not_allow_arbitrary_inline_code():
    assert "'unsafe-inline'" not in CONTENT_SECURITY_POLICY
    assert "'unsafe-eval'" not in CONTENT_SECURITY_POLICY


def _csp_hash(source: str) -> str:
    digest = hashlib.sha256(source.encode("utf-8")).digest()
    return "'sha256-" + base64.b64encode(digest).decode("ascii") + "'"


def _inline_block(html: str, tag: str) -> str:
    match = re.search(rf"<{tag}>(.*?)</{tag}>", html, re.DOTALL)
    assert match is not None
    return match.group(1)


def test_tarot_page_csp_permits_exact_inline_blocks_by_hash():
    html = (FRONTEND_DIR / "tarot.html").read_text(encoding="utf-8")
    response = client.get("/tarot.html")
    assert response.status_code == 200
    csp = response.headers["content-security-policy"]
    assert _csp_hash(_inline_block(html, "script")) in csp
    assert _csp_hash(_inline_block(html, "style")) in csp
    assert "'unsafe-inline'" not in csp


def test_tarot_page_avoids_inline_style_attributes():
    html = (FRONTEND_DIR / "tarot.html").read_text(encoding="utf-8")
    assert "style=" not in html
