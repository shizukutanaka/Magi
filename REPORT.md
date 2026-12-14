# Magi 単体アプリ化レポート

## 単体化の構成

### 同梱物

- 正規の入口は `desktop/` の Electron アプリです。
- Python バックエンドは `scripts/build_backend.py` が PyInstaller で単一実行ファイル `desktop/resources/backend/magi-backend`（Windows では `magi-backend.exe`）にビルドします。
- フロントエンドの静的ファイルは PyInstaller の `frontend/` データとしてバックエンド実行ファイルに入ります。Electron 側は `main.js`、`backend-process.js`、`policy.js`、`launcher-page.js` を `app.asar` に入れ、バックエンド実行ファイルを `resources/backend/` に extra resource として同梱します。
- `npm start` と `npm run dist` は backend ビルドを自動実行します。配布対象 OS / アーキテクチャごとに、その環境で `npm run dist` します。利用者は Python、Docker、手動のサーバー起動を必要としません。

### 起動と終了の流れ

1. Electron が単一インスタンスロックを取り、最初に `magi-launcher://launcher/starting` を表示します。
2. `desktop/backend-process.js` が同梱バックエンドを `--port <port>` と `MAGI_PARENT_PID=<Electron のPID>` 付きで spawn します。
3. `http://127.0.0.1:<port>/health` を繰り返し確認し、HTTP 200 かつ `{"status":"ok"}` のときだけ Magi のバックエンドとみなします。
4. 確認後に `http://127.0.0.1:<port>/` をウィンドウへ読み込みます。起動失敗時は内蔵の offline ページに理由を表示します。
5. 通常終了では `before-quit` でバックエンド停止を待ってから Electron を終了します。POSIX では detached spawn したプロセスグループへ SIGTERM を送り、応答がなければ SIGKILL に進みます。Windows では `taskkill /T /F` を使います。
6. Electron の `exit`、SIGINT、SIGTERM、SIGHUP でも同期的に停止シグナルを送ります。
7. Electron が SIGKILL などで即死した場合に備え、バックエンド側でも `MAGI_PARENT_PID` の生存を監視する watchdog が動きます。PyInstaller onefile の bootloader 親プロセスが消えた場合も uvicorn に終了を要求します。

### ポートの決め方

- 従来の localhost 配布との互換と、localStorage / 共有URLのオリジンを安定させるため、まず `127.0.0.1:8000` を優先します。
- 8000 が占有されている場合は、ポート 0 を一度 bind して OS から返された空きポートへ退避します。
- いずれの場合も listen 先は `127.0.0.1` だけで、外部ネットワークから接続できません。

## 実走した検証

### パッケージ化

実走コマンド:

```bash
cd desktop
npm run dist
```

結果: PyInstaller による backend onefile ビルドと electron-builder による Linux x64 AppImage ビルドが成功しました。

生成物:

- `desktop/dist/Magi-Desktop-0.1.0-linux-x86_64.AppImage`
- サイズ: 147,123,226 bytes
- SHA-256: `fdf850ef7a158439acffc84a3ee517ee3d83d8d1a00d1c33e1a632e277a4454a`
- 展開確認では `magi-desktop`（229,186,888 bytes）、`resources/backend/magi-backend`（22,038,408 bytes）、`resources/app.asar` が実在しました。

### 起動 → タロット実行 → 終了

この VM には `/dev/fuse` と `libfuse.so.2` が無く、AppImage を直接マウント実行できません。そのため、生成した AppImage そのものから `--appimage-extract` で取り出した内容を `AppRun` 経由で起動しました。テスト実行は root ではなく `nobody` ユーザー、`xvfb-run` 上で行いました。VM が user namespace 作成を拒否するため、検証時だけ Chromium の `--no-sandbox` を付けています（製品側の `sandbox: true` 設定は変えていません）。

実走結果:

- `GET http://127.0.0.1:8000/health` が `{"status":"ok"}` を返しました。
- CDP で確認したウィンドウは `Magi — Tarot`、`http://127.0.0.1:8000/` でした。
- トップの「今日の1枚」が表示されました。
- 対象日 `2026-12-15`、問い `仕事の流れを教えてください`、スプレッド `three-card` でフォーム送信すると、結果画面へ遷移し、3枚のカードとシード `13f4d8ed86b9b02d70c47ec63036c3667bedcd911df5632db0841a88c1558095` が表示されました。
- 履歴に保存された共有URLへ遷移すると、フォーム入力が復元され、同じ 3枚構成・同じシード `13f4d8ed86b9b02d70c47ec63036c3667bedcd911df5632db0841a88c1558095` が再現されました。
- CDP の `Browser.close` でアプリを閉じた後、`magi-desktop` / `magi-backend` のプロセスは残らず、port 8000 も応答しなくなりました。
- 別の実走で Electron のメインプロセスへ SIGKILL を送った後も、`magi-backend` は残らず、port 8000 も応答しなくなりました。

