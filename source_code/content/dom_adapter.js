// content/dom_adapter.js — manaba 固有の DOM 抽出・フォームデータ構築アダプタ層

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  /**
   * manaba のレポート画面 DOM（締切日時・トークン・添付行・送信ボタン）を抽象化するアダプタ
   */
  class DomAdapter {
    /**
     * HTML 文字列を Document へパースする
     * @param {string} htmlText
     * @returns {Document}
     */
    static parseHtml(htmlText) {
      if (typeof DOMParser !== "function") {
        throw new Error("DOMParser is not available");
      }
      return new DOMParser().parseFromString(String(htmlText || ""), "text/html");
    }

    /**
     * ページ内のレポートテーブルから「受付終了日時」テキストを抽出する
     * @param {Document} doc
     * @param {object} config
     * @returns {string}
     */
    static extractDeadlineText(doc, config) {
      const keywords = config?.manaba?.deadlineHeaderKeywords || ["受付終了日時"];
      const tableSelector = (config?.manaba?.reportTableSelectors || ["table.stdlist"]).join(", ");
      const tables = doc?.querySelectorAll?.(tableSelector) || [];

      for (const table of tables) {
        const rows = table.querySelectorAll?.("tr") || [];
        for (const row of rows) {
          const header = row.querySelector?.("th");
          const cell = row.querySelector?.("td");
          if (!header || !cell) continue;
          const headerText = String(header.textContent || "").trim();
          if (keywords.some((kw) => headerText.includes(kw))) {
            return String(cell.textContent || "").trim();
          }
        }
      }
      return "";
    }

    /**
     * フォーム内の hidden input（SessionValue1 / SessionValue / manaba-form 等）をすべて抽出する
     * @param {Element | Document} scope
     * @returns {Array<[string, string]>}
     */
    static extractHiddenFields(scope) {
      const inputs = scope?.querySelectorAll?.('input[type="hidden"][name]') || [];
      const fields = [];
      for (const input of inputs) {
        const name = input.getAttribute?.("name") || input.name;
        if (!name) continue;
        fields.push([name, String(input.value ?? "")]);
      }
      return fields;
    }

    /**
     * アップロードフォームからアップロード実行用のアクション名とファイル入力名を抽出する
     * @param {HTMLFormElement} form
     * @param {HTMLInputElement} fileInput
     * @param {object} config
     * @returns {{ fileFieldName: string, uploadActionName: string, formAction: string }}
     */
    static extractUploadFormSpec(form, fileInput, config) {
      const fileFieldName = fileInput?.getAttribute?.("name") || fileInput?.name || "RptSubmitFile";
      let uploadActionName = "";

      const onchangeAttr = fileInput?.getAttribute?.("onchange") || "";
      const inlineMatch = onchangeAttr.match(
        /submit_with_button\s*\([^,]+,\s*['"]([^'"]+)['"]\s*\)/,
      );
      if (inlineMatch?.[1]) {
        uploadActionName = inlineMatch[1];
      }

      if (!uploadActionName) {
        for (const selector of config?.manaba?.uploadSubmitSelectors || []) {
          const btn = form?.querySelector?.(selector);
          const name = btn?.getAttribute?.("name") || btn?.name;
          if (name) {
            uploadActionName = name;
            break;
          }
        }
      }

      if (!uploadActionName) {
        uploadActionName = "action_ReportStudent_submitdone";
      }

      const formAction = form?.getAttribute?.("action") || form?.action || "";
      return { fileFieldName, uploadActionName, formAction };
    }

    /**
     * 削除ボタン要素からフォーム送信用の削除アクション情報を抽出する
     * @param {Element} deleteControl
     * @returns {{ kind: "submit" | "image" | "link", name: string, value: string, href?: string } | null}
     */
    static extractDeleteSpec(deleteControl) {
      if (!deleteControl) return null;
      const tag = String(deleteControl.tagName || "").toUpperCase();
      if (tag === "A") {
        const href = deleteControl.getAttribute?.("href") || deleteControl.href || "";
        return href ? { kind: "link", name: "", value: "", href } : null;
      }
      const type = String(deleteControl.getAttribute?.("type") || deleteControl.type || "")
        .toLowerCase();
      const name = deleteControl.getAttribute?.("name") || deleteControl.name || "";
      if (!name) return null;

      if (type === "image") {
        return { kind: "image", name, value: String(deleteControl.value || "1") };
      }
      return { kind: "submit", name, value: String(deleteControl.value || "1") };
    }

    /**
     * ページ（またはレスポンスHTML）内のアップロード済みファイル名一覧を抽出する
     * @param {Document} doc
     * @param {object} config
     * @returns {Array<{ filename: string, href: string }>}
     */
    static extractUploadedFiles(doc, config) {
      const containerSelector = (
        config?.manaba?.uploadedFileListContainerSelectors || [".report-form", "table.layout"]
      ).join(", ");
      const keywords = (config?.manaba?.deleteControlKeywords || ["削除"]).map((k) =>
        k.toLowerCase()
      );
      const seen = new Set();
      const results = [];

      const containers = doc?.querySelectorAll?.(containerSelector) || [];
      for (const container of containers) {
        const links = container.querySelectorAll?.("a[href]") || [];
        for (const link of links) {
          if (!root.ManabaFileRenamer?.isCandidateUploadedFileLink?.(link)) continue;
          const row = link.closest?.("tr, li, p, div") || link.parentElement;
          if (!row) continue;
          const deleteCtrl = root.ManabaFileRenamer?.findDeleteControlInRow?.(row, keywords);
          if (!deleteCtrl) continue;

          const filename = String(link.textContent || "").trim();
          const href = link.getAttribute?.("href") || link.href || "";
          const key = `${href}::${filename}`;
          if (seen.has(key)) continue;
          seen.add(key);
          results.push({ filename, href });
        }
      }
      return results;
    }

    /**
     * hidden 項目と追加フィールドから FormData を構築する
     * @param {Array<[string, string]>} hiddenFields
     * @param {Array<[string, string | Blob, string?]>} extraFields
     * @returns {FormData}
     */
    static buildFormData(hiddenFields, extraFields = []) {
      const fd = new FormData();
      for (const [name, value] of hiddenFields) {
        fd.append(name, value);
      }
      for (const entry of extraFields) {
        if (entry.length === 3 && entry[2] !== undefined) {
          fd.append(entry[0], entry[1], entry[2]);
        } else {
          fd.append(entry[0], entry[1]);
        }
      }
      return fd;
    }
  }

  root.DomAdapter = DomAdapter;
})();
