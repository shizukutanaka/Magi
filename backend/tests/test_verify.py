import json
from urllib.parse import urlencode

import pytest
from fastapi.testclient import TestClient

from app.divination.registry import get_engine
from app.main import app
from app.verify import main

client = TestClient(app)


def share_url(**params: str) -> str:
    return f"https://example.test/?{urlencode(params)}"


def fragment_share_url(**params: str) -> str:
    return f"http://localhost:8000/#{urlencode(params)}"


def test_cli_fragment_reading_matches_query(capsys):
    params = {"engine": "tarot", "date": "2026-01-01", "s": "fragment-reading"}
    assert main([share_url(**params), "--json"]) == 0
    query_result = json.loads(capsys.readouterr().out)
    assert main([fragment_share_url(**params), "--json"]) == 0
    fragment_result = json.loads(capsys.readouterr().out)
    assert fragment_result["seed"] == query_result["seed"]
    assert fragment_result["drawn"] == query_result["drawn"]


def test_cli_single_reading_matches_api(capsys):
    url = share_url(engine="tarot", date="2026-01-01", q="今日の問い", s="verify-single")
    exit_code = main([url, "--json"])
    cli = json.loads(capsys.readouterr().out)
    api = client.post(
        "/api/v1/readings",
        json={
            "engine_id": "tarot",
            "input": {"target_date": "2026-01-01", "question": "今日の問い"},
            "subject_key": "verify-single",
        },
    )
    assert exit_code == 0
    assert api.status_code == 200
    assert cli["seed"] == api.json()["seed"]
    assert cli["drawn"] == api.json()["drawn"]


def test_cli_daily_share_url_is_rejected(capsys):
    exit_code = main([share_url(daily="1", date="2026-01-01", s="verify-daily")])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert "engineが指定されていません" in captured.err


@pytest.mark.parametrize("engine_id", ["iching", "runes", "omikuji", "astrology", "numerology", "bazi", "mayan", "geomancy"])
def test_cli_removed_engine_share_url_is_unknown(capsys, engine_id):
    exit_code = main([fragment_share_url(engine=engine_id, date="2026-01-01", s="removed")])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert "未知の流派" in captured.err
    assert "Traceback" not in captured.err


def test_cli_default_and_explicit_tarot_spread_match(capsys):
    implicit_url = share_url(engine="tarot", date="2026-01-01", s="verify-spread")
    assert main([implicit_url, "--json"]) == 0
    implicit = json.loads(capsys.readouterr().out)
    explicit_url = share_url(
        engine="tarot",
        date="2026-01-01",
        spread="three-card",
        s="verify-spread",
    )
    assert main([explicit_url, "--json"]) == 0
    explicit = json.loads(capsys.readouterr().out)
    assert implicit["seed"] == explicit["seed"]


def test_cli_language_does_not_change_seed(capsys):
    url = share_url(engine="tarot", date="2026-01-01", s="verify-language")
    assert main([url, "--json"]) == 0
    japanese = json.loads(capsys.readouterr().out)
    assert main([url, "--lang", "en", "--json"]) == 0
    english = json.loads(capsys.readouterr().out)
    assert japanese["seed"] == english["seed"]
    assert english["engine_name"] == "Tarot"


def test_cli_language_flag_overrides_share_url(capsys):
    url = share_url(engine="tarot", date="2026-01-01", lang="ja", s="verify-language-order")
    assert main([url, "--lang", "en", "--json"]) == 0
    english = json.loads(capsys.readouterr().out)
    assert english["lang"] == "en"
    assert english["engine_name"] == "Tarot"


