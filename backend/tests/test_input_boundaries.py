"""入力境界の回帰テスト: 壊れた文字列が理由のない 500 にならないこと。

JSON の \\uXXXX エスケープで届くローンサロゲートは UTF-8 に符号化
できず、かつては (a) シード生成の encode、(b) 未知 engine の 404
detail の埋め込み、(c) 検証エラー応答そのものの描画、の3経路で
500 を引き起こしていた。契約（README）は不正な入力に 422 を返す
ことであり、ここでは全経路が 422 に倒れることを固定する。
"""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app, raise_server_exceptions=False)


def _post_raw(payload: str):
    return client.post(
        "/api/v1/readings",
        content=payload.encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )


SURROGATE_PAYLOADS = {
    "question": '{"engine_id":"tarot","input":{"target_date":"2026-12-10","question":"\\ud800abc"},"subject_key":"probe"}',
    "full_name": '{"engine_id":"tarot","input":{"target_date":"2026-12-10","full_name":"\\udcff"},"subject_key":"probe"}',
    "subject_key": '{"engine_id":"tarot","input":{"target_date":"2026-12-10"},"subject_key":"\\ud800"}',
    "engine_id": '{"engine_id":"\\ud800","input":{"target_date":"2026-12-10"},"subject_key":"probe"}',
    "options_value": '{"engine_id":"tarot","input":{"target_date":"2026-12-10","options":{"spread":"one-card","x":"\\ud800"}},"subject_key":"probe"}',
    "options_key": '{"engine_id":"tarot","input":{"target_date":"2026-12-10","options":{"\\ud800":"v","spread":"one-card"}},"subject_key":"probe"}',
    "target_date": '{"engine_id":"tarot","input":{"target_date":"\\ud800"},"subject_key":"probe"}',
    "birth_date": '{"engine_id":"tarot","input":{"target_date":"2026-12-10","birth_date":"\\ud800"},"subject_key":"probe"}',
}


def test_lone_surrogates_are_rejected_with_422_not_500():
    for field, payload in SURROGATE_PAYLOADS.items():
        response = _post_raw(payload)
        assert response.status_code == 422, f"{field}: got {response.status_code}"


def test_deeply_nested_input_is_rejected_with_422_not_500():
    depth = 3000
    nested = "[" * depth + "]" * depth
    payload = (
        '{"engine_id":"tarot","input":{"target_date":"2026-12-10",'
        f'"options":{{"spread":{nested}}}}},"subject_key":"probe"}}'
    )
    response = _post_raw(payload)
    assert response.status_code == 422


def test_validation_error_detail_keeps_its_shape():
    response = client.post(
        "/api/v1/readings",
        json={
            "engine_id": "tarot",
            "input": {"target_date": "2026-12-10", "question": "あ" * 201},
        },
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert isinstance(detail, list)
    assert detail[0]["loc"] == ["body", "input", "question"]


def test_engine_id_over_64_chars_is_rejected_with_422():
    # engine_id は未知の場合に 404 detail へ全文反響されるため、
    # 他のテキスト入力（question 200 / full_name 100 / options 64）と
    # 揃えて上限を設ける。境界は subject_key と同じ 64 字。
    response = client.post(
        "/api/v1/readings",
        json={
            "engine_id": "x" * 65,
            "input": {"target_date": "2026-12-10"},
            "subject_key": "probe",
        },
    )
    assert response.status_code == 422


def test_engine_id_exactly_64_chars_is_still_404_with_echo():
    engine_id = "x" * 64
    response = client.post(
        "/api/v1/readings",
        json={
            "engine_id": engine_id,
            "input": {"target_date": "2026-12-10"},
            "subject_key": "probe",
        },
    )
    assert response.status_code == 404
    assert response.json()["detail"] == f"Unknown engine: {engine_id}"


def test_huge_question_echo_is_truncated_in_422_body():
    # 422 detail は不正入力をそのまま反響するため、上限付きフィールドでも
    # 巨大な値は応答を膨らませていた。反響は先頭 200 字＋マーカーに
    # 切り詰められ、応答全体が小さく保たれることを固定する。
    response = client.post(
        "/api/v1/readings",
        json={
            "engine_id": "tarot",
            "input": {"target_date": "2026-12-10", "question": "あ" * 100_000},
            "subject_key": "probe",
        },
    )
    assert response.status_code == 422
    assert len(response.content) < 1000


def test_huge_engine_id_echo_is_truncated_in_422_body():
    response = client.post(
        "/api/v1/readings",
        json={
            "engine_id": "x" * 100_000,
            "input": {"target_date": "2026-12-10"},
            "subject_key": "probe",
        },
    )
    assert response.status_code == 422
    assert len(response.content) < 1000


def test_short_invalid_input_echo_is_not_truncated():
    # 200 字以下の反響は従来どおり全文を保つ。subject_key の上限 64 字を
    # 1 字だけ超える値で、切り詰めが正当範囲の近傍へ侵さないことを固定する。
    subject_key = "k" * 65
    response = client.post(
        "/api/v1/readings",
        json={
            "engine_id": "tarot",
            "input": {"target_date": "2026-12-10"},
            "subject_key": subject_key,
        },
    )
    assert response.status_code == 422
    inputs = [e.get("input") for e in response.json()["detail"]]
    assert subject_key in inputs


def test_tarot_reading_still_succeeds():
    response = client.post(
        "/api/v1/readings",
        json={
            "engine_id": "tarot",
            "input": {"target_date": "2026-12-10"},
            "subject_key": "probe",
        },
    )
    assert response.status_code == 200
    assert "seed" in response.json()


def test_astral_plane_question_is_valid_and_deterministic():
    payload = {
        "engine_id": "tarot",
        "input": {"target_date": "2026-12-10", "question": "🔮 今年の運勢は？"},
        "subject_key": "probe",
    }
    first = client.post("/api/v1/readings", json=payload)
    second = client.post("/api/v1/readings", json=payload)
    assert first.status_code == 200
    assert first.json()["seed"] == second.json()["seed"]
