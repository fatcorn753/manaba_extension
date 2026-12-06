// shared/key_converter.js — .key ファイルの PDF 変換オーケストレータ（ローカル優先・外部エンドポイント補完）

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  const EMBEDDED_PDF_PATHS = ["QuickLook/Preview.pdf", "Preview.pdf"];

  /**
   * Apple Keynote (.key) バイト列を PDF バイト列へ変換するクラス
   */
  class KeynoteConverter {
    /**
     * @param {{ fetchImpl?: typeof fetch }} [options]
     */
    constructor(options = {}) {
      this.fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
    }

    /**
     * バイト列が有効な PDF ヘッダを持つか確認する
     * @param {Uint8Array | null | undefined} bytes
     * @returns {boolean}
     */
    static isValidPdfBytes(bytes) {
      if (!(bytes instanceof Uint8Array) || bytes.length < PDF_MAGIC.length) {
        return false;
      }
      return PDF_MAGIC.every((byte, idx) => bytes[idx] === byte);
    }

    /**
     * 外部/ローカル変換サーバー URL の妥当性を検証する（空文字は未設定として許容）
     * @param {string} urlString
     * @returns {boolean}
     */
    static isValidEndpointUrl(urlString) {
      const trimmed = String(urlString || "").trim();
      if (!trimmed) return true;
      try {
        const parsed = new URL(trimmed);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    }

    /**
     * .key バイト列を PDF へ変換する
     * 1. ローカル ZIP 解析による QuickLook/Preview.pdf 抽出
     * 2. 任意設定の変換サーバー（ローカルまたは Cloudflare 等）
     * 3. 拡張機能内蔵の純 JS .iwa レンダラによるブラウザ内 PDF 化（サーバー不要）
     * @param {Uint8Array} keyBytes
     * @param {{ filename?: string, converterEndpointUrl?: string }} [options]
     * @returns {Promise<{ ok: boolean, pdfBytes?: Uint8Array, source?: string, pageCount?: number, reason?: string }>}
     */
    async convert(keyBytes, options = {}) {
      if (!(keyBytes instanceof Uint8Array)) {
        if (ArrayBuffer.isView(keyBytes) && keyBytes.byteLength > 0) {
          keyBytes = new Uint8Array(keyBytes.buffer, keyBytes.byteOffset, keyBytes.byteLength);
        } else {
          return { ok: false, reason: "empty_input" };
        }
      }
      if (keyBytes.length === 0) {
        return { ok: false, reason: "empty_input" };
      }

      // .pptx は key2pdf 内蔵の pptx レンダラでブラウザ内変換する (サーバー・内蔵 Preview 抽出は使わない)
      if (/\.pptx$/i.test(String(options.filename || ""))) {
        return await this.#tryRenderPptxPdf(keyBytes);
      }

      // すでに PDF として取得できている場合はそのまま返す
      if (KeynoteConverter.isValidPdfBytes(keyBytes)) {
        return { ok: true, pdfBytes: keyBytes, source: "already-pdf" };
      }

      // Stage 1: ローカル ZIP 内の内蔵 Preview.pdf を抽出
      const embeddedResult = await this.#tryExtractEmbeddedPdf(keyBytes);
      if (embeddedResult.ok) {
        return embeddedResult;
      }

      // Stage 2: 任意設定されたローカル/Cloudflare 変換サーバーへ送信
      const endpointUrl = String(options.converterEndpointUrl || "").trim();
      const endpointResult = endpointUrl && KeynoteConverter.isValidEndpointUrl(endpointUrl)
        ? await this.#tryConvertViaEndpoint(
          keyBytes,
          options.filename || "presentation.key",
          endpointUrl,
        )
        : null;
      if (endpointResult?.ok) {
        return endpointResult;
      }

      // Stage 3: 拡張機能内蔵の純 JS .iwa レンダラでブラウザ内 PDF 変換（サーバー不要）
      const iworkResult = await this.#tryRenderIworkPdf(keyBytes);
      if (iworkResult.ok) {
        return iworkResult;
      }

      return {
        ok: false,
        reason: endpointResult?.reason ||
          (iworkResult.reason && iworkResult.reason !== "iwork_renderer_unavailable"
            ? iworkResult.reason
            : embeddedResult.reason) ||
          "embedded_preview_not_found",
      };
    }

    async #tryRenderPptxPdf(pptxBytes) {
      const engine = globalThis.Key2Pdf?.Key2Pdf;
      if (!engine?.renderPptxToPdf) {
        return { ok: false, reason: "pptx_renderer_unavailable" };
      }
      try {
        const rendered = await engine.renderPptxToPdf(pptxBytes);
        if (!rendered?.ok || !KeynoteConverter.isValidPdfBytes(rendered.pdfBytes)) {
          return { ok: false, reason: rendered?.reason || "pptx_render_failed" };
        }
        return {
          ok: true,
          pdfBytes: rendered.pdfBytes,
          source: "pptx-renderer",
          pageCount: rendered.pageCount,
        };
      } catch (err) {
        return {
          ok: false,
          reason: `pptx_render_error:${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    async #tryRenderIworkPdf(keyBytes) {
      const IworkPdfRenderer = root.IworkPdfRenderer;
      if (!IworkPdfRenderer?.renderKeyToPdf) {
        return { ok: false, reason: "iwork_renderer_unavailable" };
      }

      try {
        const rendered = await IworkPdfRenderer.renderKeyToPdf(keyBytes);
        if (!rendered?.ok || !KeynoteConverter.isValidPdfBytes(rendered.pdfBytes)) {
          return { ok: false, reason: rendered?.reason || "iwork_render_failed" };
        }
        return {
          ok: true,
          pdfBytes: rendered.pdfBytes,
          source: "iwork-renderer",
          pageCount: rendered.pageCount,
        };
      } catch (err) {
        return {
          ok: false,
          reason: `iwork_render_error:${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    async #tryExtractEmbeddedPdf(keyBytes) {
      const ZipReader = root.ZipReader;
      if (!ZipReader) {
        return { ok: false, reason: "zip_reader_unavailable" };
      }

      let reader;
      try {
        reader = new ZipReader(keyBytes);
      } catch {
        return { ok: false, reason: "invalid_key_archive" };
      }

      for (const candidatePath of EMBEDDED_PDF_PATHS) {
        const extracted = await reader.readEntry(candidatePath);
        if (KeynoteConverter.isValidPdfBytes(extracted)) {
          return {
            ok: true,
            pdfBytes: extracted,
            source: "embedded-preview",
          };
        }
      }

      // サブフォルダ内の Preview.pdf も念のため検索
      const suffixEntry = reader.listEntries().find((entry) =>
        /(?:^|\/)preview\.pdf$/i.test(entry.name)
      );
      if (suffixEntry) {
        const extracted = await reader.extractEntry(suffixEntry);
        if (KeynoteConverter.isValidPdfBytes(extracted)) {
          return {
            ok: true,
            pdfBytes: extracted,
            source: "embedded-preview",
          };
        }
      }

      return { ok: false, reason: "embedded_preview_not_found" };
    }

    async #tryConvertViaEndpoint(keyBytes, filename, endpointUrl) {
      if (typeof this.fetchImpl !== "function") {
        return { ok: false, reason: "fetch_unavailable" };
      }

      try {
        const formData = new FormData();
        formData.append(
          "file",
          new Blob([keyBytes], { type: "application/vnd.apple.keynote" }),
          filename,
        );

        const response = await this.fetchImpl(endpointUrl, {
          method: "POST",
          body: formData,
        });
        if (!response.ok) {
          return { ok: false, reason: `endpoint_http_${response.status}` };
        }

        const pdfBytes = new Uint8Array(await response.arrayBuffer());
        if (!KeynoteConverter.isValidPdfBytes(pdfBytes)) {
          return { ok: false, reason: "endpoint_invalid_pdf" };
        }

        return {
          ok: true,
          pdfBytes,
          source: "endpoint",
        };
      } catch (err) {
        return {
          ok: false,
          reason: `endpoint_error:${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
  }

  root.KeynoteConverter = KeynoteConverter;
})();
