# Magi 機能地図（FEATURE-MAP）

この文書は、曖昧なバグ報告を受けたエージェントが自力で該当機能へ辿り、再現できるようにするための地図である。
記載は 2026-12-05 にこの worktree の現行コードを読み、FastAPI TestClient と Node の小さな実行で実測した値に基づく。desktop 節は 2026-12-19 に現行コードの静的確認と desktop の Node テストへ合わせて更新した。コードに存在しない機能は現行機能として載せていない。

**現行の約束（地図の前提）**

- Magi はタロット専用である。公開レジストリにある占術エンジンは `tarot` だけであり、易経・ルーン・おみくじ・西洋占星術・数秘術・干支／四柱推命・マヤ暦ツォルキン・ジオマンシーは現行機能ではない。
- タロットのシード再現性は不変の約束である。同じ `subject_key`・占術ID・対象日・正規化後の問い・生年月日・氏名・canonicalized options なら、同じシードから同じ抽選を行う。表示言語も同じならレスポンス本文も同じになり、`generated_at` だけは実行時刻なので再現対象外である。
- 正規の配布形態は、Python バックエンドを同梱した単体デスクトップアプリである。self-host（GHCR の公開イメージ＋`docker-compose.yml`）は従来の配布形態として残る。
- サーバは鑑定入力を保存しない。履歴はブラウザの localStorage にだけある。ただしレートリミット用のカウンタはプロセス内メモリに保持される。

**見方**

- 「到達方法」は利用者が開く画面・API・操作の粒度で書く。
- 「識別子」はルート、要素ID、localStorageキー、環境変数、主要な関数名、ファイルパスである。
- 「実測」は今回の実行で確認した代表値であり、網羅的なレスポンス例ではない。

---

## 1. 入口と配布面の一覧

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| メインWebアプリ | サーバ起動後に `http://<host>:<port>/` を開く。トップがそのままタロット鑑定画面 | `frontend/index.html`、`#view-reading-form`、`#reading-form`、FastAPI 静的マウント `mount_frontend()`、`NoCacheStaticFiles` |
| タロット専用の単体ページ | `http://<host>:<port>/tarot.html` を開く。APIを使わずページ内だけで引く | `frontend/tarot.html`、`#draw-one`、`#draw-three`、`#stage` |
| 公開API | 同じFastAPIプロセスの `/api/v1/...` へHTTPアクセス | `GET /api/v1/systems`、`POST /api/v1/readings`、`GET /health`、`GET /openapi.json` |
| 共有URLのオフライン検証 | バックエンドで `python -m app.verify '<共有URL>' --expect-seed <seed>` を実行 | `backend/app/verify.py`、`main()`、`_query_values()`、`_input_from_query()` |
| self-host | リポジトリルートで `docker compose pull && docker compose up -d`、または `docker compose up -d --build` | `docker-compose.yml`、service `magi`、`Dockerfile`、`.github/workflows/publish-image.yml` |
| デスクトップ単体アプリ | `cd desktop && npm start`、またはビルド済み配布物を起動。同梱バックエンドを loopback で起動し、準備完了後に鑑定画面を開く | `desktop/main.js`、`desktop/backend-process.js`、`desktop/policy.js`、`desktop/launcher-page.js`、`backend/app/standalone.py`、custom scheme `magi-launcher://launcher` |

---

## 2. メインWebアプリ（`/`）

### 2.1 画面構成とナビゲーション

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| タロット鑑定フォーム | トップを開く。対象日・問い（任意）・スプレッドを入れて「鑑定する」 | `frontend/index.html`、`#view-reading-form`、`#reading-form`、`#target-date`、`#question`、`#spread`、`three-card`、`celtic-cross` |
| 鑑定結果画面 | フォーム送信、またはタロット共有URLを開く | `#view-result`、`#result`、`runReading()`、`renderResult()`、`renderReading()` |
| 履歴画面 | ナビゲーションの「履歴」 | `#view-history`、`#history-list`、`renderHistory()`、ナビゲーションボタン `data-view="history"` |
| 言語切替 | ヘッダの言語セレクトで `日本語` / `English` | `#language-select`、`changeLanguage()`、`setLanguage()`、`frontend/i18n.js` の `CATALOGS` |
| 状態表示 | 通信中・通信失敗・履歴保存失敗などを画面上部に表示 | `#status`、`setStatus()`、`role="status"`、`aria-live="polite"` |
| スキップリンク | キーボードで最初の「本文へスキップ」へ移動 | `.skip-link`、`#main-content`、`data-i18n="a11y.skip"` |

