"""Offline share-URL verification CLI."""

import argparse
import json
import sys
from datetime import date
from urllib.parse import parse_qs, urlparse

from pydantic import ValidationError

from app.divination.base import DivinationInput, Reading, reject_lone_surrogates
from app.divination.registry import UnknownEngineError
from app.divination.service import (
    MissingFieldsError,
    UnknownSpreadError,
    cast_reading,
)
from app.i18n import resolve_lang


def _query_values(share_url: str) -> dict[str, str]:
    parsed = urlparse(share_url)
    query = parsed.fragment or parsed.query
    if not query and "=" in parsed.path:
        query = parsed.path.lstrip("?")
    return {key: values[0] for key, values in parse_qs(query, keep_blank_values=True).items()}


MAX_SHARE_PARAM_LENGTH = 64


def _validate_share_text(value: str, param: str) -> str:
    if len(value) > MAX_SHARE_PARAM_LENGTH:
        raise ValueError(f"共有URLの{param}パラメータは64字以内である必要があります。")
    return reject_lone_surrogates(value)


_SHARE_PARAMS = {
    "target_date": "date",
    "question": "q",
    "birth_date": "birth",
    "full_name": "name",
    "options": "spread",
}


def _parse_share_date(value: str) -> date:
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("共有URLの日付を解釈できません。") from exc


def _share_validation_message(exc: ValidationError) -> str:
    messages = []
    for error in exc.errors(include_url=False, include_context=True):
        location = error.get("loc") or ()
        param = _SHARE_PARAMS.get(str(location[0]) if location else "")
        if param is None:
            messages.append("共有URLの入力が不正です。")
            continue

        error_type = error.get("type")
        if error_type == "string_too_long":
            max_length = (error.get("ctx") or {}).get("max_length")
            if max_length is None:
                messages.append(f"共有URLの{param}パラメータが長すぎます。")
            else:
                messages.append(f"共有URLの{param}パラメータは{max_length}字以内である必要があります。")
        elif error_type == "missing":
            messages.append(f"共有URLに必要な{param}パラメータがありません。")
        elif error_type in {"greater_than", "greater_than_equal", "less_than", "less_than_equal", "multiple_of"}:
            messages.append(f"共有URLの{param}パラメータが許可された範囲外です。")
        elif error_type in {"string_unicode", "value_error"}:
            messages.append(f"共有URLの{param}パラメータに不正な文字が含まれています。")
        else:
            messages.append(f"共有URLの{param}パラメータが不正です。")
    return " / ".join(dict.fromkeys(messages)) or "共有URLの入力が不正です。"


def _input_from_query(params: dict[str, str]) -> DivinationInput:
    target_date = _parse_share_date(params.get("date") or date.today().isoformat())
    birth_date = _parse_share_date(params["birth"]) if params.get("birth") else None
    options = {"spread": params["spread"]} if params.get("spread") else {}
    try:
        return DivinationInput(
            target_date=target_date,
            question=params.get("q") or None,
            birth_date=birth_date,
            full_name=params.get("name") or None,
            options=options,
        )
    except ValidationError as exc:
        raise ValueError(_share_validation_message(exc)) from exc


def _print_reading(reading: Reading) -> None:
    print(f"流派: {reading.engine_name}（{reading.tradition}）")
    print(f"シード: {reading.seed}")
    print("象徴:")
    for symbol in reading.drawn:
        reversed_marker = "（逆位置）" if symbol.reversed else ""
        print(f"  {symbol.key} / {symbol.name} / {symbol.position}{reversed_marker}")
    print(f"要約: {reading.summary}")
    if reading.score is not None:
        print(f"スコア: {reading.score}")


def _print_json(reading: Reading) -> None:
    print(json.dumps(reading.model_dump(mode="json"), ensure_ascii=False))


def _print_seed_check(expected: str, reading: Reading, as_json: bool) -> bool:
    matched = reading.seed == expected
    message = f"シード: {'一致' if matched else '不一致'}（期待値: {expected}）"
    print(message, file=sys.stderr if as_json else sys.stdout)
    return matched


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Magiの共有URLをオフラインで検証します。")
    parser.add_argument("share_url", help="Magiの共有URLまたはクエリ文字列")
    parser.add_argument("--expect-seed", dest="expected_seed")
    parser.add_argument("--lang", choices=("ja", "en"))
    parser.add_argument("--json", action="store_true", dest="as_json")
    args = parser.parse_args(argv)

    try:
        params = _query_values(args.share_url)
        inp = _input_from_query(params)
        subject_key = params.get("s") or "anonymous"
        lang = resolve_lang(args.lang or params.get("lang"), None)
        engine_id = params.get("engine")
        if not engine_id:
            raise ValueError("共有URLにengineが指定されていません。")
        engine_id = _validate_share_text(engine_id, "engine")
        subject_key = _validate_share_text(subject_key, "s")
        reading = cast_reading(engine_id, inp, subject_key, lang)
    except UnknownEngineError:
        print(f"未知の流派です: {params.get('engine', '')}", file=sys.stderr)
        return 2
    except MissingFieldsError as exc:
        labels = {
            "birth_date": "生年月日",
            "full_name": "氏名",
            "question": "問い",
        }
        print(f"必須入力が不足しています: {', '.join(labels.get(field, field) for field in exc.fields)}", file=sys.stderr)
        return 2
    except UnknownSpreadError:
        print("未知のスプレッドです。", file=sys.stderr)
        return 2
    except ValidationError as exc:
        print(_share_validation_message(exc), file=sys.stderr)
        return 2
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 2

    if args.as_json:
        _print_json(reading)
    else:
        _print_reading(reading)
    if args.expected_seed is not None and not _print_seed_check(args.expected_seed, reading, args.as_json):
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
