// content/file_renamer.js — manaba 提出ファイル（アップロード前・アップロード済み一覧）のリネーム UI と実行制御

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  /**
   * pre_rename（ファイル選択時の名前差し替え）と post_rename（トランザクション型リネーム）を提供するクラス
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
      this.scanTimer = null;
      this.updatingInputs = new WeakSet();
      this.boundFileInputs = new WeakMap();
      this.tx = root.RenameTransaction
        ? new root.RenameTransaction(config, {
          fetchImpl: this.fetchImpl,
          confirmFallback: (oldName, newName) => {
            const tpl = this.config.ui.deadlineGuard.confirmDeleteFallback;
            const msg = tpl.replace("{oldFilename}", oldName).replace("{newFilename}", newName);
            return this.ui.confirmAction(this.config.ui.dialogTitle, msg);
          },
          confirmSubmittedRename: (oldName, newName) => {
            const tpl = this.config.ui.deadlineGuard.confirmSubmittedRenameResubmit;
            const msg = tpl.replace("{oldFilename}", oldName).replace("{newFilename}", newName);
            return this.ui.confirmAction(this.config.ui.dialogTitle, msg);
          },
        })
        : null;
    }

    init(settings) {
      this.enabled = Boolean(settings.renameFeatureEnabled);
      if (!this.enabled) return;

      this.scan();

      if (typeof MutationObserver === "function" && this.doc?.body) {
        this.observer = new MutationObserver((mutations) => {
          if (!this.enabled) return;
          const hasExternalMutation = mutations.some((m) =>
            ManabaFileRenamer.#isExternalNodeList(m.addedNodes) ||
            ManabaFileRenamer.#isExternalNodeList(m.removedNodes)
          );
          if (!hasExternalMutation) return;
          this.#scheduleScan();
        });
        this.observer.observe(this.doc.body, {
          childList: true,
          subtree: true,
        });
      }
    }

    static #isExternalNodeList(nodeList) {
      if (!nodeList || nodeList.length === 0) return false;
      for (const node of nodeList) {
        if (node?.nodeType !== 1) continue;
        if (
          !node.dataset?.manabaExtAction &&
          !node.dataset?.manabaExtDialog &&
          !node.hasAttribute?.("data-manaba-ext-toast-region") &&
          !node.classList?.contains?.("manaba-ext-toast")
        ) {
          return true;
        }
      }
      return false;
    }

    #scheduleScan() {
      if (this.scanTimer !== null) return;
      this.scanTimer = globalThis.setTimeout(() => {
        this.scanTimer = null;
        if (this.enabled) {
          this.scan();
        }
      }, 120);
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
      if (this.scanTimer !== null) {
        globalThis.clearTimeout(this.scanTimer);
        this.scanTimer = null;
      }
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
      // 自ら挿入したボタンによる MutationObserver 再発火を抑止
      this.observer?.takeRecords?.();
    }

    #bindPreUploadInputs() {
      const inputs = this.doc.querySelectorAll(this.config.manaba.fileInputSelector);
      for (const input of inputs) {
        if (input.dataset.manabaExtBound === "true") {
          this.#syncInputButtonState(input);
          continue;
        }

        input.dataset.manabaExtBound = "true";
        const isAutoSubmit = ManabaFileRenamer.hasAutoSubmitOnChange(input);
        const btn = isAutoSubmit
          ? this.ui.createRenameButton(
            this.config.ui.preRenamePickButtonLabel,
            this.config.ui.preRenamePickButtonTitle,
          )
          : this.ui.createRenameButton();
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
          this.#handlePreUploadAction(input, isAutoSubmit).catch((err) => {
            this.ui.showFormattedToast(
              this.config.ui.renameFailedNotice,
              { reason: err instanceof Error ? err.message : String(err) },
              "error",
            );
          });
        });
      }
    }

    static hasAutoSubmitOnChange(input) {
      return /submit/i.test(input?.getAttribute?.("onchange") || "");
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
      const isAutoSubmit = ManabaFileRenamer.hasAutoSubmitOnChange(input);

      if (isAutoSubmit && !hasFiles) {
        // manaba 2.98 の即時送信型 input では未選択時も「名前を指定して追加」として常時利用可能にする
        ManabaFileRenamer.applyButtonVisual(btn, {
          disabled: false,
          state: "ready",
          label: this.config.ui.preRenamePickButtonLabel,
          title: this.config.ui.preRenamePickButtonTitle,
        });
        return;
      }

      ManabaFileRenamer.applyButtonVisual(btn, {
        disabled: !hasFiles,
        state: hasFiles ? "ready" : "empty",
        label: this.config.ui.renameButtonLabel,
        title: hasFiles
          ? this.config.ui.renameButtonTitle
          : `${this.config.ui.renameButtonTitle}（${this.config.ui.noFileSelectedLabel}）`,
      });
    }

    /**
     * DOM ミューテーションループを防ぐため、変更があったプロパティのみを更新する
     * @param {HTMLButtonElement} btn
     * @param {{ disabled: boolean, state: string, label: string, title: string }} next
     */
    static applyButtonVisual(btn, next) {
      if (btn.disabled !== next.disabled) {
        btn.disabled = next.disabled;
      }
      if (btn.dataset.state !== next.state) {
        btn.dataset.state = next.state;
      }
      if (btn.textContent !== next.label) {
        btn.textContent = next.label;
      }
      if (btn.title !== next.title) {
        btn.title = next.title;
      }
    }

    async #handlePreUploadAction(input, isAutoSubmit) {
      if (input.files && input.files.length > 0) {
        await this.#renameExistingInputFiles(input);
        return;
      }
      if (!isAutoSubmit) return;

      const pickedFile = await this.#pickFileWithoutSubmitting(input.accept);
      if (!pickedFile) return;

      const result = await this.ui.promptRename([pickedFile.name]);
      if (!result) return;

      const renamedFile = new File([pickedFile], result.newFilename, {
        type: pickedFile.type,
        lastModified: pickedFile.lastModified,
      });

      const dt = new DataTransfer();
      dt.items.add(renamedFile);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }

    #pickFileWithoutSubmitting(accept = "") {
      return new Promise((resolve) => {
        const picker = this.doc.createElement("input");
        picker.type = "file";
        if (accept) picker.accept = accept;

        let settled = false;
        const done = (file) => {
          if (settled) return;
          settled = true;
          picker.remove();
          resolve(file || null);
        };

        picker.addEventListener("change", () => {
          done(picker.files?.[0] || null);
        });
        picker.addEventListener("cancel", () => done(null));
        picker.click();
      });
    }

    async #renameExistingInputFiles(input) {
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
          if (deleteControl) {
            link.dataset.manabaExtBound = "true";
            const btn = this.ui.createRenameButton();
            btn.dataset.manabaExtRole = "uploaded";

            const deleteAnchor = deleteControl.closest?.("span") || deleteControl;
            deleteAnchor.insertAdjacentElement("beforebegin", btn);

            btn.addEventListener("click", () => {
              this.#handleUploadedFileRename(link, deleteControl, btn).catch((err) => {
                this.ui.showFormattedToast(
                  this.config.ui.renameFailedNotice,
                  { reason: err instanceof Error ? err.message : String(err) },
                  "error",
                );
              });
            });
            continue;
          }

          // 提出済み画面（「提出取消(再提出する)」ボタン有り）の添付ファイル行にも対応
          const form = row.closest?.("form") || link.closest?.("form");
          const cancelControl = form && !link.closest?.(".upload, .buttons, .infomsg")
            ? root.DomAdapter?.findCancelSubmitControl?.(form, this.config)
            : null;
          if (!cancelControl) continue;

          link.dataset.manabaExtBound = "true";
          const btn = this.ui.createRenameButton();
          btn.dataset.manabaExtRole = "submitted";

          const previewControl = row.querySelector?.(
            'input[type="image"][src*="preview" i], input[type="image"][onclick*="preview" i]',
          );
          const anchor = previewControl || link;
          anchor.insertAdjacentElement("afterend", btn);

          btn.addEventListener("click", () => {
            this.#handleSubmittedFileRename(link, form, cancelControl, btn).catch((err) => {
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

    async #handleUploadedFileRename(fileLink, deleteControl, button) {
      const form = fileLink.closest("form") || this.doc.querySelector("form[enctype]");
      const fileInput = form?.querySelector(this.config.manaba.fileInputSelector) ||
        this.doc.querySelector(this.config.manaba.fileInputSelector);

      if (!form || !fileInput) {
        this.ui.showToast(this.config.ui.readOnlyNotice, "warning");
        return;
      }

      const oldFilename = String(fileLink.textContent || "").trim() ||
        root.FilenameUtils.extractFilenameFromUrl(fileLink.href) ||
        "file";

      const result = await this.ui.promptRename([oldFilename]);
      if (!result) return;

      if (result.newFilename === oldFilename) {
        this.ui.showToast(this.config.ui.deadlineGuard.sameNameNotice, "info");
        return;
      }

      button.disabled = true;
      button.dataset.state = "empty";
      this.ui.showToast(this.config.ui.renameInProgressNotice, "info");

      try {
        const txResult = await this.tx.executePostRename({
          doc: this.doc,
          form,
          fileInput,
          fileUrl: fileLink.href,
          oldFilename,
          newFilename: result.newFilename,
          deleteControl,
          baseUrl: this.loc?.href,
        });

        if (txResult.ok) {
          this.ui.showFormattedToast(
            this.config.ui.renameCompletedNotice,
            { filename: result.newFilename },
            "info",
          );
          return;
        }

        this.#reportTxFailure(txResult, oldFilename);
      } finally {
        button.disabled = false;
        button.dataset.state = "ready";
      }
    }

    async #handleSubmittedFileRename(fileLink, form, cancelControl, button) {
      if (!form || !cancelControl || !this.tx) {
        this.ui.showToast(this.config.ui.readOnlyNotice, "warning");
        return;
      }

      const oldFilename = String(fileLink.textContent || "").trim() ||
        root.FilenameUtils.extractFilenameFromUrl(fileLink.href) ||
        "file";

      const result = await this.ui.promptRename([oldFilename]);
      if (!result) return;

      if (result.newFilename === oldFilename) {
        this.ui.showToast(this.config.ui.deadlineGuard.sameNameNotice, "info");
        return;
      }

      button.disabled = true;
      button.dataset.state = "empty";
      this.ui.showToast(
        this.config.ui.submittedRenameInProgressNotice || this.config.ui.renameInProgressNotice,
        "info",
      );

      try {
        const txResult = await this.tx.executeSubmittedRename({
          doc: this.doc,
          form,
          fileUrl: fileLink.href,
          oldFilename,
          newFilename: result.newFilename,
          cancelControl,
          baseUrl: this.loc?.href,
        });

        if (txResult.ok) {
          this.ui.showFormattedToast(
            this.config.ui.submittedRenameCompletedNotice || this.config.ui.renameCompletedNotice,
            { filename: result.newFilename },
            "info",
          );
          return;
        }

        if (txResult.partialDraft) {
          this.ui.showToast(this.config.ui.submittedRenamePartialDraftNotice, "error");
          return;
        }

        if (txResult.reason === "submitted_cancel_failed") {
          this.ui.showToast(this.config.ui.submittedCancelFailedNotice, "warning");
          return;
        }

        this.#reportTxFailure(txResult, oldFilename);
      } finally {
        button.disabled = false;
        button.dataset.state = "ready";
      }
    }

    #reportTxFailure(txResult, oldFilename) {
      const dg = this.config.ui.deadlineGuard;
      const seconds = txResult.remainingMs != null
        ? Math.max(0, Math.floor(txResult.remainingMs / 1000))
        : 0;

      if (txResult.backedUp) {
        this.ui.showFormattedToast(dg.backupSavedNotice, { filename: oldFilename }, "error");
        return;
      }

      switch (txResult.reason) {
        case "insufficient_margin_for_upload_first":
          this.ui.showFormattedToast(dg.insufficientMarginUploadFirst, { seconds }, "warning");
          break;
        case "insufficient_margin_for_delete_fallback":
          this.ui.showFormattedToast(dg.insufficientMarginFallback, { seconds }, "warning");
          break;
        case "deadline_unknown_fail_closed":
          this.ui.showToast(dg.deadlineUnknownFallback, "warning");
          break;
        case "fallback_cancelled_by_user":
        case "submitted_rename_cancelled_by_user":
          break;
        default:
          this.ui.showFormattedToast(
            this.config.ui.renameFailedNotice,
            { reason: txResult.reason || "unknown" },
            "error",
          );
          break;
      }
    }
  }

  root.ManabaFileRenamer = ManabaFileRenamer;
})();