### 2.2 鑑定実行と結果表示

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| タロットを引く | フォーム送信。`POST /api/v1/readings` に `engine_id: "tarot"`、入力、subject token、言語を送る | `inputFromForm()`、`runReading()`、`createReading()`（`frontend/api.js`）、`TAROT_ENGINE_ID = "tarot"` |
| スプレッド選択 | フォームのスプレッド選択。`スリーカード` は3枚、`ケルト十字` は10枚 | `#spread`、option values `three-card` / `celtic-cross`、backend `ALLOWED_SPREADS` |
| 結果のカード一覧 | 結果画面でカード名・逆位置・ポジションを見る | `.drawn-list`、`DrawnSymbol`、`symbol.key` / `symbol.name` / `symbol.position` / `symbol.reversed` |
| 解釈セクション | 結果画面でポジションごとの本文と最後の助言を読む | `ReadingSection`、`.reading-section`、backend `section.guidance`、i18n key `body.tarot.guidance` |
| ラッキーアイテム | 結果画面で色・数字・方角・アイテムを見る | `LuckyItems`、`reading.lucky`、frontend i18n keys `result.color` / `result.number` / `result.direction` / `result.item` |
| 免責文 | 結果の末尾でエンターテインメント・内省目的であることを確認 | `Reading.disclaimer`、backend i18n key `disclaimer` |
| 再送防止 | 鑑定中は送信ボタンを無効化し、重複実行を返す | `readingInFlight`、`setReadingInFlight()`、`#reading-form button[type=submit]` |

実測例（`target_date=2026-01-01`、`question=仕事の進め方を考えたい`、`subject_key=demo`、`lang=ja`）：seed は `4821dfa748d57d093687acbf20d04e621fc12423a7916cd6d509137a370581ad`、3枚引きでセクション順は `過去` → `問いについて（仕事）` → `現在` → `未来` → `助言`、`score` は `null` だった。

### 2.3 今日の1枚（日次習慣枠）

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| 今日の1枚 | トップを開く（共有URLでない場合）。その日の日付で固定された1枚がフォームの上に自動表示される | `#daily-card`、`#daily-body`、`loadDaily()`、`renderDaily()`、スコープ `tarot-daily`、スプレッド `one-card` |
| 日次の記録 | 今日の1枚が表示されると、その日付・シード・カードがブラウザ内に記録される（鑑定履歴とは別キー） | `recordDaily()`、`loadDailyRecords()`、localStorage key `magi.daily`、上限366日 |
| 連続・累計日数 | 今日の1枚の節に「連続 N 日・これまでの記録 M 日」を表示 | `#daily-stats`、`dailyStats()` |
| 取得失敗時 | その節にだけ案内を出し、自由な鑑定は妨げない | i18n key `daily.unavailable` |

設計の正本は `docs/daily-habit-design.md`。日次は通常の鑑定API（`POST /api/v1/readings`、spread `one-card`）の使い方の1つであり、専用エンドポイントはない。削除済みの `/api/v1/readings/daily` は復活させていない。

### 2.4 履歴（メインアプリ）

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| 履歴の自動保存 | 鑑定結果が表示されるとブラウザ内履歴へ保存 | `saveReading()`、`addHistory()`、localStorage key `magi.history`、上限 `HISTORY_LIMIT = 100` |
| 履歴の重複排除 | 同じ `seed` の履歴は新規追加ではなく更新され、最初の `generated_at` を保つ | `addHistory()`、`entry.seed`、`generated_at` |
| 履歴から再現 | 履歴項目をクリックすると保存された共有URLへ遷移 | `.history-item`、`historyUrl()`、entry field `url` |
| 履歴エクスポート | 履歴画面の「エクスポート」。`magi-history.json` をダウンロード | `#export-history`、`exportHistory()`、Blob type `application/json` |
| 履歴の全削除 | 履歴画面の「全削除」 | `#clear-history`、`clearHistory()` |
| 保存失敗時の非致命化 | localStorageが使えなくても鑑定結果は表示し、状態表示だけ出す | `readItem()` / `writeItem()`、status key `status.history_unavailable` |

ブラウザ識別用の内部キーは localStorage `magi.subject_key` に保存される。`crypto.randomUUID()` がない環境では乱数16バイトのhexへ落ちる。言語設定は localStorage `magi.lang` に保存される。

