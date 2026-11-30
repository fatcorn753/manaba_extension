# manaba Extension

千葉工業大学 manaba (`cit.manaba.jp`) を含む `*.manaba.jp` 向けのクロスブラウザ拡張機能（Chrome / Edge / Firefox・Windows / macOS 対応）です。

## 主な機能

1. **提出ファイルのリネーム**
   - レポート等の `<input type="file">` 横に「リネーム」ボタンを表示し、アップロード前にブラウザ上でファイル名を変更できます（Windows / macOS の禁止文字サニタイズ・拡張子補完付き）。
   - アップロード済み／下書き保存済みファイル一覧の横にも「リネーム」ボタンを表示し、元のファイル内容を安全に取得した上で削除・再アップロードによるリネームを行います。

2. **`.key` ファイルの自動 `.pdf` 変換 & 事前プレビュー（ダウンロード／ページ読込時・追加サーバー不要）**
   - manaba の `.key` を含むページを読み込んだ段階でバックグラウンドにて事前 `.pdf` 変換し、各 `.key` 横に「**PDF表示**」プレビューボタンを追加します（クリックで即時ブラウザ内蔵ビューア表示、リンククリックでの `.pdf` 保存もキャッシュから即完了）。
   - **Stage 1（内蔵プレビュー抽出）**: 純 JS ZIP パーサ（`DecompressionStream`）で `.key` 内の `QuickLook/Preview.pdf` を直接抽出・保存します。
   - **Stage 2（拡張機能内 `.iwa` PDF レンダラ）**: 内蔵プレビュー PDF を含まない近年の `.key` ファイル（`10. API.key` 等）も、拡張機能に同梱した純 JS の iWork `.iwa` パーサ＋Canvas PDF ビルダーによりブラウザ内でスライドを描画してマルチページ `.pdf` を生成します。
   - **外部 / ローカル変換エンドポイント（任意）**: Keynote / LibreOffice による高忠実度変換を併用したい場合のみ、同梱の `deno task converter`（[converter/README.md](converter/README.md) 参照）等のエンドポイント URL をポップアップから任意指定できます（未設定でも変換できます）。
   - 変換できない場合でも「元の `.key` を保存」設定によりファイルを取り逃がさず保存できます。

3. **manaba プレビューの複数同時ウィンドウ表示**
   - manaba 標準の「表示」ボタン（`window.open(..., null, ...)` により 1 ウィンドウしか開けない仕様）を補完し、クリックごとに固有ウィンドウ名で開いて複数の資料や変換済み `.key` PDF を同時に並べて閲覧できます。

## ディレクトリ構成

```text
source_code/
├── manifest.json         # Firefox MV3 基準マニフェスト（配布時に Chrome / Edge 用へ変換）
├── config.json           # セレクタ・UI 文言・デフォルト設定（外部設定）
├── background.js         # ダウンロード監視・設定管理・変換ブリッジ
├── background_sw.js      # Chrome / Edge MV3 用 Service Worker エントリポイント
├── content.js            # コンテンツスクリプト統合エントリポイント
├── content/              # リネーム UI・<dialog>/<template>・.key ダウンロード検知
├── popup/                # 拡張機能ポップアップ設定画面
├── shared/               # クロスブラウザ API・ファイル名処理・ZIP 解析・.key/.iwa 変換・PDF 生成
├── vendor/               # sync:key2pdf で生成・同期するバンドル済み key2pdf・ライセンス通知
└── icons/                # 拡張機能アイコン (16 / 48 / 128)
vendor/key2pdf/           # .key → PDF 変換ライブラリ本体（git submodule・ソース管理のみ）
converter/                # 任意利用のローカル / Docker・Cloudflare 変換サーバー
tests/                    # Deno ユニットテスト
scripts/                  # パッケージング・key2pdf ビルド同期・.xpi 署名スクリプト
.github/workflows/        # CI 検証（ci.yml）および自動リリース（release.yml）
updates.json              # Firefox unlisted .xpi の self-hosted 自動更新マニフェスト
```

## インストール

### 1. GitHub Releases から導入する（推奨）

