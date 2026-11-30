// content/ui_manager.js — <template> と <dialog> に基づくコンテント UI 管理 (OOP / data-* 制御)

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  /**
   * テンプレートの読み込み、リネームダイアログ表示、トースト通知を担う UI マネージャ
   */
  class UiManager {
    /**
     * @param {object} config
     * @param {{ documentRef?: Document, fetchImpl?: typeof fetch, templatesRoot?: Document | Element }} [options]
     */
    constructor(config, options = {}) {
      this.config = config;
      this.doc = options.documentRef || globalThis.document;
      this.fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
      this.templatesRoot = options.templatesRoot || null;
      this.toastRegion = null;
    }

    async init() {
      if (this.templatesRoot) return;
      const uiUrl = root.BrowserApi.getRuntimeUrl("content/ui.html");
      const response = await this.fetchImpl(uiUrl);
      if (!response.ok) {
        throw new Error(`Failed to load content/ui.html (${response.status})`);
      }
      const html = await response.text();
      const parser = new DOMParser();
      this.templatesRoot = parser.parseFromString(html, "text/html");
    }

    #cloneTemplate(templateSelector) {
      const tpl = this.templatesRoot?.querySelector(templateSelector);
      if (!tpl?.content) {
        throw new Error(`Template not found: ${templateSelector}`);
      }
      return tpl.content.firstElementChild.cloneNode(true);
    }

    /**
     * リネームボタン要素を生成する
     * @returns {HTMLButtonElement}
     */
    createRenameButton() {
      const btn = this.#cloneTemplate("template.manaba-ext-rename-button-tpl");
      btn.textContent = this.config.ui.renameButtonLabel;
      btn.title = this.config.ui.renameButtonTitle;
      return btn;
    }

    /**
     * トースト通知を表示する
     * @param {string} message
     * @param {"info" | "warning" | "error"} [tone="info"]
     * @param {number} [durationMs=4500]
     */
    showToast(message, tone = "info", durationMs = 4500) {
      if (!this.doc?.body) return;
      if (!this.toastRegion || !this.doc.body.contains(this.toastRegion)) {
        this.toastRegion = this.#cloneTemplate("template.manaba-ext-toast-region-tpl");
        this.doc.body.appendChild(this.toastRegion);
      }

      const toast = this.#cloneTemplate("template.manaba-ext-toast-tpl");
      toast.dataset.tone = tone;
      toast.dataset.state = "open";
      const textNode = toast.querySelector('[data-manaba-ext-field="message"]');
      if (textNode) {
        textNode.textContent = message;
      }
      this.toastRegion.appendChild(toast);

      if (durationMs > 0) {
        globalThis.setTimeout(() => {
          toast.dataset.state = "closing";
          globalThis.setTimeout(() => {
            toast.remove();
          }, 220);
        }, durationMs);
      }
    }

    /**
     * メッセージテンプレート内のプレースホルダを置換してトースト表示する
     * @param {string} templateText
     * @param {Record<string, string>} vars
     * @param {"info" | "warning" | "error"} [tone="info"]
     */
    showFormattedToast(templateText, vars = {}, tone = "info") {
      let text = String(templateText || "");
      for (const [key, value] of Object.entries(vars)) {
        text = text.replaceAll(`{${key}}`, String(value ?? ""));
      }
      this.showToast(text, tone);
    }

    /**
     * リネームダイアログを開き、確定された新しいファイル名を返す
     * @param {string[]} filenames
     * @returns {Promise<{ index: number, newFilename: string, sanitizedChanged: boolean } | null>}
     */
    promptRename(filenames) {
      if (!Array.isArray(filenames) || filenames.length === 0) {
        return Promise.resolve(null);
      }

      const dialog = this.#cloneTemplate("template.manaba-ext-dialog-tpl");
      const form = dialog.querySelector("form");
      const titleEl = dialog.querySelector('[data-manaba-ext-field="title"]');
      const descEl = dialog.querySelector('[data-manaba-ext-field="description"]');
      const pickerRow = dialog.querySelector("[data-manaba-ext-picker-row]");
      const pickerLabelEl = dialog.querySelector('[data-manaba-ext-field="picker-label"]');
      const pickerEl = dialog.querySelector('[data-manaba-ext-field="file-picker"]');
      const inputLabelEl = dialog.querySelector('[data-manaba-ext-field="input-label"]');
      const inputEl = dialog.querySelector('[data-manaba-ext-field="filename-input"]');
      const errorEl = dialog.querySelector('[data-manaba-ext-field="error"]');
      const cancelBtn = dialog.querySelector('[data-manaba-ext-action="cancel"]');
      const confirmBtn = dialog.querySelector('[data-manaba-ext-action="confirm"]');

      titleEl.textContent = this.config.ui.dialogTitle;
      descEl.textContent = this.config.ui.dialogDescription;
      pickerLabelEl.textContent = this.config.ui.multiFilePickerLabel;
      inputLabelEl.textContent = this.config.ui.dialogInputLabel;
      cancelBtn.textContent = this.config.ui.dialogCancelLabel;
      confirmBtn.textContent = this.config.ui.dialogConfirmLabel;

      const selectInitialStem = (name) => {
        inputEl.value = name;
        const { stem } = root.FilenameUtils.splitExtension(name);
        inputEl.focus();
        if (typeof inputEl.setSelectionRange === "function") {
          inputEl.setSelectionRange(0, stem.length || name.length);
        }
      };

      if (filenames.length > 1) {
        pickerRow.dataset.state = "visible";
        filenames.forEach((name, idx) => {
          const opt = this.doc.createElement("option");
          opt.value = String(idx);
          opt.textContent = name;
          pickerEl.appendChild(opt);
        });
        pickerEl.addEventListener("change", () => {
          const idx = Number(pickerEl.value) || 0;
          selectInitialStem(filenames[idx]);
        });
      } else {
        pickerRow.dataset.state = "hidden";
      }

      this.doc.body.appendChild(dialog);

      return new Promise((resolve) => {
        let resolved = false;
        const cleanup = (result) => {
          if (resolved) return;
          resolved = true;
          dialog.remove();
          resolve(result);
        };

        cancelBtn.addEventListener("click", () => {
          if (typeof dialog.close === "function") {
            dialog.close("cancel");
          }
          cleanup(null);
        });

        dialog.addEventListener("cancel", (event) => {
          event.preventDefault();
          if (typeof dialog.close === "function") {
            dialog.close("cancel");
          }
          cleanup(null);
        });

        form.addEventListener("submit", (event) => {
          event.preventDefault();
          const selectedIndex = filenames.length > 1 ? Number(pickerEl.value) || 0 : 0;
          const originalName = filenames[selectedIndex];
          const { ext } = root.FilenameUtils.splitExtension(originalName);
          const { filename: sanitized, changed } = root.FilenameUtils.sanitizeFilename(
            inputEl.value,
            ext,
          );

          if (!sanitized) {
            errorEl.textContent = this.config.ui.dialogEmptyError;
            errorEl.dataset.state = "visible";
            inputEl.focus();
            return;
          }

          if (typeof dialog.close === "function") {
            dialog.close("confirm");
          }
          cleanup({
            index: selectedIndex,
            newFilename: sanitized,
            sanitizedChanged: changed,
          });
        });

        if (typeof dialog.showModal === "function") {
          dialog.showModal();
        } else {
          dialog.setAttribute("open", "true");
        }
        selectInitialStem(filenames[0]);
      });
    }
  }

  root.UiManager = UiManager;
})();
