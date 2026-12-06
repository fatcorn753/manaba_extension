// content/key_downloader.js — manaba 上の .key ファイルダウンロードを検知し PDF へ変換して保存

(() => {
  const MEDIA_MIME = {
    mp4: "video/mp4",
    m4v: "video/x-m4v",
    mov: "video/quicktime",
    wmv: "video/x-ms-wmv",
    avi: "video/x-msvideo",
    mpg: "video/mpeg",
    mpeg: "video/mpeg",
    webm: "video/webm",
    mkv: "video/x-matroska",
    m4a: "audio/mp4",
    mp3: "audio/mpeg",
    wav: "audio/wav",
    wma: "audio/x-ms-wma",
    aac: "audio/aac",
    ogg: "audio/ogg",
    flac: "audio/flac",
  };

  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  /**
   * <a> リンクからの .key ダウンロードをインターセプトし PDF 変換するクラス
   */
  class ManabaKeyDownloader {
    /**
     * @param {object} config
     * @param {object} uiManager
     * @param {{
     *   documentRef?: Document,
     *   locationRef?: Location,
     *   fetchImpl?: typeof fetch,
     *   previewManager?: object,
     *   openWindow?: typeof window.open
     * }} [options]
     */
    constructor(config, uiManager, options = {}) {
      this.config = config;
      this.ui = uiManager;
      this.doc = options.documentRef || globalThis.document;
      this.loc = options.locationRef || globalThis.location;
      this.fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
      this.previewManager = options.previewManager || null;
      this.openWindow = options.openWindow || globalThis.open?.bind(globalThis);
      this.settings = { ...config.defaults };
      this.converter = new root.KeynoteConverter({ fetchImpl: this.fetchImpl });
      this.conversionCache = new Map(); // normalizedUrl -> Promise<ConversionRecord>
      this.resolvedCache = new Map(); // normalizedUrl -> ConversionRecord
      this.preloadQueue = Promise.resolve();
      this.observer = null;
      this.scanTimer = null;
      this.boundClickHandler = (event) => this.#onDocumentClick(event);
    }

    init(settings) {
      this.settings = { ...this.config.defaults, ...settings };
      this.doc?.addEventListener("click", this.boundClickHandler, true);
      if (this.#isAnyConversionEnabled()) {
        this.preloadKeyLinks();
        this.#startObserver();
      }
    }

    updateSettings(settings) {
      const prevEnabled = this.#isAnyConversionEnabled();
      this.settings = { ...this.config.defaults, ...settings };
      if (!this.#isAnyConversionEnabled()) {
        this.#stopObserver();
        this.removeInjectedPreviewButtons();
      } else if (!prevEnabled) {
        this.preloadKeyLinks();
        this.#startObserver();
      }
    }

    destroy() {
      this.#stopObserver();
      this.doc?.removeEventListener("click", this.boundClickHandler, true);
      this.removeInjectedPreviewButtons();
      for (const record of this.resolvedCache.values()) {
        if (record.blobUrl && typeof URL?.revokeObjectURL === "function") {
          URL.revokeObjectURL(record.blobUrl);
        }
      }
      this.resolvedCache.clear();
      this.conversionCache.clear();
    }

    #startObserver() {
      if (this.observer || typeof MutationObserver !== "function" || !this.doc?.body) return;
      this.observer = new MutationObserver((mutations) => {
        if (!this.#isAnyConversionEnabled()) return;
        const hasExternal = mutations.some((m) =>
          ManabaKeyDownloader.#hasExternalNodes(m.addedNodes)
        );
        if (!hasExternal) return;
        if (this.scanTimer !== null) return;
        this.scanTimer = globalThis.setTimeout(() => {
          this.scanTimer = null;
          if (this.#isAnyConversionEnabled()) {
            this.preloadKeyLinks();
          }
        }, 150);
      });
      this.observer.observe(this.doc.body, { childList: true, subtree: true });
    }

    #stopObserver() {
      if (this.scanTimer !== null) {
        globalThis.clearTimeout(this.scanTimer);
        this.scanTimer = null;
      }
      this.observer?.disconnect();
      this.observer = null;
    }

    static #hasExternalNodes(nodeList) {
      if (!nodeList || nodeList.length === 0) return false;
      for (const node of nodeList) {
        if (node?.nodeType !== 1) continue;
        if (!node.dataset?.manabaExtAction && !node.dataset?.manabaExtDialog) {
          return true;
        }
      }
      return false;
    }

    removeInjectedPreviewButtons() {
      this.doc?.querySelectorAll?.(
        '[data-manaba-ext-action="preview"]:not([data-manaba-ext-preview-kind="pdf"])',
      ).forEach((el) => el.remove());
      this.doc?.querySelectorAll?.("[data-manaba-ext-key-preview-bound]").forEach((el) => {
        delete el.dataset.manabaExtKeyPreviewBound;
      });
    }

    /**
     * ページ内の .key リンクを走査し、バックグラウンドで事前 PDF 変換してプレビューボタンを付与する
     */
    preloadKeyLinks() {
      if (!this.#isAnyConversionEnabled() || typeof this.doc?.querySelectorAll !== "function") {
        return;
      }

      const anchors = this.doc.querySelectorAll("a[href]");
      const baseHref = this.loc?.href || "https://cit.manaba.jp/ct/";
      const byUrl = new Map();

      for (const anchor of anchors) {
        if (anchor.dataset?.manabaExtBypass === "true") continue;
        const filename = ManabaKeyDownloader.detectKeyFilename(anchor);
        if (!filename || !this.#isConversionEnabledFor(filename)) continue;

        let normalizedUrl = "";
        try {
          normalizedUrl = new URL(anchor.getAttribute?.("href") || anchor.href, baseHref).href;
        } catch {
          continue;
        }

        const existing = byUrl.get(normalizedUrl);
        const hasText = Boolean(String(anchor.textContent || "").trim());
        if (!existing || (!existing.hasText && hasText)) {
          byUrl.set(normalizedUrl, { anchor, filename, hasText });
        }
      }

      for (const [url, entry] of byUrl.entries()) {
        const { anchor, filename } = entry;
        if (anchor.dataset?.manabaExtKeyPreviewBound === "true") continue;
        if (anchor.dataset) anchor.dataset.manabaExtKeyPreviewBound = "true";

        const previewBtn = this.#createPreviewButton();
        if (typeof anchor.insertAdjacentElement === "function") {
          anchor.insertAdjacentElement("afterend", previewBtn);
        }

        const conversionPromise = this.#enqueuePreload(url, filename);
        previewBtn.addEventListener("click", () => {
          this.#handlePreviewButtonClick(url, filename, previewBtn);
        });

        conversionPromise.then((record) => {
          this.#syncPreviewButtonState(previewBtn, filename, record);
          if (record.ok && anchor.dataset) {
            anchor.dataset.manabaExtConvertedPdf = "true";
          }
        });
      }

      this.observer?.takeRecords?.();
    }

    #createPreviewButton() {
      if (typeof this.ui?.createPreviewButton === "function") {
        const btn = this.ui.createPreviewButton();
        btn.dataset.manabaExtPreviewKind = "key";
        return btn;
      }
      const btn = this.doc.createElement("button");
      btn.type = "button";
      btn.className = "manaba-ext-preview-btn";
      btn.dataset.manabaExtAction = "preview";
      btn.dataset.manabaExtPreviewKind = "key";
      btn.dataset.state = "loading";
      btn.textContent = this.config.ui.keyPreviewLoadingLabel || "PDF準備中…";
      btn.title = this.config.ui.keyPreviewLoadingTitle || "";
      return btn;
    }

    #syncPreviewButtonState(btn, sourceFilename, record) {
      const pdfFilename = root.FilenameUtils.toPdfFilename(sourceFilename);
      if (record.ok && record.blobUrl) {
        btn.dataset.state = "ready";
        btn.textContent = this.config.ui.keyPreviewReadyLabel || "PDF表示";
        const titleTpl = this.config.ui.keyPreviewReadyTitle || "{filename}";
        btn.title = titleTpl.replaceAll("{filename}", pdfFilename);
      } else {
        console.warn("[manaba-ext] Key preload conversion failed:", sourceFilename, record.reason);
        btn.dataset.state = "error";
        btn.textContent = this.config.ui.keyPreviewFailedLabel || "PDF変換不可";
        const failTpl = this.config.ui.keyPreviewFailedTitle || "";
        btn.title = failTpl.replaceAll("{reason}", record.reason || "unknown");
      }
    }

    #openPdfPreviewWindow(url) {
      if (typeof this.previewManager?.openPreviewWindow === "function") {
        return this.previewManager.openPreviewWindow(url);
      }
      if (typeof this.openWindow === "function") {
        return this.openWindow(
          url,
          `manaba_ext_key_preview_${Date.now()}`,
          "toolbar=no,location=no,directories=no,status=no,menubar=no,scrollbars=yes,resizable=yes,width=1042,height=800",
        );
      }
      return null;
    }

    #handlePreviewButtonClick(url, sourceFilename, btn) {
      const resolved = this.resolvedCache.get(url);
      if (resolved?.ok && resolved.blobUrl) {
        this.#openPdfPreviewWindow(resolved.blobUrl);
        return;
      }

      // 失敗後にクリックされた場合は再変換を試行
      if (!resolved || !resolved.ok) {
        if (resolved && !resolved.ok) {
          this.conversionCache.delete(url);
          this.resolvedCache.delete(url);
          btn.dataset.state = "loading";
          btn.textContent = this.config.ui.keyPreviewLoadingLabel || "PDF準備中…";
        }
      }

      // ポップアップブロック回避のためユーザー操作内で同期的にウィンドウを確保
      const pendingWin = this.#openPdfPreviewWindow("about:blank");
      this.#getOrConvertKey(url, sourceFilename).then((record) => {
        this.#syncPreviewButtonState(btn, sourceFilename, record);
        if (record.ok && record.blobUrl) {
          if (pendingWin && pendingWin.location) {
            pendingWin.location.href = record.blobUrl;
          } else {
            this.#openPdfPreviewWindow(record.blobUrl);
          }
          return;
        }
        pendingWin?.close?.();
        this.ui?.showFormattedToast?.(
          this.config.ui.keyConvertUnsupportedNotice,
          { filename: sourceFilename },
          "warning",
        );
      }).catch(() => {
        pendingWin?.close?.();
      });
    }

    #enqueuePreload(url, sourceFilename) {
      if (this.conversionCache.has(url)) {
        return this.conversionCache.get(url);
      }
      let resolvePromise;
      const entryPromise = new Promise((resolve) => {
        resolvePromise = resolve;
      });
      this.conversionCache.set(url, entryPromise);

      this.preloadQueue = this.preloadQueue.then(async () => {
        const record = await this.#performFetchAndConvert(url, sourceFilename);
        this.resolvedCache.set(url, record);
        resolvePromise(record);
      }).catch((err) => {
        const failRecord = {
          ok: false,
          reason: err instanceof Error ? err.message : String(err),
        };
        this.resolvedCache.set(url, failRecord);
        resolvePromise(failRecord);
      });

      return entryPromise;
    }

    #getOrConvertKey(url, sourceFilename) {
      if (this.conversionCache.has(url)) {
        return this.conversionCache.get(url);
      }
      const promise = this.#performFetchAndConvert(url, sourceFilename).then((record) => {
        this.resolvedCache.set(url, record);
        return record;
      });
      this.conversionCache.set(url, promise);
      return promise;
    }

    async #performFetchAndConvert(url, sourceFilename) {
      const fetched = await this.#fetchKeyBytes(url);
      if (!fetched.ok) {
        return { ok: false, reason: fetched.reason };
      }
      const keyBytes = fetched.bytes;

      // Stage 1: ローカル ZIP 抽出 or 内蔵 .iwa レンダラを優先実行（外部送信なし）
      let result = await this.converter.convert(keyBytes, {
        filename: sourceFilename,
        converterEndpointUrl: "",
      });

      // Stage 2: 外部/ローカル変換エンドポイントが設定されていれば background 経由で高忠実度変換
      if (this.settings.converterEndpointUrl && result.source !== "embedded-preview") {
        const bgResult = await root.BrowserApi.sendMessage({
          type: "CONVERT_KEY_BYTES",
          filename: sourceFilename,
          bytesBase64: root.BrowserApi.bytesToBase64(keyBytes),
        }).catch(() => null);
        if (bgResult?.ok && bgResult.pdfBase64) {
          result = {
            ok: true,
            source: bgResult.source || "endpoint",
            pdfBytes: root.BrowserApi.base64ToBytes(bgResult.pdfBase64),
          };
        }
      }

      if (result.ok && result.pdfBytes) {
        const blobUrl = typeof URL?.createObjectURL === "function"
          ? URL.createObjectURL(new Blob([result.pdfBytes], { type: "application/pdf" }))
          : "";
        return {
          ok: true,
          pdfBytes: result.pdfBytes,
          blobUrl,
          source: result.source,
          pdfFilename: root.FilenameUtils.toPdfFilename(sourceFilename),
        };
      }

      return { ok: false, reason: result.reason };
    }

    async #fetchKeyBytes(url) {
      let fetchFailReason = "";
      try {
        const response = await this.fetchImpl(url, { credentials: "include" });
        if (response?.ok) {
          if (typeof response.bytes === "function") {
            const direct = await response.bytes().catch(() => null);
            if (direct?.length > 0) {
              return { ok: true, bytes: Uint8Array.from(direct) };
            }
          }
          const ab = await response.arrayBuffer().catch(() => null);
          if (ab) {
            const view = new Uint8Array(ab);
            if (view.length > 0) {
              return { ok: true, bytes: view };
            }
            if (typeof globalThis.structuredClone === "function") {
              try {
                const cloned = globalThis.structuredClone(ab);
                const clonedView = new Uint8Array(cloned);
                if (clonedView.length > 0) {
                  return { ok: true, bytes: clonedView };
                }
              } catch {
                // fall through to background fetch
              }
            }
            fetchFailReason = `content_empty(byteLength=${ab.byteLength ?? "?"})`;
          } else {
            fetchFailReason = "content_null_arraybuffer";
          }
        } else {
          fetchFailReason = `content_http_${response?.status ?? "unknown"}`;
        }
      } catch (err) {
        fetchFailReason = `content_fetch_err:${err instanceof Error ? err.message : String(err)}`;
      }

      // Firefox Content Script 等で取得空振り・Xray 越境が生じた場合は background 側 fetch へフォールバック
      const bgRes = await root.BrowserApi.sendMessage({
        type: "FETCH_KEY_BYTES",
        url,
      }).catch((err) => ({
        ok: false,
        reason: `bg_msg_err:${err instanceof Error ? err.message : String(err)}`,
      }));
      if (bgRes?.ok && bgRes.bytesBase64) {
        const bytes = root.BrowserApi.base64ToBytes(bgRes.bytesBase64);
        if (bytes.length > 0) {
          return { ok: true, bytes };
        }
      }

      return {
        ok: false,
        reason: `${fetchFailReason || "empty_fetch"}|${bgRes?.reason || "bg_unavailable"}`,
      };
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
        if (candidate && root.FilenameUtils.isConvertibleSlideNameOrUrl(candidate)) {
          return candidate.trim();
        }
      }
      return "";
    }

    /** 拡張子ごとの変換 ON/OFF: .pptx は convertPptxToPdf、それ以外 (.key) は alwaysConvertKeyToPdf */
    #isConversionEnabledFor(filename) {
      if (root.FilenameUtils.hasExtensionInNameOrUrl(filename, "pptx")) {
        return this.settings.convertPptxToPdf ?? true;
      }
      return Boolean(this.settings.alwaysConvertKeyToPdf);
    }

    #isAnyConversionEnabled() {
      return Boolean(this.settings.alwaysConvertKeyToPdf) ||
        (this.settings.convertPptxToPdf ?? true);
    }

    #onDocumentClick(event) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      const target = event.target;
      const anchor = target?.closest?.("a[href]");
      if (!anchor || anchor.dataset.manabaExtBypass === "true") return;

      const keyFilename = ManabaKeyDownloader.detectKeyFilename(anchor);
      if (!keyFilename || !this.#isConversionEnabledFor(keyFilename)) return;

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
     * .key を取得（または事前変換キャッシュを再利用）して PDF として保存する
     * @param {string} url
     * @param {string} sourceFilename
     */
    async downloadAndConvert(url, sourceFilename) {
      const pdfFilename = root.FilenameUtils.toPdfFilename(sourceFilename);
      const baseHref = this.loc?.href || "https://cit.manaba.jp/ct/";
      let normalizedUrl = url;
      try {
        normalizedUrl = new URL(url, baseHref).href;
      } catch {
        // keep original url
      }

      if (!this.resolvedCache.get(normalizedUrl)?.ok) {
        this.ui.showFormattedToast(
          this.config.ui.keyConvertingNotice,
          { filename: sourceFilename },
          "info",
        );
      }

      // バックグラウンド側の重複インターセプトを抑制
      await root.BrowserApi.sendMessage({
        type: "MARK_BYPASS_DOWNLOAD",
        url,
      }).catch(() => {});

      const result = await this.#getOrConvertKey(normalizedUrl, sourceFilename);

      if (result.ok && result.pdfBytes) {
        this.#triggerBlobDownload(result.pdfBytes, pdfFilename, "application/pdf");
        const noticeTpl = result.source === "endpoint"
          ? this.config.ui.keyConvertedEndpointNotice
          : result.source === "iwork-renderer"
          ? (this.config.ui.keyConvertedIworkNotice || this.config.ui.keyConvertedEmbeddedNotice)
          : this.config.ui.keyConvertedEmbeddedNotice;
        this.ui.showFormattedToast(noticeTpl, { filename: pdfFilename }, "info");
        await this.#saveEmbeddedVideos(normalizedUrl, sourceFilename);
        return { ok: true, filename: pdfFilename, source: result.source };
      }

      this.ui.showFormattedToast(
        this.config.ui.keyConvertUnsupportedNotice,
        { filename: sourceFilename, reason: result.reason || "unknown" },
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

    /** .pptx に動画が埋め込まれていれば、設定が ON のとき無変換で別ファイルとして保存する */
    async #saveEmbeddedVideos(url, sourceFilename) {
      if (!this.settings.savePptxMedia) return;
      if (!root.FilenameUtils.hasExtensionInNameOrUrl(sourceFilename, "pptx")) return;
      const engine = globalThis.Key2Pdf?.Key2Pdf;
      if (!engine?.extractPptxMedia) return;
      const fetched = await this.#fetchKeyBytes(url);
      if (!fetched.ok) return;
      const extracted = await engine.extractPptxMedia(fetched.bytes, { includeAudio: true }).catch(
        () => null,
      );
      const media = extracted?.ok ? extracted.media : [];
      const zipped = this.settings.zipPptxMedia && media.length >= 2
        ? ManabaKeyDownloader.#tryZipMedia(media)
        : null;
      if (zipped) {
        const zipName = root.FilenameUtils.toMediaZipFilename(sourceFilename);
        this.#triggerBlobDownload(zipped, zipName, "application/zip");
      } else {
        media.forEach((m, i) => {
          const name = root.FilenameUtils.toMediaFilename(
            sourceFilename,
            m.slide,
            i + 1,
            m.ext,
            m.kind,
          );
          this.#triggerBlobDownload(
            m.bytes,
            name,
            MEDIA_MIME[m.ext] || "application/octet-stream",
          );
        });
      }
      if (media.length > 0) {
        this.ui.showFormattedToast(
          this.config.ui.pptxMediaSavedNotice,
          { filename: sourceFilename, count: String(media.length) },
          "info",
        );
      }
    }

    /** メディアを無圧縮 ZIP にまとめる。4GB 超などで作れなければ null (個別保存へ戻す) */
    static #tryZipMedia(media) {
      try {
        return root.ZipWriter.build(
          media.map((m, i) => ({
            name: `slide${m.slide}_${m.kind}${i + 1}.${m.ext}`,
            data: m.bytes,
          })),
        );
      } catch {
        return null;
      }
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
