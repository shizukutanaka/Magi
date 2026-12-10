"""Shared models and protocol for divination engines."""

from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Annotated, Protocol

from pydantic import BaseModel, Field, field_validator

from app.i18n import Lang

if TYPE_CHECKING:
    from app.divination.seed import SeededRandom

DISCLAIMER = "本鑑定はエンターテインメントおよび内省の補助を目的とし、医療・法律・投資の助言ではありません。"


OptionText = Annotated[str, Field(max_length=64)]


def reject_lone_surrogates(value: str) -> str:
    """ローンサロゲートを含む文字列を入力の境界で弾く。

    JSON の \\uXXXX エスケープで届くローンサロゲートは、Python の str と
    しては保持できても UTF-8 に符号化できない。境界で弾かないと、シード
    生成（build_seed の encode）やエラー応答の描画で初めて爆発し、理由の
    ない 500 になる。妥当な astral 文字（絵文字等）は単一のコードポイント
    であり、サロゲート範囲には入らないため影響しない。
    """
    if any("\ud800" <= char <= "\udfff" for char in value):
        raise ValueError("文字列に不正なサロゲートが含まれています。")
    return value


class DivinationInput(BaseModel):
    target_date: date
    question: str | None = Field(default=None, max_length=200)
    birth_date: date | None = None
    full_name: str | None = Field(default=None, max_length=100)
    options: dict[OptionText, OptionText] = Field(default_factory=dict)

    @field_validator("question", "full_name")
    @classmethod
    def _reject_surrogate_text(cls, value: str | None) -> str | None:
        return None if value is None else reject_lone_surrogates(value)


class DrawnSymbol(BaseModel):
    key: str
    name: str
    position: str
    reversed: bool = False


class ReadingSection(BaseModel):
    title: str
    body: str


class LuckyItems(BaseModel):
    color: str
    number: int
    direction: str
    item: str


class Reading(BaseModel):
    engine_id: str
    engine_name: str
    tradition: str
    seed: str
    drawn: list[DrawnSymbol]
    summary: str
    sections: list[ReadingSection]
    score: int | None
    lucky: LuckyItems | None
    generated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    disclaimer: str = DISCLAIMER
    lang: str = "ja"
    interpretation_lang: str = "ja"


class DivinationEngine(Protocol):
    id: str
    name: str
    required_fields: frozenset[str]
    default_options: dict[str, str]

    def cast(self, inp: DivinationInput, rng: "SeededRandom", lang: Lang = "ja") -> Reading:
        """Return a deterministic reading for the supplied seeded random source."""
