// content/key_downloader.js — manaba 上の .key ファイルダウンロードを検知し PDF へ変換して保存

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  /**
   * <a> リンクからの .key ダウンロードをインターセプトし PDF 変換するクラス
   */
  class ManabaKeyDownloader {
    /**
     * @param {object} config
     * @param {object} uiManager
     * @param {{ documentRef?: Document, fetchImpl?: typeof fetch }} [options]
     */
    constructor(config, uiManager, options = {}) {
      this.config = config;
      this.ui = uiManager;
      this.doc = options.documentRef || globalThis.document;
      this.fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
      this.settings = { ...config.defaults };
      this.converter = new root.KeynoteConverter({ fetchImpl: this.fetchImpl });
      this.boundClickHandler = (event) => this.#onDocumentClick(event);
    }

    init(settings) {
      this.settings = { ...this.config.defaults, ...settings };
      this.doc?.addEventListener("click", this.boundClickHandler, true);
    }

    updateSettings(settings) {
      this.settings = { ...this.config.defaults, ...settings };
    }

    destroy() {
      this.doc?.removeEventListener("click", this.boundClickHandler, true);
    }

    /**
     * クリック対象リンクから .key ファイル名候補を抽出する
     * @param {HTMLAnchorElement} anchor
     * @returns {string}
     */
    static detectKeyFilename(anchor) {
      if (!anchor) return "";
      const candidates = [
        anchor.getAttribute("download"),
        anchor.textContent?.trim(),
        root.FilenameUtils.extractFilenameFromUrl(anchor.href),
      ];
      for (const candidate of candidates) {
        if (candidate && root.FilenameUtils.isKeyFileNameOrUrl(candidate)) {
          return candidate.trim();
        }
      }
      return "";
    }

    #onDocumentClick(event) {
      if (!this.settings.alwaysConvertKeyToPdf) return;
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      const target = event.target;
      const anchor = target?.closest?.("a[href]");
      if (!anchor || anchor.dataset.manabaExtBypass === "true") return;

      const keyFilename = ManabaKeyDownloader.detectKeyFilename(anchor);
      if (!keyFilename) return;

      event.preventDefault();
      event.stopPropagation();

      this.downloadAndConvert(anchor.href, keyFilename).catch((err) => {
        this.ui.showFormattedToast(
          this.config.ui.keyFallbackDownloadNotice,
          { filename: keyFilename },
          "error",
        );
        console.error("[manaba-ext] Key download conversion error:", err);
      });
    }

    /**
     * .key を取得しローカル/設定済みエンドポイントで PDF 化して保存する
     * @param {string} url
     * @param {string} sourceFilename
     */
    async downloadAndConvert(url, sourceFilename) {
      const pdfFilename = root.FilenameUtils.toPdfFilename(sourceFilename);
      this.ui.showFormattedToast(
        this.config.ui.keyConvertingNotice,
        { filename: sourceFilename },
        "info",
      );

      // バックグラウンド側の重複インターセプトを抑制
      await root.BrowserApi.sendMessage({
        type: "MARK_BYPASS_DOWNLOAD",
        url,
      }).catch(() => {});

      const response = await this.fetchImpl(url, { credentials: "include" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const keyBytes = new Uint8Array(await response.arrayBuffer());

      // Stage 1: コンテンツ内でローカル ZIP 抽出 or 内蔵 .iwa レンダラを優先実行（外部送信なし）
      let result = await this.converter.convert(keyBytes, {
        filename: sourceFilename,
        converterEndpointUrl: "",
      });

      // Stage 2: 外部/ローカル変換エンドポイントが設定されていれば CORS 回避のため background 経由で変換
      if (this.settings.converterEndpointUrl && result.source !== "embedded-preview") {
        const bgResult = await root.BrowserApi.sendMessage({
          type: "CONVERT_KEY_BYTES",
          filename: sourceFilename,
          bytesBase64: root.BrowserApi.bytesToBase64(keyBytes),
        });
        if (bgResult?.ok && bgResult.pdfBase64) {
          result = {
            ok: true,
            source: bgResult.source || "endpoint",
            pdfBytes: root.BrowserApi.base64ToBytes(bgResult.pdfBase64),
          };
        }
      }

      if (result.ok && result.pdfBytes) {
        this.#triggerBlobDownload(result.pdfBytes, pdfFilename, "application/pdf");
        const noticeTpl = result.source === "endpoint"
          ? this.config.ui.keyConvertedEndpointNotice
          : result.source === "iwork-renderer"
          ? (this.config.ui.keyConvertedIworkNotice || this.config.ui.keyConvertedEmbeddedNotice)
          : this.config.ui.keyConvertedEmbeddedNotice;
        this.ui.showFormattedToast(noticeTpl, { filename: pdfFilename }, "info");
        return { ok: true, filename: pdfFilename, source: result.source };
      }

      this.ui.showFormattedToast(
        this.config.ui.keyConvertUnsupportedNotice,
        { filename: sourceFilename },
        "warning",
      );

      if (this.settings.keepOriginalKeyOnFail) {
        this.ui.showFormattedToast(
          this.config.ui.keyFallbackDownloadNotice,
          { filename: sourceFilename },
          "info",
        );
        await root.BrowserApi.sendMessage({
          type: "DOWNLOAD_ORIGINAL_KEY",
          url,
          filename: sourceFilename,
        });
      }

      return { ok: false, reason: result.reason };
    }

    #triggerBlobDownload(bytes, filename, mimeType) {
      const blob = new Blob([bytes], { type: mimeType });
      const blobUrl = URL.createObjectURL(blob);
      const link = this.doc.createElement("a");
      link.href = blobUrl;
      link.download = filename;
      link.dataset.manabaExtBypass = "true";
      this.doc.body.appendChild(link);
      link.click();
      link.remove();
      globalThis.setTimeout(() => {
        URL.revokeObjectURL(blobUrl);
      }, 10_000);
    }
  }

  root.ManabaKeyDownloader = ManabaKeyDownloader;
})();
