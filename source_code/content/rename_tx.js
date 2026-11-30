// content/rename_tx.js — データ消失ゼロを軸とした疑似トランザクション型リネーム制御層

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  /**
   * 締切ガード・先出しアップロード・検証後削除・緊急バックアップ退避を担うトランザクションエンジン
   */
  class RenameTransaction {
    /**
     * @param {object} config
     * @param {{
     *   fetchImpl?: typeof fetch,
     *   confirmFallback?: (oldName: string, newName: string) => Promise<boolean> | boolean,
     *   triggerBackupDownload?: (blob: Blob, filename: string) => void,
     *   reloadPage?: () => void
     * }} [options]
     */
    constructor(config, options = {}) {
      this.config = config;
      this.fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
      this.confirmFallback = options.confirmFallback ||
        ((oldName, newName) => {
          const tpl = this.config.ui.deadlineGuard.confirmDeleteFallback;
          const msg = tpl.replace("{oldFilename}", oldName).replace("{newFilename}", newName);
          return typeof globalThis.confirm === "function" ? globalThis.confirm(msg) : false;
        });
      this.triggerBackupDownload = options.triggerBackupDownload ||
        ((blob, filename) => RenameTransaction.defaultBackupDownload(blob, filename));
      this.reloadPage = options.reloadPage || (() => globalThis.location?.reload?.());
      this.clockOffsetMs = 0;
    }

    /**
     * 事後リネーム（アップロード済みファイルのリネーム）をトランザクション実行する
     * @param {{
     *   doc: Document,
     *   form: HTMLFormElement,
     *   fileInput: HTMLInputElement,
     *   fileUrl: string,
     *   oldFilename: string,
     *   newFilename: string,
     *   deleteControl: Element,
     *   baseUrl?: string
     * }} ctx
     * @returns {Promise<{ ok: boolean, mode?: string, backedUp?: boolean, reason?: string, remainingMs?: number | null }>}
     */
    async executePostRename(ctx) {
      const DeadlineGuard = root.DeadlineGuard;
      const DomAdapter = root.DomAdapter;

      const deadlineText = DomAdapter.extractDeadlineText(ctx.doc, this.config);
      const deadlineMs = DeadlineGuard.parseDeadlineMs(deadlineText);
      const baseUrl = ctx.baseUrl || globalThis.location?.href || "https://cit.manaba.jp/";

      const { fileFieldName, uploadActionName, formAction } = DomAdapter.extractUploadFormSpec(
        ctx.form,
        ctx.fileInput,
        this.config,
      );
      const postUrl = new URL(formAction || baseUrl, baseUrl).href;
      const deleteSpec = DomAdapter.extractDeleteSpec(ctx.deleteControl);
      if (!deleteSpec) {
        return { ok: false, reason: "delete_control_not_supported" };
      }

      // 1. 実行前プリフライト判定 (upload_first)
      const preflight = this.#evaluateDeadline("upload_first", deadlineMs, 0);
      if (!preflight.allowed) {
        return {
          ok: false,
          reason: preflight.reason,
          remainingMs: preflight.remainingMs,
        };
      }

      // 2. 元ファイルをメモリ上へ完全保持（失敗時は即中断）
      const fetchTimeout = DeadlineGuard.computeFetchTimeoutMs(preflight.remainingMs);
      const downloadRes = await this.#fetchWithTimeout(
        ctx.fileUrl,
        { credentials: "same-origin" },
        fetchTimeout,
      );
      this.#updateClockOffset(downloadRes);
      if (!downloadRes.ok) {
        return { ok: false, reason: `fetch_old_http_${downloadRes.status}` };
      }
      const originalBlob = await downloadRes.blob();
      if (!originalBlob || originalBlob.size === 0) {
        return { ok: false, reason: "fetch_old_empty_blob" };
      }

      // サイズ判明後の再チェック
      const sizeCheck = this.#evaluateDeadline("upload_first", deadlineMs, originalBlob.size);
      if (!sizeCheck.allowed) {
        return {
          ok: false,
          reason: sizeCheck.reason,
          remainingMs: sizeCheck.remainingMs,
        };
      }

      const initialHiddenFields = DomAdapter.extractHiddenFields(ctx.form);
      const renamedFile = new File([originalBlob], ctx.newFilename, {
        type: originalBlob.type || "application/octet-stream",
      });

      // 3. 新ファイル名で先にアップロード（旧ファイルは無傷のまま）
      const uploadTimeout = DeadlineGuard.computeFetchTimeoutMs(sizeCheck.remainingMs);
      const uploadFormData = DomAdapter.buildFormData(initialHiddenFields, [
        [fileFieldName, renamedFile, ctx.newFilename],
        [uploadActionName, "1"],
      ]);

      const uploadRes = await this.#fetchWithTimeout(
        postUrl,
        { method: "POST", body: uploadFormData, credentials: "same-origin" },
        uploadTimeout,
      );
      this.#updateClockOffset(uploadRes);
      if (!uploadRes.ok) {
        return { ok: false, reason: `upload_new_http_${uploadRes.status}` };
      }

      const uploadHtml = await uploadRes.text();
      const afterUploadDoc = DomAdapter.parseHtml(uploadHtml);
      const uploadedList = DomAdapter.extractUploadedFiles(afterUploadDoc, this.config);
      const newFileVerified = uploadedList.some((item) => item.filename === ctx.newFilename);

      // 4. 新ファイル名が添付一覧で確認できた場合のみ、最新トークンで旧ファイルを削除
      if (newFileVerified) {
        const beforeDeleteGuard = this.#evaluateDeadline(
          "upload_first",
          deadlineMs,
          0,
        );
        if (!beforeDeleteGuard.allowed) {
          // 新ファイルは既にアップロード済みのため旧ファイルは消さずに中断（データ消失ゼロ）
          return {
            ok: false,
            reason: "deadline_margin_exceeded_before_delete",
            remainingMs: beforeDeleteGuard.remainingMs,
          };
        }

        const freshHiddenFields = DomAdapter.extractHiddenFields(
          afterUploadDoc.querySelector("form[enctype]") || afterUploadDoc,
        );
        const delOk = await this.#sendDeleteRequest(
          postUrl,
          baseUrl,
          freshHiddenFields.length > 0 ? freshHiddenFields : initialHiddenFields,
          deleteSpec,
          fileFieldName,
          DeadlineGuard.computeFetchTimeoutMs(beforeDeleteGuard.remainingMs),
        );
        if (!delOk) {
          return { ok: false, reason: "delete_old_failed_after_upload" };
        }

        this.reloadPage();
        return { ok: true, mode: "upload_first" };
      }

      // 5. 上限1ファイル等で先出しアップロードが受理されなかった場合のみ削除先行フォールバック
      const fallbackGuard = this.#evaluateDeadline(
        "delete_fallback",
        deadlineMs,
        originalBlob.size,
      );
      if (!fallbackGuard.allowed) {
        return {
          ok: false,
          reason: fallbackGuard.reason,
          remainingMs: fallbackGuard.remainingMs,
        };
      }

      const confirmed = await this.confirmFallback(ctx.oldFilename, ctx.newFilename);
      if (!confirmed) {
        return { ok: false, reason: "fallback_cancelled_by_user" };
      }

      // 削除直前の再判定
      const lastCheck = this.#evaluateDeadline(
        "delete_fallback",
        deadlineMs,
        originalBlob.size,
      );
      if (!lastCheck.allowed) {
        return {
          ok: false,
          reason: lastCheck.reason,
          remainingMs: lastCheck.remainingMs,
        };
      }

      const fallbackHidden = DomAdapter.extractHiddenFields(
        afterUploadDoc.querySelector("form[enctype]") || afterUploadDoc,
      );
      const deleted = await this.#sendDeleteRequest(
        postUrl,
        baseUrl,
        fallbackHidden.length > 0 ? fallbackHidden : initialHiddenFields,
        deleteSpec,
        fileFieldName,
        DeadlineGuard.computeFetchTimeoutMs(lastCheck.remainingMs),
      );
      if (!deleted) {
        return { ok: false, reason: "fallback_delete_failed" };
      }

      // 削除後の再アップロード（失敗時は即座に backup_download 発動）
      try {
        const reuploadTimeout = DeadlineGuard.computeFetchTimeoutMs(
          DeadlineGuard.computeRemainingMs(deadlineMs, this.clockOffsetMs),
        );
        const reuploadRes = await this.#fetchWithTimeout(
          postUrl,
          { method: "POST", body: uploadFormData, credentials: "same-origin" },
          reuploadTimeout,
        );
        if (!reuploadRes.ok) {
          throw new Error(`HTTP ${reuploadRes.status}`);
        }
        const reuploadDoc = DomAdapter.parseHtml(await reuploadRes.text());
        const reuploaded = DomAdapter.extractUploadedFiles(reuploadDoc, this.config);
        if (!reuploaded.some((item) => item.filename === ctx.newFilename)) {
          throw new Error("new_file_not_verified_after_reupload");
        }
        this.reloadPage();
        return { ok: true, mode: "delete_fallback" };
      } catch (err) {
        this.triggerBackupDownload(originalBlob, ctx.oldFilename);
        return {
          ok: false,
          backedUp: true,
          reason: `fallback_reupload_failed:${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    async #sendDeleteRequest(
      postUrl,
      baseUrl,
      hiddenFields,
      deleteSpec,
      fileFieldName,
      timeoutMs,
    ) {
      if (deleteSpec.kind === "link" && deleteSpec.href) {
        const url = new URL(deleteSpec.href, baseUrl).href;
        const res = await this.#fetchWithTimeout(
          url,
          { method: "GET", credentials: "same-origin" },
          timeoutMs,
        );
        this.#updateClockOffset(res);
        return res.ok;
      }

      const extra = [];
      if (fileFieldName) {
        extra.push([fileFieldName, new File([], ""), ""]);
      }
      if (deleteSpec.kind === "image") {
        // HTML <input type="image"> 送信仕様に合わせ .x/.y のみを送る
        extra.push([`${deleteSpec.name}.x`, "1"]);
        extra.push([`${deleteSpec.name}.y`, "1"]);
      } else {
        extra.push([deleteSpec.name, deleteSpec.value || "1"]);
      }

      const fd = root.DomAdapter.buildFormData(hiddenFields, extra);
      const res = await this.#fetchWithTimeout(
        postUrl,
        { method: "POST", body: fd, credentials: "same-origin" },
        timeoutMs,
      );
      this.#updateClockOffset(res);
      if (!res.ok) return false;

      const delHtml = await res.text();
      if (deleteSpec.name && delHtml.includes(deleteSpec.name)) {
        return false;
      }
      return true;
    }

    #evaluateDeadline(mode, deadlineMs, fileSizeBytes) {
      return root.DeadlineGuard.evaluate({
        mode,
        deadlineMs,
        clockOffsetMs: this.clockOffsetMs,
        fileSizeBytes,
        uploadFirstMarginMs: this.config?.deadlineGuard?.uploadFirstMarginMs,
        deleteFallbackMarginMs: this.config?.deadlineGuard?.deleteFallbackMarginMs,
      });
    }

    #updateClockOffset(response) {
      const dateHeader = response?.headers?.get?.("date");
      const offset = root.DeadlineGuard.computeClockOffsetMs(dateHeader);
      if (offset !== null) {
        this.clockOffsetMs = offset;
      }
    }

    async #fetchWithTimeout(url, init, timeoutMs) {
      const hasSignalTimeout = typeof AbortSignal !== "undefined" &&
        typeof AbortSignal.timeout === "function";
      const signal = hasSignalTimeout ? AbortSignal.timeout(timeoutMs) : undefined;
      return await this.fetchImpl(url, signal ? { ...init, signal } : init);
    }

    static defaultBackupDownload(blob, filename) {
      if (typeof document === "undefined" || typeof URL?.createObjectURL !== "function") {
        return;
      }
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = filename;
      document.body?.appendChild(a);
      a.click();
      a.remove();
      globalThis.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
    }
  }

  root.RenameTransaction = RenameTransaction;
})();
