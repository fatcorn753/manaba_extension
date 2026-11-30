// content/file_renamer.js — manaba 提出ファイル（アップロード前・アップロード済み一覧）のリネーム機能

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  /**
   * <input type="file"> とアップロード済み一覧の横にリネームボタンを配置し、リネーム処理を実行するクラス
   */
  class ManabaFileRenamer {
    /**
     * @param {object} config
     * @param {object} uiManager
     * @param {{ documentRef?: Document, locationRef?: Location, fetchImpl?: typeof fetch }} [options]
     */
    constructor(config, uiManager, options = {}) {
      this.config = config;
      this.ui = uiManager;
      this.doc = options.documentRef || globalThis.document;
      this.loc = options.locationRef || globalThis.location;
      this.fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
      this.enabled = true;
      this.observer = null;
      this.updatingInputs = new WeakSet();
      this.boundFileInputs = new WeakMap();
    }

    async init(settings) {
      this.enabled = Boolean(settings.renameFeatureEnabled);
      if (!this.enabled) return;

      await this.resumePendingRename();
      this.scan();

      if (typeof MutationObserver === "function" && this.doc?.body) {
        this.observer = new MutationObserver(() => {
          if (this.enabled) {
            this.scan();
          }
        });
        this.observer.observe(this.doc.body, {
          childList: true,
          subtree: true,
        });
      }
    }

    updateSettings(settings) {
      this.enabled = Boolean(settings.renameFeatureEnabled);
      if (this.enabled) {
        this.scan();
      } else {
        this.removeInjectedButtons();
      }
    }

    destroy() {
      this.observer?.disconnect();
      this.observer = null;
      this.removeInjectedButtons();
    }

    removeInjectedButtons() {
      this.doc?.querySelectorAll('[data-manaba-ext-action="rename"]').forEach((el) => el.remove());
      this.doc?.querySelectorAll("[data-manaba-ext-bound]").forEach((el) => {
        delete el.dataset.manabaExtBound;
      });
    }

    scan() {
      if (!this.enabled || !this.doc) return;
      this.#bindPreUploadInputs();
      this.#bindUploadedFileRows();
    }

    #bindPreUploadInputs() {
      const inputs = this.doc.querySelectorAll(this.config.manaba.fileInputSelector);
      for (const input of inputs) {
        if (input.dataset.manabaExtBound === "true") {
          this.#syncInputButtonState(input);
          continue;
        }

        input.dataset.manabaExtBound = "true";
        const btn = this.ui.createRenameButton();
        btn.dataset.manabaExtRole = "pre-upload";
        this.boundFileInputs.set(input, btn);

        const anchor = ManabaFileRenamer.findAnchorForFileInput(input);
        anchor.insertAdjacentElement("afterend", btn);
        this.#syncInputButtonState(input);

        input.addEventListener("change", () => {
          if (this.updatingInputs.has(input)) return;
          this.#syncInputButtonState(input);
        });

        btn.addEventListener("click", () => {
          this.#handlePreUploadRename(input).catch((err) => {
            this.ui.showFormattedToast(
              this.config.ui.renameFailedNotice,
              { reason: err instanceof Error ? err.message : String(err) },
              "error",
            );
          });
        });
      }
    }

    /**
     * <input type="file"> が .dropzone / <label> やカスタムボタン内に隠されている場合、その外側を挿入基準として返す
     * @param {HTMLInputElement} input
     * @returns {Element}
     */
    static findAnchorForFileInput(input) {
      const dropzone = input.closest?.(".dropzone");
      if (dropzone) {
        return dropzone;
      }

      const label = input.closest?.("label");
      if (label) {
        return label;
      }

      const style = typeof globalThis.getComputedStyle === "function"
        ? globalThis.getComputedStyle(input)
        : input.style;
      const isHiddenOrOverlay = style?.display === "none" ||
        style?.visibility === "hidden" ||
        style?.opacity === "0" ||
        style?.position === "absolute";

      const parent = input.parentElement;
      if (
        isHiddenOrOverlay &&
        parent &&
        !["FORM", "BODY", "HTML", "TD", "TR"].includes(parent.tagName) &&
        parent.querySelectorAll?.('input[type="file"]').length === 1
      ) {
        return parent;
      }

      return input;
    }

    #syncInputButtonState(input) {
      const btn = this.boundFileInputs.get(input);
      if (!btn) return;
      const hasFiles = Boolean(input.files && input.files.length > 0);
      btn.disabled = !hasFiles;
      btn.dataset.state = hasFiles ? "ready" : "empty";
      btn.title = hasFiles
        ? this.config.ui.renameButtonTitle
        : `${this.config.ui.renameButtonTitle}（${this.config.ui.noFileSelectedLabel}）`;
    }

    async #handlePreUploadRename(input) {
      if (!input.files || input.files.length === 0) return;

      const filenames = Array.from(input.files, (file) => file.name);
      const result = await this.ui.promptRename(filenames);
      if (!result) return;

      const updated = ManabaFileRenamer.replaceInputFileAtIndex(
        input,
        result.index,
        result.newFilename,
      );
      if (!updated) return;

      this.updatingInputs.add(input);
      try {
        input.dispatchEvent(new Event("change", { bubbles: true }));
      } finally {
        this.updatingInputs.delete(input);
      }

      this.#syncInputButtonState(input);
      if (result.sanitizedChanged) {
        this.ui.showToast(this.config.ui.dialogInvalidCharsNotice, "warning");
      }
      this.ui.showFormattedToast(
        this.config.ui.renameCompletedNotice,
        { filename: result.newFilename },
        "info",
      );
    }

    /**
     * input[type="file"] の指定インデックスの File オブジェクトをリネーム済み File に差し替える
     * @param {HTMLInputElement} input
     * @param {number} targetIndex
     * @param {string} newFilename
     * @returns {boolean}
     */
    static replaceInputFileAtIndex(input, targetIndex, newFilename) {
      if (!input?.files || targetIndex < 0 || targetIndex >= input.files.length) {
        return false;
      }
      if (typeof DataTransfer !== "function" || typeof File !== "function") {
        return false;
      }

      const dt = new DataTransfer();
      for (let i = 0; i < input.files.length; i++) {
        const file = input.files[i];
        if (i === targetIndex) {
          const renamed = new File([file], newFilename, {
            type: file.type,
            lastModified: file.lastModified,
          });
          dt.items.add(renamed);
        } else {
          dt.items.add(file);
        }
      }
      input.files = dt.files;
      return true;
    }

    #bindUploadedFileRows() {
      const containerSelector = this.config.manaba.uploadedFileListContainerSelectors.join(", ");
      const containers = this.doc.querySelectorAll(containerSelector);
      const keywords = this.config.manaba.deleteControlKeywords.map((kw) => kw.toLowerCase());

      for (const container of containers) {
        const links = container.querySelectorAll("a[href]");
        for (const link of links) {
          if (link.dataset.manabaExtBound === "true") continue;
          if (!ManabaFileRenamer.isCandidateUploadedFileLink(link)) continue;

          const row = link.closest("tr, li, p, div") || link.parentElement;
          if (!row) continue;

          const deleteControl = ManabaFileRenamer.findDeleteControlInRow(row, keywords);
          if (!deleteControl) continue;

          link.dataset.manabaExtBound = "true";
          const btn = this.ui.createRenameButton();
          btn.dataset.manabaExtRole = "uploaded";

          deleteControl.insertAdjacentElement("beforebegin", btn);

          btn.addEventListener("click", () => {
            this.#handleUploadedFileRename(link, deleteControl, row).catch((err) => {
              this.ui.showFormattedToast(
                this.config.ui.renameFailedNotice,
                { reason: err instanceof Error ? err.message : String(err) },
                "error",
              );
            });
          });
        }
      }
    }

    /**
     * アップロード済み添付ファイルのリンク候補かを判定する
     * @param {HTMLAnchorElement} link
     * @returns {boolean}
     */
    static isCandidateUploadedFileLink(link) {
      const href = String(link.getAttribute("href") || "").trim();
      const text = String(link.textContent || "").trim();
      if (!href || !text) return false;
      if (href.startsWith("#") || href.toLowerCase().startsWith("javascript:")) {
        return false;
      }
      if (link.dataset.manabaExtAction) return false;
      return true;
    }

    /**
     * 同一行内に存在する削除ボタン/リンク（input[type="image"]・画像アイコン含む）を検出する
     * @param {Element} row
     * @param {string[]} keywords
     * @returns {Element | null}
     */
    static findDeleteControlInRow(row, keywords) {
      const controls = row.querySelectorAll(
        'input[type="submit"], input[type="button"], input[type="image"], button, a[href]',
      );
      for (const ctrl of controls) {
        if (ctrl.dataset?.manabaExtAction) continue;
        const childImg = ctrl.querySelector?.("img");
        const label = [
          ctrl.textContent,
          ctrl.value,
          ctrl.alt,
          ctrl.getAttribute?.("alt"),
          ctrl.getAttribute?.("title"),
          ctrl.getAttribute?.("name"),
          ctrl.getAttribute?.("src"),
          ctrl.getAttribute?.("onclick"),
          childImg?.getAttribute?.("alt"),
          childImg?.getAttribute?.("title"),
          childImg?.getAttribute?.("src"),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (keywords.some((kw) => label.includes(kw))) {
          return ctrl;
        }
      }
      return null;
    }

    async #handleUploadedFileRename(fileLink, deleteControl, row) {
      const form = fileLink.closest("form") || this.doc.querySelector("form");
      const fileInput = form?.querySelector(this.config.manaba.fileInputSelector) ||
        this.doc.querySelector(this.config.manaba.fileInputSelector);

      if (!fileInput) {
        this.ui.showToast(this.config.ui.readOnlyNotice, "warning");
        return;
      }

      const oldFilename = String(fileLink.textContent || "").trim() ||
        root.FilenameUtils.extractFilenameFromUrl(fileLink.href) ||
        "file";

      const result = await this.ui.promptRename([oldFilename]);
      if (!result) return;

      // 削除前に現在のファイル内容を安全に取得しておく
      const response = await this.fetchImpl(fileLink.href, { credentials: "include" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const mimeType = response.headers?.get("content-type") || "application/octet-stream";

      const pendingPayload = {
        pageKey: `${this.loc.pathname}${this.loc.search}`,
        oldFilename,
        newFilename: result.newFilename,
        mimeType,
        bytesBase64: root.BrowserApi.bytesToBase64(bytes),
        createdAt: Date.now(),
      };

      const pendingKey = this.config.storageKeys.pendingRename;
      await root.BrowserApi.storageSet({ [pendingKey]: pendingPayload });

      this.ui.showToast(this.config.ui.renamePendingUploadNotice, "info");

      // 削除を実行（POST リロードまたは AJAX 更新の両方に対応）
      deleteControl.click();

      // ページ遷移せず AJAX で行が削除された場合のフォールバック
      globalThis.setTimeout(() => {
        if (!this.doc.body.contains(row)) {
          this.resumePendingRename().catch(() => {});
        }
      }, 800);
    }

    /**
     * リロードまたは削除完了後に保留中のリネーム済みファイルをフォームへ再添付する
     */
    async resumePendingRename() {
      const pendingKey = this.config.storageKeys.pendingRename;
      const stored = await root.BrowserApi.storageGet(pendingKey);
      const pending = stored?.[pendingKey];
      if (!pending) return;

      const currentPageKey = `${this.loc.pathname}${this.loc.search}`;
      const isExpired = Date.now() - Number(pending.createdAt || 0) >
        this.config.pendingRenameTtlMs;
      if (isExpired) {
        await root.BrowserApi.storageRemove(pendingKey);
        return;
      }
      if (pending.pageKey !== currentPageKey) {
        return;
      }

      const fileInput = this.doc.querySelector(this.config.manaba.fileInputSelector);
      if (!fileInput) {
        return;
      }

      await root.BrowserApi.storageRemove(pendingKey);

      const bytes = root.BrowserApi.base64ToBytes(pending.bytesBase64 || "");
      const renamedFile = new File([bytes], pending.newFilename, {
        type: pending.mimeType || "application/octet-stream",
      });
      const dt = new DataTransfer();
      dt.items.add(renamedFile);

      const hasAutoSubmitOnChange = /submit/i.test(fileInput.getAttribute?.("onchange") || "");

      this.updatingInputs.add(fileInput);
      try {
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      } finally {
        this.updatingInputs.delete(fileInput);
      }
      this.#syncInputButtonState(fileInput);

      if (hasAutoSubmitOnChange) {
        return;
      }

      const uploadBtn = this.#findUploadSubmitButton(fileInput.closest("form") || this.doc);
      if (uploadBtn) {
        uploadBtn.click();
      } else {
        this.ui.showToast(this.config.ui.uploadSubmitRequiredNotice, "info");
      }
    }

    #findUploadSubmitButton(scope) {
      for (const selector of this.config.manaba.uploadSubmitSelectors) {
        const btn = scope?.querySelector(selector);
        if (btn) return btn;
      }
      return null;
    }
  }

  root.ManabaFileRenamer = ManabaFileRenamer;
})();