def test_cli_language_query_parameter(capsys):
    url = share_url(engine="tarot", date="2026-01-01", lang="en", s="verify-language-query")
    assert main([url, "--json"]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["lang"] == "en"


def test_cli_expect_seed_exit_codes(capsys):
    url = share_url(engine="tarot", date="2026-01-01", s="verify-expect")
    assert main([url, "--json"]) == 0
    expected = json.loads(capsys.readouterr().out)["seed"]
    assert main([url, "--expect-seed", expected]) == 0
    assert "一致" in capsys.readouterr().out
    assert main([url, "--expect-seed", "0" * 64]) == 1
    assert "不一致" in capsys.readouterr().out


def test_cli_missing_required_field_is_japanese_error(capsys, monkeypatch):
    monkeypatch.setattr(get_engine("tarot"), "required_fields", frozenset({"full_name"}))
    exit_code = main([share_url(engine="tarot", date="2026-01-01")])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert "必須入力が不足しています" in captured.err
    assert "Traceback" not in captured.err


def test_cli_unknown_engine_is_error(capsys):
    exit_code = main([share_url(engine="unknown", date="2026-01-01")])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert "未知の流派" in captured.err
    assert "Traceback" not in captured.err


def test_cli_overlong_engine_is_rejected_without_full_echo(capsys):
    engine = "x" * 100_000
    exit_code = main([share_url(engine=engine, date="2026-01-01")])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert "engineパラメータは64字以内" in captured.err
    assert engine not in captured.err
    assert len(captured.err) < 1000
    assert "Traceback" not in captured.err


def test_cli_overlong_subject_key_is_rejected(capsys):
    subject_key = "k" * 65
    exit_code = main([share_url(engine="tarot", date="2026-01-01", s=subject_key)])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert "sパラメータは64字以内" in captured.err
    assert "Traceback" not in captured.err


def test_cli_exactly_64_char_engine_is_unknown_not_length_error(capsys):
    engine = "x" * 64
    exit_code = main([share_url(engine=engine, date="2026-01-01")])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert f"未知の流派です: {engine}" in captured.err
    assert "64字以内" not in captured.err
    assert "Traceback" not in captured.err


def test_cli_exactly_64_char_subject_key_is_accepted(capsys):
    url = share_url(engine="tarot", date="2026-01-01", s="k" * 64)
    exit_code = main([url, "--json"])
    captured = capsys.readouterr()
    assert exit_code == 0
    assert json.loads(captured.out)["seed"]
    assert captured.err == ""


@pytest.mark.parametrize("param", ["engine", "s"])
def test_cli_lone_surrogate_share_params_are_rejected_without_traceback(capsys, param):
    params = {"engine": "tarot", "date": "2026-01-01", "s": "surrogate-probe"}
    params[param] = "\ud800"
    query = "&".join(f"{key}={value}" for key, value in params.items())
    exit_code = main([f"https://example.test/?{query}"])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert "不正なサロゲート" in captured.err
    assert "Traceback" not in captured.err


def test_cli_invalid_date_keeps_date_error(capsys):
    exit_code = main([share_url(engine="tarot", date="not-a-date", s="verify-error")])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert "共有URLの日付を解釈できません。" in captured.err
    assert "Traceback" not in captured.err


@pytest.mark.parametrize(
    ("param", "value", "expected"),
    [
        ("q", "x" * 201, "共有URLのqパラメータは200字以内である必要があります。"),
        ("q", "x" * 10_000, "共有URLのqパラメータは200字以内である必要があります。"),
        ("name", "x" * 101, "共有URLのnameパラメータは100字以内である必要があります。"),
        ("spread", "x" * 65, "共有URLのspreadパラメータは64字以内である必要があります。"),
    ],
)
def test_cli_input_length_errors_name_the_failing_share_param(capsys, param, value, expected):
    params = {"engine": "tarot", "date": "2026-01-01", "s": "verify-error", param: value}
    exit_code = main([share_url(**params)])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert expected in captured.err
    assert "共有URLの日付を解釈できません。" not in captured.err
    assert "validation error" not in captured.err
    assert "DivinationInput" not in captured.err
    assert "input_value" not in captured.err
    assert "Traceback" not in captured.err


def test_cli_unknown_spread_error_stays_distinct_from_validation_errors(capsys):
    exit_code = main([share_url(engine="tarot", date="2026-01-01", spread="not-a-spread", s="verify-error")])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert "未知のスプレッドです。" in captured.err
    assert "共有URLの日付を解釈できません。" not in captured.err
    assert "64字以内" not in captured.err
    assert "Traceback" not in captured.err


def test_cli_lone_surrogate_input_param_is_rejected_without_date_confusion(capsys):
    query = "engine=tarot&date=2026-01-01&s=surrogate-probe&q=\ud800"
    exit_code = main([f"https://example.test/?{query}"])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert "共有URLのqパラメータに不正な文字が含まれています。" in captured.err
    assert "共有URLの日付を解釈できません。" not in captured.err
    assert "validation error" not in captured.err
    assert "Traceback" not in captured.err


@pytest.mark.parametrize("param", ["q", "name", "spread"])
def test_cli_lone_surrogate_text_params_name_the_failing_share_param(capsys, param):
    query = f"engine=tarot&date=2026-01-01&s=surrogate-probe&{param}=\ud800"
    exit_code = main([f"https://example.test/?{query}"])
    captured = capsys.readouterr()
    assert exit_code == 2
    assert f"共有URLの{param}パラメータに不正な文字が含まれています。" in captured.err
    assert "共有URLの日付を解釈できません。" not in captured.err
    assert "validation error" not in captured.err
    assert "DivinationInput" not in captured.err
    assert "Traceback" not in captured.err
