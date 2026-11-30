# manaba Extension

千葉工業大学 manaba (`cit.manaba.jp`) を含む `*.manaba.jp` 向けのクロスブラウザ拡張機能（Chrome / Edge / Firefox・Windows / macOS 対応）です。

## 主な機能

1. **提出ファイルのリネーム**
   - レポート等の `<input type="file">` 横に「リネーム」ボタンを表示し、アップロード前にブラウザ上でファイル名を変更できます（Windows / macOS の禁止文字サニタイズ・拡張子補完付き）。
   - アップロード済み／下書き保存済みファイル一覧の横にも「リネーム」ボタンを表示し、元のファイル内容を安全に取得した上で削除・再アップロードによるリネームを行います。

2. **`.key` ファイルの自動 `.pdf` 変換（ダウンロード時）**
   - manaba から Apple Keynote（`.key`）ファイルをダウンロードする際、常に `.pdf` へ変換して保存できます（ポップアップ設定で ON/OFF 可能）。
   - **ローカル優先**: 外部依存のない純 JS ZIP パーサ（`DecompressionStream`）で `.key` 内の `QuickLook/Preview.pdf` をブラウザ内で直接抽出・保存します。
   - **外部 / ローカル変換エンドポイント（任意）**: 内蔵プレビュー PDF を含まない近年の `.key` ファイル（`10. API.key` 等）も忠実に PDF 化したい場合は、同梱の `deno task converter`（[converter/README.md](converter/README.md) 参照：macOS は Keynote/LibreOffice、Windows は LibreOffice で 100% ローカル変換）または Cloudflare Containers 等の変換エンドポイント URL をポップアップ設定で指定できます。
   - 変換できない場合でも「元の `.key` を保存」設定によりファイルを取り逃がさず保存できます。

## ディレクトリ構成

```text
source_code/
├── manifest.json         # Chrome / Edge / Firefox 共通 Manifest V3
├── config.json           # セレクタ・UI 文言・デフォルト設定（外部設定）
├── background.js         # ダウンロード監視・設定管理・変換ブリッジ
├── content.js            # コンテンツスクリプト統合エントリポイント
├── content/              # リネーム UI・<dialog>/<template>・.key ダウンロード検知
├── popup/                # 拡張機能ポップアップ設定画面
├── shared/               # クロスブラウザ API・ファイル名処理・ZIP 解析・.key 変換
└── icons/                # 拡張機能アイコン (16 / 48 / 128)
converter/                # ローカル / Docker・Cloudflare 用 .key -> .pdf 変換サーバー
tests/                    # Deno ユニットテスト
scripts/                  # パッケージングスクリプト
```

## インストール（開発者モード）

- **Chrome / Edge**: `chrome://extensions`（または `edge://extensions`）でデベロッパーモードを有効にし、「パッケージ化されていない拡張機能を読み込む」から `source_code/` を選択します。
- **Firefox**: `about:debugging#/runtime/this-firefox` で「一時的なアドオンを読み込む」から `source_code/manifest.json` を選択します。

## 開発・検証コマンド

```sh
deno task check    # フォーマットチェック + lint + テスト一括実行
deno task test     # ユニットテスト実行
deno task package  # dist/ へ配布用 ZIP を生成
```