### 2.5 共有URL・シード・画像共有

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| シードをコピー | 結果画面の「シードをコピー」 | button label i18n `result.copy_seed`、`copyValue()`、`reading.seed` |
| 共有リンクをコピー | 結果画面の「共有リンクをコピー」 | button label i18n `result.copy_share`、`queryForReading()`、`shareUrl()` |
| 共有URLを開いて再現 | `#engine=tarot&...` のURLを開く。開いているタブで別ハッシュへ変えるとリロードして再実行 | `readUrl()`、`readShareParams()`、`inputFromShareParams()`、`window.addEventListener("hashchange", ...)` |
| 旧形式 `?` URLの再現 | フラグメントがない場合は query string を読む | `readShareParams(hash, search)` の `fragment || search` |
| 非対応URLの案内 | `daily=1` または `engine` が `tarot` 以外のURLを開く | `isUnsupportedShare()`、status key `status.unsupported_share` |
| 再現トークン欠落の案内 | `engine=tarot` だが `s` がないURLを開く。現在のブラウザ用トークンで新たに引き、その旨を表示する | `params.get("s")`、status key `status.share_incomplete` |
| 結果を画像で共有 | 結果画面の「結果を画像で共有」。Web Share APIのファイル共有が使えなければPNGダウンロード | `shareReadingAsImage()`、`shareCardImage()`、`renderCardImage()`、`CARD_WIDTH = 1200`、`CARD_HEIGHT = 630`、`cardFileName()` |

共有URLの形式は実測で次の形だった。

```text
http://localhost:8000/#engine=tarot&date=2026-01-01&q=<url-encoded question>&spread=three-card&s=<subject-token>&lang=ja
```

パラメータの対応は `engine` / `date` / `q` / `birth` / `name` / `spread` / `s` / `lang` で、生成は `frontend/share.js` の `shareUrl()`。`birth` と `name` は現在のフォームにはないが、旧共有URLの再現用に読み書きされる。`s` には永続的なブラウザIDそのものではなく、`deriveSubjectToken()` が `magi.subject_key`・`tarot`・対象日・問い・生年月日・氏名・スプレッドを改行連結してSHA-256した鑑定ごとのトークンが入る。

---

## 3. バックエンドとタロットエンジン

### 3.1 HTTP API

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| 利用可能な占術の確認 | `GET /api/v1/systems`、任意で `?lang=ja` / `?lang=en`、または `Accept-Language` | `backend/app/api/v1/systems.py`、router function `list_systems()` |
| タロット鑑定 | `POST /api/v1/readings` にJSON body | `backend/app/api/v1/readings.py`、request model `ReadingRequest`、handler `create_reading()` |
| サーバ生存確認 | `GET /health` | `backend/app/main.py`、handler `health()`、response `{"status":"ok"}` |
| OpenAPIスキーマ取得 | `GET /openapi.json` | FastAPI default route。`/docs` と `/redoc` は無効（404） |
| 静的フロントエンド配信 | `/`、`/app.js`、`/tarot.html` など | `mount_frontend()`、`NoCacheStaticFiles`、env `MAGI_STATIC_DIR` |

`GET /api/v1/systems?lang=en` の実測レスポンスは次の1件だけだった。

```json
[{"id":"tarot","name":"Tarot","tradition":"Western","required_fields":[],"interpretation_langs":["ja","en"]}]
```

`POST /api/v1/readings` の入力モデルは `ReadingRequest`（`engine_id`、`input`、`subject_key`、`lang`）と `DivinationInput`（`target_date`、`question`、`birth_date`、`full_name`、`options`）。上限は問い200字、氏名100字、subject key 1〜64字、optionキー/値64字。`target_date` は必須。タロットの `required_fields` は空なので、生年月日・氏名・問いは占術エンジン上は任意である。未知の追加フィールド（例: `birth_time`）は無視される。

主な失敗応答は次の通り。

| 条件 | 実測/コード上の応答 | 識別子 |
|---|---|---|
| `engine_id` が未登録（例: `iching`） | 404。detail は `Unknown engine: <id>` | `UnknownEngineError`、`_cast()` |
| タロットの `options.spread` が `three-card` / `celtic-cross` / `one-card` 以外 | 422。detail は言語別の「未知のスプレッドです。」/ `Unknown spread.` | `UnknownSpreadError`、i18n key `error.unknown_spread` |
| 必須入力不足（エンジンに必須項目がある場合） | 422。detail object `{"missing_fields": [...]}` | `MissingFieldsError` |
| 入力サイズ超過・型不正 | 422（Pydantic） | `ReadingRequest`、`DivinationInput` |
| レートリミット超過 | 429、`Retry-After` ヘッダ | `RateLimiter`、`rate_limit()`、i18n key `error.rate_limited` |

