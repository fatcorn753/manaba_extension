// content/preview_manager.js — manaba の資料プレビューを複数ウィンドウで同時に開けるようにする制御

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  const DEFAULT_WINDOW_FEATURES =
    "toolbar=no,location=no,directories=no,status=no,menubar=no,scrollbars=yes,resizable=yes,width=1042,height=800";

  /**
   * manaba 標準の単一ポップアップ（windowName = null）を固有ウィンドウ名で開くよう補完するクラス
   */
  class ManabaPreviewManager {
    /**
     * @param {object} config
     * @param {{
     *   documentRef?: Document,
     *   locationRef?: Location,
     *   openWindow?: typeof window.open,
     *   windowFeatures?: string
     * }} [options]
     */
    constructor(config, options = {}) {
      this.config = config;
      this.doc = options.documentRef || globalThis.document;
      this.loc = options.locationRef || globalThis.location;
      this.openWindow = options.openWindow || globalThis.open?.bind(globalThis);
      this.windowFeatures = options.windowFeatures || DEFAULT_WINDOW_FEATURES;
      this.enabled = true;
      this.windowSeq = 0;
      this.boundClickHandler = (event) => this.#onDocumentClick(event);
    }

    init(settings) {
      this.enabled = Boolean(settings.multiPreviewEnabled ?? true);
      this.doc?.addEventListener?.("click", this.boundClickHandler, true);
    }

    updateSettings(settings) {
      this.enabled = Boolean(settings.multiPreviewEnabled ?? true);
    }

    destroy() {
      this.doc?.removeEventListener?.("click", this.boundClickHandler, true);
    }

    /**
     * プレビュー URL を固有ウィンドウ名（同時複数表示対応）で開く
     * @param {string} url
     * @returns {Window | null}
     */
    openPreviewWindow(url) {
      if (typeof this.openWindow !== "function") return null;
      const targetName = this.enabled
        ? `manaba_ext_preview_${++this.windowSeq}`
        : "manaba_ext_preview_single";
      return this.openWindow(url, targetName, this.windowFeatures);
    }

    /**
     * クリックされた要素から manaba プレビューボタンの遷移先 URL を解決する
     * @param {Element | null} target
     * @param {string} pageUrl
     * @returns {string}
     */
    static resolvePreviewUrl(target, pageUrl) {
      const control = target?.closest?.(
        'input[type="image"], button, a[href], input[type="button"]',
      );
      if (!control || control.dataset?.manabaExtAction) {
        return "";
      }

      const onclickAttr = String(control.getAttribute?.("onclick") || "").trim();
      if (!onclickAttr) return "";

      // 1. report_* 等で使われる openpreviewwindow(rptdataid, browserpreview)
      const reportMatch = onclickAttr.match(
        /openpreviewwindow\s*\(\s*['"]?(\d+)['"]?\s*(?:,\s*(true|false))?\s*\)/i,
      );
      if (reportMatch) {
        const rptdataid = reportMatch[1];
        const isBrowser = reportMatch[2] ? reportMatch[2].toLowerCase() === "true" : true;
        const view = isBrowser ? "browserpreview" : "htmlpreview";
        const parsedPage = new URL(pageUrl || "https://cit.manaba.jp/ct/");
        const basePath = parsedPage.pathname.replace(/\/$/, "");
        return new URL(`${basePath}_${rptdataid}?view=${view}`, parsedPage.origin).href;
      }

      // 2. page_* 等の inlineattachment で使われる window.open(this.title, null, ...)
      if (/window\.open\s*\(\s*this\.title\b/i.test(onclickAttr)) {
        const titleUrl = String(control.getAttribute?.("title") || control.title || "").trim();
        if (titleUrl && /\?view=(?:browser|html)preview/i.test(titleUrl)) {
          return new URL(titleUrl, pageUrl).href;
        }
      }

      // 3. リテラル URL を渡す window.open('...?view=browserpreview', null, ...)
      const literalMatch = onclickAttr.match(
        /window\.open\s*\(\s*(['"])([^'"]+\?view=(?:browser|html)preview[^'"]*)\1/i,
      );
      if (literalMatch?.[2]) {
        return new URL(literalMatch[2], pageUrl).href;
      }

      return "";
    }

    #onDocumentClick(event) {
      if (!this.enabled) return;
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

      const pageUrl = this.loc?.href || "https://cit.manaba.jp/ct/";
      const previewUrl = ManabaPreviewManager.resolvePreviewUrl(event.target, pageUrl);
      if (!previewUrl) return;

      event.preventDefault();
      event.stopPropagation?.();
      event.stopImmediatePropagation?.();
      this.openPreviewWindow(previewUrl);
    }
  }

  root.ManabaPreviewManager = ManabaPreviewManager;
})();
