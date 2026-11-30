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
├── manifest.json         # Chrome / Edge / Firefox 共通 Manifest V3
├── config.json           # セレクタ・UI 文言・デフォルト設定（外部設定）
├── background.js         # ダウンロード監視・設定管理・変換ブリッジ
├── content.js            # コンテンツスクリプト統合エントリポイント
├── content/              # リネーム UI・<dialog>/<template>・.key ダウンロード検知
├── popup/                # 拡張機能ポップアップ設定画面
├── shared/               # クロスブラウザ API・ファイル名処理・ZIP 解析・.key/.iwa 変換・PDF 生成
├── vendor/               # バンドル済み純 JS .iwa パーサ（サードパーティ通知含む）
└── icons/                # 拡張機能アイコン (16 / 48 / 128)
converter/                # 任意利用のローカル / Docker・Cloudflare 変換サーバー
tests/                    # Deno ユニットテスト
scripts/                  # パッケージングスクリプト
```

## インストール（開発者モード）

まずビルド用 ZIP と展開済みパッケージを生成します：

```sh
deno task package
```

- **Chrome / Edge**: `chrome://extensions`（または `edge://extensions`）でデベロッパーモードを有効にし、「パッケージ化されていない拡張機能を読み込む」から `dist/chromium/` を選択します（配布・ストア公開用 ZIP は `dist/v*.zip`）。
- **Firefox**: `about:debugging#/runtime/this-firefox` で「一時的なアドオンを読み込む」から `source_code/manifest.json` を選択します（個人配布は署名済み `v*.xpi`、AMO 申請用は `deno task package` で `dist/manaba_extension_firefox_v*.zip` / `dist/manaba_extension_source_v*.zip` を生成）。

## Firefox 未収載（unlisted）.xpi の個人署名と自動更新

ストア非公開（unlisted）の署名済み `.xpi` を GitHub Releases で個人配布する場合は、Mozilla AMO の API キーをプロジェクト直下の `.env` に設定した上で署名します（`.env` は `.gitignore` 済みのためコミットされません）:

```sh
# .env に AMO_JWT_ISSUER / AMO_JWT_SECRET を記載しておく
deno task sign:xpi                # dist/vX_Y_Z.xpi を生成
sh scripts/sign_xpi.sh --upload   # GitHub Release vX.Y.Z へ .xpi をアップロード
```

- 署名対象は `source_code/` ですが、Chromium 専用の `background_sw.js` は `--ignore-files` で除外されます。
- `source_code/manifest.json` の `browser_specific_settings.gecko.update_url` がリポジトリ直下の [updates.json](updates.json) を指しており、Firefox はそこに記載された `.xpi` リリース URL から自動更新を取得します（バージョンを上げる際は `updates.json` にも新しいエントリを追加してください）。

## ストア公開・プライバシーポリシー

- [プライバシーポリシー (PRIVACY.md)](PRIVACY.md)
- [Firefox / Chrome / Edge ストア公開手順・審査テンプレート (docs/STORE_SUBMISSION.md)](docs/STORE_SUBMISSION.md)

## 開発・検証コマンド

```sh
deno task check     # フォーマットチェック + lint + 型チェック + テスト一括実行
deno task test      # ユニットテスト実行
deno task package   # dist/ へ Firefox / Chrome・Edge / AMOソース用 ZIP を生成
deno task sign:xpi  # Firefox unlisted 署名済み .xpi を生成（.env に AMO API キーが必要）
```