### 3.2 タロット抽選と解釈

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| 78枚デッキから抽選 | 鑑定フォームまたはAPIで鑑定 | `backend/app/divination/data/tarot.py`、`TarotCard`、`CARDS`（実測78枚、大アルカナ22・小アルカナ56） |
| スリーカード | `spread` 省略または `three-card`。過去・現在・未来の3枚 | `ALLOWED_SPREADS`、position keys `position.tarot.past` / `.present` / `.future` |
| ケルト十字 | `spread=celtic-cross`。現状・課題・過去・近い未来・意識・無意識・自分・環境・願望・結論の10枚 | position keys `position.tarot.current` / `.challenge` / `.past` / `.near_future` / `.conscious` / `.unconscious` / `.self` / `.environment` / `.hope` / `.conclusion` |
| 重複なし抽選 | スプレッド枚数を一度に `sample` | `TarotEngine.cast()`、`rng.sample(CARDS, len(positions))` |
| 正位置・逆位置 | 1枚ごとに等確率で決定 | `rng.randint(0, 1)`、`DrawnSymbol.reversed` |
| 要約 | 先頭カードの正逆に対応する意味の最初の文を使う | `first_sentence()`、i18n key `summary.tarot` |
| ポジション別本文 | 各カードの正位置または逆位置本文をそのポジションに対応させる | `TarotCard.upright_meaning` / `reversed_meaning`、`dt()` |
| 全体の助言 | セクション末尾に1つ追加 | i18n key `section.guidance` / `body.tarot.guidance` |
| スコアなし | タロットでは `score` が常に null | `finish()`、`score=None` |
| ラッキーアイテム | 色5種・数字1〜9・方角4種・アイテム5種から同じ seeded randomで選ぶ | `finish()`、i18n prefixes `lucky.color.*` / `lucky.direction.*` / `lucky.item.*` |

### 3.3 シードと決定性

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| 同じ入力で同じ結果 | 同じ共有URL、または同じJSON入力を再送 | `build_seed()`、`SeededRandom`、`backend/tests/test_determinism.py` |
| 問いの正規化 | 大文字小文字・全半角・連続空白が違っても同じ問いとして扱う | `normalize_question()`、NFKC、`strip()`、`lower()`、空白 collapse |
| 共有URLの検証 | APIレスポンスの `seed` と `python -m app.verify` の結果を比較 | `backend/app/verify.py`、`--expect-seed`、終了コード 0/1/2 |
| 言語を変えても同じ抽選 | `lang` を変えて再実行しても `seed` と `drawn` の key/reversed は同じ | `resolve_lang()`、`test_reading_can_be_localized_without_changing_seed` |

シードの原料は `build_seed()` にある。実装は次の項目を `|` で連結し、UTF-8のSHA-256 hexを返す。

```text
subject_key | engine_id | target_date(ISO) | normalize_question(question) | birth_date or "" | full_name or "" | sorted(options)
```

`SeededRandom` は `random.Random(int(seed[:16], 16))` を内部に持つ。`cast_reading()` は engine の `default_options` に、engineが知っている optionキーだけを上書きして canonicalize する。タロットでは未知のoptionキーはシードに入らず、`spread` 省略と `spread=three-card` 明示は同じシードになる。

### 3.4 問いの領域分類

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| 問いに合わせた補助セクション | 問いを入力して鑑定 | `classify_question()`、`_add_question_focus()`、i18n key `section.focus` |
| 7領域 | 恋愛・仕事・金銭・健康・人間関係・決断・全般 | `TOPICS = ("love", "work", "money", "health", "relationship", "decision", "general")` |
| 決定的な分類 | 同じ問いなら常に同じ領域。LLMは使わない | `KEYWORDS`、`_ASCII_PATTERNS` |
| 言語非依存の領域 | 日本語・英語どちらの語でも同じ領域キーに落ちる | `normalize_question()`、`topic.<topic>`、`body.focus.tarot.<topic>` |

分類は「最も多くキーワードに一致した領域」。同数なら問いの中で早く現れた領域、それでも同じなら `TOPICS` の先頭順。英語キーワードは左右に英数字のない語境界を要求し、日本語は部分一致。非空だがどれにも当たらない問いは `general`、空・空白だけならセクションを追加しない。

実装上、focusセクションは `sections.insert(min(1, len(sections)), focus)` なので、スリーカードでは最初のポジション（過去）の直後＝ index 1 に入る。実測順は `過去` → `問いについて（仕事）` → `現在` → `未来` → `助言` だった。

### 3.5 i18n（バックエンド）

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| 日本語・英語のAPI表示 | `lang` または `Accept-Language` を指定 | `resolve_lang()`、`SUPPORTED_LANGS = ("ja", "en")`、`DEFAULT_LANG = "ja"` |
| タロット本文の英語表示 | `lang=en` で鑑定 | `backend/app/divination/data/en/tarot.py`、`TEXTS`、実測234キー |
| 訳の有無の申告 | `GET /api/v1/systems` の `interpretation_langs` | `interpretation_langs()`、`TRANSLATABLE_KEYS_BY_ENGINE` |
| 日本語フォールバック | 訳がない表示言語では日本語データへ落ちる | `dt()`、`finish()` の `interpretation_lang` |

