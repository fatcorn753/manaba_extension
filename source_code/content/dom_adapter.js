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
     * フォーム内から「提出取消(再提出する)」ボタン要素を検出する
     * @param {Element | Document} scope
     * @param {object} [config]
     * @returns {Element | null}
     */
    static findCancelSubmitControl(scope, config = {}) {
      const selectors = config?.manaba?.cancelSubmitSelectors || [
        'input[type="submit"][value*="提出取消"]',
        'input[type="submit"][value*="再提出"]',
        'button[name*="cancel" i]',
      ];
      return DomAdapter.#findControlBySelectors(scope, selectors);
    }

    /**
     * フォーム内から「提出」確定ボタン要素を検出する
     * @param {Element | Document} scope
     * @param {object} [config]
     * @returns {Element | null}
     */
    static findCommitSubmitControl(scope, config = {}) {
      const selectors = config?.manaba?.commitSubmitSelectors || [
        'input[type="submit"][name*="commitdone" i]',
        'input[type="submit"][value="提出"]',
        'button[name*="commitdone" i]',
      ];
      return DomAdapter.#findControlBySelectors(scope, selectors);
    }

    static #findControlBySelectors(scope, selectors) {
      if (!scope?.querySelector) return null;
      for (const selector of selectors) {
        const el = scope.querySelector(selector);
        if (el) return el;
      }
      return null;
    }

    /**
     * <input type="submit"> / <button> から送信キー・値ペアを抽出する
     * @param {Element | null} submitControl
     * @returns {{ name: string, value: string } | null}
     */
    static extractSubmitSpec(submitControl) {
      if (!submitControl) return null;
      const name = submitControl.getAttribute?.("name") || submitControl.name || "";
      if (!name) return null;
      const value = submitControl.getAttribute?.("value") ?? submitControl.value ?? "1";
      return { name, value: String(value) };
    }

    /**
     * 指定ファイル名の行に対応する削除ボタン要素を検出する
     * @param {Document} doc
     * @param {string} filename
     * @param {object} config
     * @returns {Element | null}
     */
    static findDeleteControlForFilename(doc, filename, config) {
      const containerSelector = (
        config?.manaba?.uploadedFileListContainerSelectors || [".report-form", "table.layout"]
      ).join(", ");
      const keywords = (config?.manaba?.deleteControlKeywords || ["削除"]).map((k) =>
        k.toLowerCase()
      );
      const containers = doc?.querySelectorAll?.(containerSelector) || [];
      for (const container of containers) {
        const links = container.querySelectorAll?.("a[href]") || [];
        for (const link of links) {
          if (!root.ManabaFileRenamer?.isCandidateUploadedFileLink?.(link)) continue;
          if (String(link.textContent || "").trim() !== filename) continue;
          const row = link.closest?.("tr, li, p, div") || link.parentElement;
          if (!row) continue;
          const deleteCtrl = root.ManabaFileRenamer?.findDeleteControlInRow?.(row, keywords);
          if (deleteCtrl) return deleteCtrl;
        }
      }
      return null;
    }

    /**
     * フォーム内の hidden/file/submit 以外の入力値（テキスト回答等）を保持用に抽出する
     * @param {Element | Document} scope
     * @returns {Array<[string, string]>}
     */
    static extractPreservedNonFileFields(scope) {
      const elements = scope?.querySelectorAll?.("textarea[name], select[name], input[name]") || [];
      const preserved = [];
      for (const el of elements) {
        const tag = String(el.tagName || "").toUpperCase();
        const name = el.getAttribute?.("name") || el.name;
        if (!name || el.disabled) continue;

        if (tag === "INPUT") {
          const type = String(el.getAttribute?.("type") || el.type || "text").toLowerCase();
          if (["hidden", "file", "submit", "image", "button", "reset"].includes(type)) {
            continue;
          }
          if ((type === "checkbox" || type === "radio") && !el.checked) {
            continue;
          }
        }
        preserved.push([name, String(el.value ?? "")]);
      }
      return preserved;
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