[GitHub Releases](https://github.com/iotaish/manaba_extension/releases/latest) では、各バージョンごとに **`vX_Y_Z.xpi`**（Firefox 用）と **`vX_Y_Z.zip`**（Chrome / Edge 用）の 2 種類を公開しています。

- **Firefox**: `vX_Y_Z.xpi` をダウンロードし、Firefox のアドオン管理画面（`about:addons`）へドラッグ＆ドロップしてインストールします（以降は `updates.json` 経由で自動更新されます）。
- **Chrome / Edge**: `vX_Y_Z.zip` をダウンロードして展開し、`chrome://extensions`（または `edge://extensions`）でデベロッパーモードを有効にして「パッケージ化されていない拡張機能を読み込む」から展開フォルダを選択します。

### 2. ローカルでビルド・開発者モード読込する

```sh
git submodule update --init --recursive
deno task package
```

- **Chrome / Edge**: `dist/chromium/` フォルダ（または `dist/vX_Y_Z.zip` の展開結果）をデベロッパーモードから読み込みます。
- **Firefox**: `about:debugging#/runtime/this-firefox` の「一時的なアドオンを読み込む」から `source_code/manifest.json` を選択します（ソース全体・AMO 申請用アーカイブが必要な場合は `deno task package` により `dist/manaba_extension_firefox_v*.zip` / `dist/manaba_extension_source_v*.zip` も生成されます）。

## リリース・`.xpi` 自動署名と `key2pdf` 同期運用

### GitHub Actions による自動リリース（`release.yml`）

[source_code/manifest.json](source_code/manifest.json) の `version` と [updates.json](updates.json) を更新して `main` へマージ（または `workflow_dispatch` を手動実行）すると、[.github/workflows/release.yml](.github/workflows/release.yml) が以下を一貫実行して GitHub Release を公開します。

1. `scripts/sync_key2pdf.sh --check` による `key2pdf` バンドルのビルド整合性検証
2. `scripts/package.sh` による `vX_Y_Z.zip`（Chrome / Edge 向け）の生成とリリース添付
3. GitHub Secrets に `AMO_JWT_ISSUER` / `AMO_JWT_SECRET` が設定されている場合、`scripts/sign_xpi.sh` で Mozilla AMO unlisted 署名を自動取得し、`vX_Y_Z.xpi` を同リリースへ添付（同タグへ既に `.xpi` が添付済みの再実行時は重複署名をスキップ）

- `source_code/manifest.json` の `browser_specific_settings.gecko.update_url` が [updates.json](updates.json) を参照しているため、Firefox 側は公開と同時に新しい `.xpi` へ自動更新できます（`tests/store_manifest_and_background_test.js` がバージョン一致を CI 検証します）。

### 手動での `.xpi` 署名・Secrets 登録（任意）

ローカル環境から手動で署名・アップロードする場合や Secrets を一括登録する場合は、[Mozilla AMO API キー管理](https://addons.mozilla.org/developers/addon/api/key/) でキーを発行し、プロジェクト直下の `.env`（`.gitignore` 済みのためコミット禁止）へ記載します。

```sh
# .env の記載例
AMO_JWT_ISSUER=user:xxxx:xxx
AMO_JWT_SECRET=xxxxxxxxxxxxxxxx
```

```sh
gh secret set -f .env             # GitHub Secrets へ一括登録する場合
deno task sign:xpi                # dist/vX_Y_Z.xpi をローカル生成（background_sw.js は自動除外）
sh scripts/sign_xpi.sh --upload   # 既存の GitHub Release vX.Y.Z へ .xpi をアップロード
```

### `key2pdf` サブモジュール同期（オンデマンドビルド）

`vendor/key2pdf/` リポジトリ自体は生成物（`dist/`）を Git 管理せず、ソースのみ管理しています。`vendor/key2pdf/` を更新した際は、`deno task sync:key2pdf`（[scripts/sync_key2pdf.sh](scripts/sync_key2pdf.sh)）を実行して `vendor/key2pdf/scripts/build.ts` から [source_code/vendor/key2pdf.bundle.js](source_code/vendor/key2pdf.bundle.js) をオンデマンドビルド・同期した上でコミットしてください（CI でも `--check` で一致を検証します）。

## ストア公開・プライバシーポリシー

- [プライバシーポリシー (PRIVACY.md)](PRIVACY.md)
- [Firefox / Chrome / Edge ストア公開手順・審査テンプレート (docs/STORE_SUBMISSION.md)](docs/STORE_SUBMISSION.md)

## 開発・検証コマンド

```sh
deno task check         # フォーマットチェック + lint + 型チェック + テスト一括実行
deno task test          # ユニットテスト実行
deno task sync:key2pdf  # key2pdf サブモジュールをビルドし source_code/vendor/ へ同期
deno task package       # dist/ へ vX_Y_Z.zip・chromium/・AMO 申請用 ZIP 群を生成
deno task sign:xpi      # Firefox unlisted 署名済み .xpi を生成（.env に AMO API キーが必要）
```