`resolve_lang()` は明示指定（`lang`）の primary subtag、次に `Accept-Language` の q値、最後に日本語を選ぶ。フロントエンド側の言語決定は別経路で、URLパラメータ → localStorage `magi.lang` → `navigator.language` →日本語の順である（`frontend/i18n.js` `resolveBrowserLanguage()`）。

### 3.6 設定・レートリミット・セキュリティヘッダ

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| 鑑定APIの濫用防止 | `/api/v1/readings` を短時間に連打する | `RateLimiter`、`rate_limit()`、env `MAGI_RATE_LIMIT_PER_MINUTE`、既定60/分、0以下で無効 |
| 前段プロキシ配下のクライアント識別 | 信頼できるプロキシの背後でだけ有効化 | env `MAGI_TRUST_PROXY`、`get_trust_proxy_headers()`、`X-Forwarded-For` |
| 静的ディレクトリ差替え | 起動環境変数で frontend の場所を変える | env `MAGI_STATIC_DIR`、`mount_frontend()` |
| 起動設定の可視化 | サーバ起動ログを見る | `_configure_logging()`、log message `Magi configuration:` |
| セキュリティヘッダ | API・静的・エラーレスポンスのヘッダを見る | `SECURITY_HEADERS`、`add_security_headers()`、`CONTENT_SECURITY_POLICY` |
| キャッシュ再検証 | 静的ファイルを再読み込みする | `NoCacheStaticFiles.file_response()`、`Cache-Control: no-cache` |
| 単体ページのCSP | `/tarot.html` のレスポンスヘッダを見る | `_tarot_content_security_policy()`、inline script/style の SHA-256 hash |

`MAGI_RATE_LIMIT_PER_MINUTE` が整数でない場合、および `MAGI_TRUST_PROXY` が `1/true/yes/on` または `0/false/no/off` 以外の場合は `ConfigError` で起動を止める。明示した `MAGI_STATIC_DIR` が存在しない場合も `ConfigError`。既定の `frontend/` だけが見つからない場合は warning のうえAPI-onlyで起動する。

---

## 4. 単体タロットページ（`/tarot.html`）

このページはメインアプリとは別系統の、単一ファイルのタロットアプリである。APIを呼ばず、カードデータと抽選・描画・履歴がすべて `frontend/tarot.html` に埋め込まれている。カードデータは backend の正本と一致することが `backend/tests/test_data_integrity.py` で検査される。

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| 今日の一枚 | 「今日の一枚」を押し、カードをタップして開く | `#draw-one`、`drawOne()`、position key `today` |
| 3枚引き | 「3枚引き」を押し、過去・現在・未来のカードをタップして開く | `#draw-three`、`drawThree()`、positions `past` / `present` / `future` |
| すべて開く | 引いた後に「すべて開く」 | `#reveal-all`、`flip()`、`updateRevealBtn()` |
| 日本語・英語切替 | 右上の `日本語` / `English` | `#lang-ja`、`#lang-en`、`setLang()`、`applyLang()`、localStorage key `magi.tarot.lang` |
| 単体ページ履歴 | すべてのカードを開くと保存。履歴項目を押すと同じ並びを再表示 | `#history-list`、`loadHistory()`、`saveHistory()`、`renderHistory()`、localStorage key `magi.tarot.history.v1`、上限50件 |
| 単体ページ履歴の削除 | 「履歴を消す」で確認後に削除 | `#clear-history`、`removeItem()`、`clearConfirm` |
| カード絵柄の表示 | 大アルカナはローマ数字とシンボル、小アルカナはスートSVGとピップ/コートカード表示 | `artHTML()`、`SUIT_SVG`、`RANK_PIPS`、`ROMAN` |
| キーワード表示 | カードを開いたとき、日本語表示では正逆に応じた3語を表示。英語表示では keywords 行を出さない | `card.kwUp` / `card.kwRev`、`renderStage()` 内の `lang === "ja"` 判定 |

単体ページの乱択はメインAPIのシード系統ではない。

- `drawOne()` は `mulberry32(hashStr("magi-tarot:" + YYYY-MM-DD))` を使うので、同じ日なら同じカードになる日付決定的な一枚である。subject tokenや問いは入らない。
- `drawThree()` は `crypto.getRandomValues()` 由来の `cryptoRand()` でシャッフルと正逆を決める。再現用シードや共有URLは発行しない。
- したがって、このページの3枚引きは「同じ入力→同じ結果」の共有URL系統ではなく、独立した簡易遊びとして扱う。

---