### バックエンドのテスト

実走コマンドと結果:

```bash
backend/.venv-standalone/bin/python -m ruff check backend/app backend/tests
# All checks passed!

cd backend
.venv-standalone/bin/python -m pytest -q
# 782 passed, 1 skipped, 1 warning
```

### desktop のテスト

実走コマンドと結果:

```bash
cd desktop
npm test
# tests 16 / pass 16 / fail 0
```

### フロントエンドの既存テスト

完了条件にはありませんが、共有URLとタロットデータの不変条件に関わるため実走しました。

```bash
cd frontend
for test in tests/*.test.mjs; do node "$test"; done
```

結果: result card、i18n catalog（63 keys）、share URL（5 tarot URLs）、history store、tarot data（78 cards, ja/en complete）の各テストが合格しました。

## 未検証

- AppImage の直接マウント実行: この VM には `/dev/fuse` と `libfuse.so.2` が無いため未検証です。代わりに、生成した AppImage から展開した内容そのものを起動して検証しました。
- Windows 向け portable `.exe`、macOS 向け `.zip` の実ビルドと起動: この VM は Linux x64 のため未検証です。Windows の `taskkill` 終了処理も単体テストのみで、実 Windows 上の統合確認はしていません。
- Chromium の sandbox を有効にした Linux 起動: この VM が user namespace 作成を拒否するため、検証時だけ `--no-sandbox` を付けました。アプリ自体の sandbox 設定は有効なままです。
- 8000 が占有された実機環境でのフォールバック: 実アプリでは未検証です。desktop の単体テストで、占有時に OS の空きポートへ退避することを確認しています。

## 選ばなかった案と理由

- **self-host（GHCR + compose）を正規のまま残す案**: mi の 2026-12-14 の決定に反し、利用者がサーバーと Docker を用意する必要が残るため選びませんでした。Docker 関連ファイルは残置し、従来形態として README に残しています。
- **利用者に Python を入れて backend を起動させる案**: 単体アプリ化の要件（Python インストール不要、手動サーバー起動不要）を満たさないため選びませんでした。
- **Electron の renderer 内だけでタロットを再実装する案**: バックエンドの決定的シード実装を複製すると、共有URLと結果の再現性を壊す risk が高いため選びませんでした。既存 backend を onefile 化して単一の実装を使い続けます。
- **常にランダムポートだけを使う案**: 衝突は避けやすい一方、localStorage と共有URLのオリジンが起動ごとに変わります。従来互換の 8000 を優先し、占有時だけ空きポートへ退避する方式を選びました。
- **Electron 側の終了処理だけに頼る案**: SIGKILL では JavaScript の終了処理が走らず、バックエンドが残留します。Electron 側のプロセスツリー停止に加え、backend 側の親プロセス watchdog を必須の二重化として選びました。
- **PyInstaller onedir 配布**: onefile に比べ起動時の展開が少ない一方、配布物内の構成ファイル数が増えます。利用者が意識しない extra resource として扱うため、指定どおり単一実行ファイル化できる onefile を選びました。

## ループへの還元

- PyInstaller onefile は外側の bootloader と内側の Python プロセスに分かれます。終了確認では最初の PID だけでなくプロセスグループとポートの両方を見る必要があります。
- この VM で Electron を検証するときは root 実行を避けます。root では `--no-sandbox` を付けても network service が crash loop し、画面遷移検証が不正確になります。非特権ユーザー + `xvfb-run` + 検証時限定の `--no-sandbox` が有効でした。
- この VM では `/dev/fuse` が無く AppImage を直接実行できません。`--appimage-extract` で出た `squashfs-root/AppRun` を使う検証はできますが、直接実行とは別の未検証事項として記録すべきです。
- `/tmp` は 512MB の tmpfs でした。AppImage の展開中に容量が枯渇すると、抽出物が 0 byte になることがあります。展開検証ではファイルの存在だけでなくサイズと `df` を確認してください。
- CDP（`--remote-debugging-port`）と Node.js の標準 `WebSocket` / `fetch` で、Playwright を追加せずに Electron の画面操作・フォーム送信・共有URL再現・`Browser.close` を検証できました。
