// shared/filename_utils.js — ファイル名の正規化・拡張子処理・サニタイズユーティリティ

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  // Windows / macOS / 一般ファイルシステムで禁止・問題になりやすい文字
  // deno-lint-ignore no-control-regex
  const FORBIDDEN_FILENAME_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;
  const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  const CONTENT_DISPOSITION_UTF8 = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i;
  const CONTENT_DISPOSITION_PLAIN = /filename\s*=\s*"?([^";\r\n]+)"?/i;

  /**
   * ファイル名の検証・サニタイズ・拡張子置換を担うユーティリティクラス
   */
  class FilenameUtils {
    /**
     * ファイル名からベース名と拡張子（先頭ドット付き）を分離する
     * @param {string} filename
     * @returns {{ stem: string, ext: string }}
     */
    static splitExtension(filename) {
      const clean = String(filename || "").trim();
      const lastDot = clean.lastIndexOf(".");
      if (lastDot <= 0 || lastDot === clean.length - 1) {
        return { stem: clean, ext: "" };
      }
      return {
        stem: clean.slice(0, lastDot),
        ext: clean.slice(lastDot),
      };
    }

    /**
     * Windows / macOS 双方で安全なファイル名へサニタイズする
     * @param {string} rawName
     * @param {string} [fallbackExt=""]
     * @returns {{ filename: string, changed: boolean }}
     */
    static sanitizeFilename(rawName, fallbackExt = "") {
      const trimmed = String(rawName || "").trim();
      if (!trimmed) {
        return { filename: "", changed: false };
      }

      let sanitized = trimmed
        .replace(FORBIDDEN_FILENAME_CHARS, "_")
        .replace(/[. ]+$/g, "");

      if (!sanitized) {
        return { filename: "", changed: trimmed !== "" };
      }

      const { stem, ext } = FilenameUtils.splitExtension(sanitized);
      if (WINDOWS_RESERVED_NAMES.test(stem)) {
        sanitized = `_${stem}${ext}`;
      }

      // 拡張子が省略された場合、元の拡張子を補完する
      if (!ext && fallbackExt) {
        const normalizedExt = fallbackExt.startsWith(".") ? fallbackExt : `.${fallbackExt}`;
        sanitized = `${sanitized}${normalizedExt}`;
      }

      return {
        filename: sanitized,
        changed: sanitized !== trimmed,
      };
    }

    /**
     * .key ファイル名を .pdf ファイル名に変換する
     * @param {string} filename
     * @returns {string}
     */
    static toPdfFilename(filename) {
      const { filename: safe } = FilenameUtils.sanitizeFilename(filename || "presentation.key");
      const base = safe || "presentation.key";
      if (/\.key$/i.test(base)) {
        return base.replace(/\.key$/i, ".pdf");
      }
      if (/\.pdf$/i.test(base)) {
        return base;
      }
      return `${base}.pdf`;
    }

    /**
     * パスや URL 文字列から .key ファイルかどうか判定する
     * @param {string} value
     * @returns {boolean}
     */
    static isKeyFileNameOrUrl(value) {
      const text = String(value || "").trim();
      if (!text) return false;
      const withoutQuery = text.split(/[?#]/)[0];
      return /\.key$/i.test(withoutQuery);
    }

    /**
     * Content-Disposition ヘッダ値からファイル名を抽出する
     * @param {string} headerValue
     * @returns {string}
     */
    static extractFilenameFromContentDisposition(headerValue) {
      const value = String(headerValue || "");
      if (!value) return "";

      const utf8Match = value.match(CONTENT_DISPOSITION_UTF8);
      if (utf8Match?.[1]) {
        try {
          return decodeURIComponent(utf8Match[1].trim().replace(/^"|"$/g, ""));
        } catch {
          return utf8Match[1].trim().replace(/^"|"$/g, "");
        }
      }

      const plainMatch = value.match(CONTENT_DISPOSITION_PLAIN);
      if (plainMatch?.[1]) {
        return plainMatch[1].trim();
      }
      return "";
    }

    /**
     * URL パス末尾から推測されるファイル名を取得する
     * @param {string} urlString
     * @returns {string}
     */
    static extractFilenameFromUrl(urlString) {
      try {
        const parsed = new URL(urlString);
        const lastSegment = parsed.pathname.split("/").filter(Boolean).pop() || "";
        return decodeURIComponent(lastSegment);
      } catch {
        const clean = String(urlString || "").split(/[?#]/)[0];
        return clean.split("/").pop() || "";
      }
    }
  }

  root.FilenameUtils = FilenameUtils;
})();