## 5. self-host / Docker / 公開イメージ

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| composeで起動 | `docker compose pull`、`docker compose up -d` | `docker-compose.yml`、service `magi` |
| ソースからビルドして起動 | `docker compose up -d --build` | service `magi.build: .` |
| ポート変更 | 例 `MAGI_PORT=8080 docker compose up -d` | `${MAGI_PORT:-8000}:8000` |
| イメージ版変更 | 例 `MAGI_VERSION=1.2.3 docker compose pull` | image `ghcr.io/shizukutanaka/magi:${MAGI_VERSION:-latest}` |
| レートリミット設定 | composeのenvを変更 | `MAGI_RATE_LIMIT_PER_MINUTE`（既定60） |
| プロキシ信頼設定 | 信頼できる前段プロキシの背後でだけ変更 | `MAGI_TRUST_PROXY`（既定0） |
| 永続ボリューム不要で運用 | composeファイルに volume を追加しないまま使う | `docker-compose.yml` に volumes なし、container `restart: unless-stopped` |
| コンテナ内ヘルスチェック | Dockerのhealth statusを見る | `Dockerfile` `HEALTHCHECK`、`http://127.0.0.1:8000/health` |

Dockerイメージは `python:3.12-slim` ベースで、`backend/` と `frontend/` を `/app` にコピーし、`MAGI_STATIC_DIR=/app/frontend` を設定する。uid 10001 の非rootユーザー `magi` で、`uvicorn app.main:app --host 0.0.0.0 --port 8000 --no-proxy-headers` を実行する。

公開イメージのビルド設定は `.github/workflows/publish-image.yml` にある。`v*` タグpush時に GHCR へ semverタグ付きで linux/amd64・linux/arm64 を公開し、`workflow_dispatch` ではpushせずビルドだけを確認する。実際に現行タグのイメージがGHCRへ公開済みかどうかは今回の調査範囲外（未調査）である。

---

## 6. デスクトップ版（単体アプリ）

デスクトップ版は Electron 製の単体アプリで、PyInstaller で1実行ファイル化した Python バックエンドを同梱する。`npm start` / `npm run dist` は先に backend executable を `desktop/resources/backend/` へ作り、アプリ起動時にはそれを loopback で起動してから鑑定画面を開く。利用者が別途 self-host したサーバを用意する必要はない。

| 利用者から見た機能 | 到達方法（画面・API・操作） | 識別子 |
|---|---|---|
| 同梱バックエンドの自動起動 | アプリ起動。開発時は `cd desktop && npm start`（prestartでbackendをビルド） | `startBundledBackend()`、`startBackend()`、`backendExecutablePath()`、executable stem `magi-backend`、env `MAGI_BACKEND_BIN` |
| loopbackだけで待受 | backend起動後にアプリ内サーバの `http://127.0.0.1:<port>/` を使う。`8000` を優先し、占有時はOSの空きポート | `PREFERRED_PORT = 8000`、`choosePort()`、`--port <port>`、backend `uvicorn.Config(host="127.0.0.1")` |
| 起動準備の確認 | `/health` のJSON `status` が `ok` になるまで待ってから `/` を開く | `waitForBackend()`、`START_TIMEOUT_MS = 20000`、`checkHealth()`、`HEALTH_TIMEOUT_MS = 3000` |
| 起動中・起動失敗の表示 | 起動直後は起動中画面。backend起動失敗・予告なし終了・読込失敗では理由つきの失敗画面 | custom route `/starting` / `/offline`、`renderStartingPage()`、`renderOfflinePage()`、`describeHealthError()` |
| アプリ終了時のbackend停止 | アプリを終了。通常終了ではprocess treeを止める | `before-quit`、`stopBackend()`、`terminateProcessTree()`、`terminateSync()`、env `MAGI_PARENT_PID`、backend `start_parent_watchdog()` |
| 単一インスタンスで利用 | 2つ目のプロセスは起動せず、既存ウィンドウがあればフォーカス | `requestSingleInstanceLock()`、`second-instance` |
| Magiを専用ウィンドウで利用 | `/health` 成功後、アプリ内サーバの `/` を開く | `BrowserWindow`、title `Magi`、`width: 1100` / `height: 820`、`serverOrigin` |

backend executable は basename `magi-backend`（Windowsでは `magi-backend.exe`）で、開発時は `desktop/resources/backend/`、packaged appでは `<resources>/backend/` から解決する。env `MAGI_BACKEND_BIN` があればそちらを優先する。`scripts/build_backend.py` は frontend を PyInstaller の `--add-data` で backend executable に入れ、`backend/app/standalone.py` は frozen 実行時に bundle 内 frontend へ `MAGI_STATIC_DIR` を向ける。したがって現行 desktop には、タロットエンジン・鑑定データ・Web UI を含む Magi 本体が入る。

