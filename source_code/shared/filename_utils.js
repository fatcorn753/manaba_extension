// shared/filename_utils.js — ファイル名の正規化・拡張子処理・サニタイズユーティリティ

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  // Windows / macOS / 一般ファイルシステムで禁止・問題になりやすい文字
  // deno-lint-ignore no-control-regex
  const FORBIDDEN_FILENAME_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;
  const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  const CONTENT_DISPOSITION_UTF8 = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i;
  const CONTENT_DISPOSITION_CONT_PART = /filename\*(\d+)\*?\s*=\s*([^;\r\n]+)/gi;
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
      if (/\.(?:key|pptx)$/i.test(base)) {
        return base.replace(/\.(?:key|pptx)$/i, ".pdf");
      }
      if (/\.pdf$/i.test(base)) {
        return base;
      }
      return `${base}.pdf`;
    }

    /**
     * 元のスライドファイル名から、埋め込み動画の保存名 (例: 講義_slide3_video1.mp4) を作る
     * @param {string} sourceFilename
     * @param {number} slide 1 始まりのスライド番号
     * @param {number} index 1 始まりの通し番号
     * @param {string} ext 拡張子 (ドット無し)
     * @param {string} [kind]
     * @returns {string}
     */
    static toMediaFilename(sourceFilename, slide, index, ext, kind = "video") {
      const { filename: safe } = FilenameUtils.sanitizeFilename(sourceFilename || "presentation");
      const stem = (safe || "presentation").replace(/\.[^./\\]+$/, "");
      const safeExt = String(ext || "mp4").replace(/[^a-z0-9]/gi, "").toLowerCase() || "mp4";
      return `${stem}_slide${slide}_${kind}${index}.${safeExt}`;
    }

    /**
     * 埋め込みメディアをまとめる ZIP のファイル名 (例: 講義_media.zip) を作る
     * @param {string} sourceFilename
     * @returns {string}
     */
    static toMediaZipFilename(sourceFilename) {
      const { filename: safe } = FilenameUtils.sanitizeFilename(sourceFilename || "presentation");
      const stem = (safe || "presentation").replace(/\.[^./\\]+$/, "");
      return `${stem}_media.zip`;
    }

    /**
     * パスや URL 文字列が指定拡張子で終わるか判定する
     * @param {string} value
     * @param {string} extension
     * @returns {boolean}
     */
    static hasExtensionInNameOrUrl(value, extension) {
      const text = String(value || "").trim();
      if (!text) return false;
      const ext = String(extension || "").trim().replace(/^\./, "");
      if (!ext) return false;
      const withoutQuery = text.split(/[?#]/)[0];
      const escaped = ext.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`\\.${escaped}$`, "i").test(withoutQuery);
    }

    /**
     * パスや URL 文字列から .key ファイルかどうか判定する
     * @param {string} value
     * @returns {boolean}
     */
    static isKeyFileNameOrUrl(value) {
      return FilenameUtils.hasExtensionInNameOrUrl(value, "key");
    }

    /**
     * パスや URL 文字列から PDF 変換対象 (.key / .pptx) かどうか判定する
     * @param {string} value
     * @returns {boolean}
     */
    static isConvertibleSlideNameOrUrl(value) {
      return FilenameUtils.hasExtensionInNameOrUrl(value, "key") ||
        FilenameUtils.hasExtensionInNameOrUrl(value, "pptx");
    }

    /**
     * パスや URL 文字列から .pdf ファイルかどうか判定する
     * @param {string} value
     * @returns {boolean}
     */
    static isPdfFileNameOrUrl(value) {
      return FilenameUtils.hasExtensionInNameOrUrl(value, "pdf");
    }

    /**
     * Content-Disposition ヘッダ値からファイル名を抽出する（RFC 5987 / RFC 2231 継続形式対応）
     * @param {string} headerValue
     * @returns {string}
     */
    static extractFilenameFromContentDisposition(headerValue) {
      const value = String(headerValue || "");
      if (!value) return "";

      const utf8Match = value.match(CONTENT_DISPOSITION_UTF8);
      if (utf8Match?.[1]) {
        const raw = utf8Match[1].trim().replace(/^"|"$/g, "");
        try {
          return decodeURIComponent(raw);
        } catch {
          return raw;
        }
      }

      // RFC 2231 継続形式 (例: manaba の filename*0*=utf-8''10.%20API.key)
      const parts = [];
      for (const match of value.matchAll(CONTENT_DISPOSITION_CONT_PART)) {
        parts.push({
          index: Number(match[1]),
          raw: match[2].trim().replace(/^"|"$/g, ""),
        });
      }
      if (parts.length > 0) {
        parts.sort((a, b) => a.index - b.index);
        const joined = parts
          .map((p) => p.raw.replace(/^(?:UTF-8|utf-8)''/i, ""))
          .join("");
        try {
          return decodeURIComponent(joined);
        } catch {
          return joined;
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