セキュリティ境界は `desktop/main.js` と `desktop/policy.js` にある。`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`、preloadなし。遷移は起動中のアプリ内サーバのオリジンと `magi-launcher://launcher` だけ許可し、他の http/https はOSの既定ブラウザへ回し、それ以外のスキームは遮断する。新規ウィンドウは常にdenyし、http/httpsだけ外部ブラウザで開く。許可する権限はアプリ内サーバからの `clipboard-sanitized-write` だけである。起動画面のCSPは `PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"`。

配布設定は `desktop/package.json` にある。Windows portable `.exe`、macOS `.zip`、Linux AppImage。`npm run dist` は実行OS向けに `desktop/dist/` へ作る。`desktop/resources/backend/` は `extraResources` で packaged app の `backend/` へ入る。署名・公証の設定はなく、macOSでは `identity: null` が明示されている。実機での起動確認と各OS向け配布物の生成は未調査。

---

## 7. 主要識別子の索引

### 7.1 API/モデル/関数

| 識別子 | 場所 | 意味 |
|---|---|---|
| `list_systems()` | `backend/app/api/v1/systems.py` | `GET /api/v1/systems` |
| `create_reading()` | `backend/app/api/v1/readings.py` | `POST /api/v1/readings` |
| `health()` | `backend/app/main.py` | `GET /health` |
| `cast_reading()` | `backend/app/divination/service.py` | HTTP非依存の鑑定 orchestration |
| `TarotEngine.cast()` | `backend/app/divination/engines/tarot.py` | タロット抽選とセクション生成 |
| `finish()` | `backend/app/divination/engines/_common.py` | `Reading` 組立、lucky item、disclaimer |
| `build_seed()` / `normalize_question()` / `SeededRandom` | `backend/app/divination/seed.py` | 再現性の中心 |
| `classify_question()` | `backend/app/divination/question.py` | 問いの領域分類 |
| `interpretation_langs()` | `backend/app/divination/interpretation.py` | 解釈本文の提供言語申告 |
| `resolve_lang()` / `t()` | `backend/app/i18n/__init__.py` | 言語解決と文言 catalog |
| `RateLimiter` / `rate_limit()` | `backend/app/core/ratelimit.py` | 鑑定APIの固定窓レートリミット |
| `validate_environment()` | `backend/app/core/config.py` | 起動時の環境変数検証 |
| `main()` | `backend/app/verify.py` | 共有URLオフライン検証CLI |

### 7.2 メインWeb UI

| 識別子 | 場所 | 意味 |
|---|---|---|
| `#reading-form` / `#target-date` / `#question` / `#spread` | `frontend/index.html` | 鑑定入力 |
| `#language-select` | `frontend/index.html` | 言語切替 |
| `#status` | `frontend/index.html` | 状態表示 |
| `#result` / `#history-list` / `#export-history` / `#clear-history` | `frontend/index.html` | 結果・履歴操作 |
| `runReading()` / `renderResult()` / `renderReading()` / `renderHistory()` | `frontend/app.js` | 画面遷移と描画 |
| `createReading()` | `frontend/api.js` | readings API client |
| `shareUrl()` / `readShareParams()` / `isUnsupportedShare()` | `frontend/share.js` | 共有URL生成・解釈・非対応判定 |
| `deriveSubjectToken()` / `addHistory()` / `exportHistory()` | `frontend/store.js` | subject tokenとlocalStorage履歴 |
| `shareCardImage()` / `renderCardImage()` | `frontend/card.js` | PNGカード生成と共有 |
| `sha256()` | `frontend/sha256.js` | ブラウザ内SHA-256 |
| localStorage `magi.history` / `magi.subject_key` / `magi.lang` | `frontend/store.js` / `frontend/i18n.js` | 端末内状態 |

### 7.3 単体タロットページ

| 識別子 | 意味 |
|---|---|
| `#draw-one` / `#draw-three` / `#reveal-all` | 抽選と全開放ボタン |
| `#stage` / `#history-list` / `#clear-history` | カード表示と履歴 |
| `#lang-ja` / `#lang-en` | 言語切替 |
| `CARDS` | backend正本と一致する埋め込み78枚データ |
| `drawOne()` / `drawThree()` / `renderStage()` / `flip()` | 抽選と表示 |
| `loadHistory()` / `saveHistory()` / `renderHistory()` | 単体ページ履歴 |
| localStorage `magi.tarot.history.v1` / `magi.tarot.lang` | 単体ページの端末内状態 |

### 7.4 配布・デスクトップ

| 識別子 | 場所 | 意味 |
|---|---|---|
| service `magi` | `docker-compose.yml` | self-host起動単位 |
| `ghcr.io/shizukutanaka/magi:${MAGI_VERSION:-latest}` | `docker-compose.yml` | GHCRイメージ参照 |
| `HEALTHCHECK` | `Dockerfile` | コンテナ内 `/health` 確認 |
| `publish-image` | `.github/workflows/publish-image.yml` | GHCR publish workflow |
| `PREFERRED_PORT` / `choosePort()` / `startBackend()` | `desktop/backend-process.js` | 同梱backendのポート選択と起動 |
| `backendExecutablePath()` / env `MAGI_BACKEND_BIN` | `desktop/backend-process.js` | backend executableの解決 |
| `checkHealth()` / `classifyNavigation()` | `desktop/policy.js` | `/health` 判定と遷移ポリシー |
| `startBundledBackend()` / `handleLauncherRequest()` / `hardenWebContents()` / `buildMenu()` | `desktop/main.js` | backend起動・起動画面・遷移制御・メニュー |
| `renderStartingPage()` / `renderOfflinePage()` | `desktop/launcher-page.js` | 起動中・起動失敗画面 |
| `start_parent_watchdog()` / env `MAGI_PARENT_PID` | `backend/app/standalone.py` / `desktop/backend-process.js` | backend孤児化防止 |

---

## 8. 看板との差／残骸

ここでは「README・Plan・残っている文言」と現行実装の差を記録する。約束変更はしない。修正が必要かどうかはここでは判断しない。

| 項目 | 看板側の記述/残り | 現行実装の実測 | 扱い |
|---|---|---|---|
| 氏名・生年月日とタロット結果 | READMEは「タロットの結果は氏名に依存しないため、鑑定画面に氏名の入力欄はありません」と書く | `build_seed()` は `birth_date` と `full_name` をシード原料に入れる。APIや旧共有URLでこれらを渡せば結果に影響する。現在のフォームが集めないだけで、エンジン上は依存する | 看板との差 |
| focusセクション位置 | READMEは「問いについて（領域）」を「総合の直後」に追加すると書く | `Reading` に「総合」セクションはない。実装は index 1 に挿入し、スリーカードでは `過去` の直後。実測順も `過去` → `問いについて（仕事）` → `現在` → `未来` → `助言` | 看板との差 |
| 言語決定の説明 | READMEは `?lang=`、`Accept-Language`、日本語の順と書く | APIは body/query の `lang` → `Accept-Language` → 日本語。メインUIは URL（実際は `#` 優先、旧 `?` fallback）→ localStorage `magi.lang` → `navigator.language` → 日本語。説明はUI側の保存言語とブラウザ言語を省略している | 看板との差（省略/不正確） |
| 解釈文の日本語のみ警告 | frontend catalog に `result.interpretation_notice` = 「このタロットの解釈文は現在、日本語のみで提供されています。」がある | backendのtarot解釈は ja/en ともに234キーあり、`interpretation_langs` は `["ja","en"]`。現在の対応言語は ja/en だけなので、`reading.interpretation_lang !== reading.lang` になる経路は現行構成ではなく、この警告は残存文言 | 残骸 |
| 旧8占術と「今日の三賢者」 | `Plan.md` に多流派設計が残る。README冒頭とテストは削除済みであることを明示 | backend engine registry にあるのは `tarot` だけ。削除済みIDはAPI 404、frontendでは `isUnsupportedShare()` による案内、daily endpointは存在しない。`Plan.md` 自体も注記で「当時の設計判断の記録」と明示している | 意図的な歴史記録。現行機能ではない |
| 単体ページの再現性 | READMEは単体ページの存在を案内するが、メインのシード共有系と独立していることは明確に書いていない | `drawOne()` は日付だけで決まる、`drawThree()` は `crypto.getRandomValues()` による非決定的抽選。共有URL・seed・verify対象ではない | 地図で区別を明記 |
| アクセスログ privacy | READMEは共有URLの再現用ペイロードがフラグメントなのでサーバへ届かないと説明し、旧 `?` 形式も使えると説明する | `#` はサーバへ送られない。一方、旧 `?` 形式で開いた場合は query がHTTPリクエストに乗る。現行生成は `#` なので privacy 約束は現行生成URLについて成立する | 差ではなく条件付きの注意 |

## 9. 未調査

以下は今回の地図作成で実機・実サービスまで辿れなかった領域である。存在や挙動を断定しない。

- GHCR上で現行公開イメージが実際にpull可能か、公開済みタグが何か。
- `docker compose` / Dockerビルドの実機実行（本稿は compose/Dockerfile の静的実測のみ）。
- Electronアプリの実ウィンドウ起動、OS別配布物の生成、SmartScreen/Gatekeeper警告の実表示。
- ブラウザ上でのクリップボード・Web Share API・PNGダウンロードの実機挙動。
- CSSレイアウト、視覚確認、スクリーンリーダー等のアクセシビリティ実機監査。
- `frontend/styles.css` の個別視覚スタイル。機能到達には関係するが、今回の対象である backend／配布表側の識別子としては未整理。
