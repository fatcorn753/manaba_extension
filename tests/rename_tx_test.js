import assert from "node:assert/strict";
import "../source_code/shared/browser_api.js";
import "../source_code/shared/filename_utils.js";
import "../source_code/shared/deadline_guard.js";
import "../source_code/content/file_renamer.js";
import "../source_code/content/dom_adapter.js";
import "../source_code/content/rename_tx.js";

const { DomAdapter, RenameTransaction } = globalThis.ManabaExt;

const configText = await Deno.readTextFile(
  new URL("../source_code/config.json", import.meta.url),
);
const config = JSON.parse(configText);

function createMockReportDom({ deadlineText = "2099-12-01 23:59", files = ["main.pdf"] }) {
  const hiddenInputs = [
    { name: "manaba-form", value: "1", getAttribute: (n) => (n === "name" ? "manaba-form" : null) },
    {
      name: "SessionValue1",
      value: "TOKEN_1",
      getAttribute: (n) => (n === "name" ? "SessionValue1" : null),
    },
    {
      name: "SessionValue",
      value: "@1",
      getAttribute: (n) => (n === "name" ? "SessionValue" : null),
    },
  ];

  const fileInput = {
    name: "RptSubmitFile",
    getAttribute: (n) => {
      if (n === "name") return "RptSubmitFile";
      if (n === "onchange") {
        return "if(this.form && this.value){manaba.submit_with_button(this.form,'action_ReportStudent_submitdone');}";
      }
      return null;
    },
  };

  const form = {
    action: "https://cit.manaba.jp/ct/course_1_report_2",
    getAttribute: (n) => (n === "action" ? "course_1_report_2" : null),
    querySelectorAll: (sel) => (sel.includes('type="hidden"') ? hiddenInputs : []),
    querySelector: () => null,
  };

  const deleteControl = {
    tagName: "INPUT",
    type: "image",
    name: "action_ReportStudent_datadelete_rptdata100",
    value: "",
    dataset: {},
    querySelector: () => null,
    getAttribute: (n) => {
      if (n === "type") return "image";
      if (n === "name") return "action_ReportStudent_datadelete_rptdata100";
      if (n === "title") return "削除";
      return null;
    },
  };

  const rows = files.map((fname) => {
    const link = {
      textContent: fname,
      href: `https://cit.manaba.jp/ct/course_1_report_2_100/${fname}`,
      dataset: {},
      getAttribute: (n) => (n === "href" ? `course_1_report_2_100/${fname}` : null),
      closest: () => rowObj,
    };
    const rowObj = {
      querySelectorAll: (sel) => {
        if (sel === "a[href]") return [link];
        return [link, deleteControl];
      },
    };
    return rowObj;
  });

  const tableRows = [
    {
      querySelector: (sel) => {
        if (sel === "th") return { textContent: "受付終了日時" };
        if (sel === "td") return { textContent: deadlineText };
        return null;
      },
    },
  ];

  const doc = {
    querySelector: (sel) => {
      if (sel.includes("form")) return form;
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel.includes("stdlist")) {
        return [{ querySelectorAll: () => tableRows }];
      }
      if (sel.includes(".report-form")) {
        return [
          {
            querySelectorAll: (subSel) => {
              if (subSel === "a[href]") {
                return rows.flatMap((r) => r.querySelectorAll("a[href]"));
              }
              return [];
            },
          },
        ];
      }
      return [];
    },
  };

  return { doc, form, fileInput, deleteControl };
}

Deno.test("RenameTransaction: 新ファイル先出しアップロード -> 存在検証 -> 新トークンで旧削除の順序で実行する", async () => {
  const { doc, form, fileInput, deleteControl } = createMockReportDom({
    files: ["main.pdf"],
  });

  const calls = [];
  let reloaded = false;
  const origParseHtml = DomAdapter.parseHtml;
  const origExtractUploaded = DomAdapter.extractUploadedFiles;

  DomAdapter.parseHtml = (html) => ({
    _html: html,
    querySelector: () => ({
      querySelectorAll: () => [
        { name: "SessionValue1", value: "TOKEN_2", getAttribute: () => "SessionValue1" },
      ],
    }),
  });
  DomAdapter.extractUploadedFiles = () => [
    { filename: "main.pdf", href: "old" },
    { filename: "renamed.pdf", href: "new" },
  ];

  try {
    const tx = new RenameTransaction(config, {
      reloadPage: () => {
        reloaded = true;
      },
      fetchImpl: (url, init = {}) => {
        calls.push({ url, method: init.method || "GET", body: init.body });
        if (calls.length === 1) {
          return Promise.resolve(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }));
        }
        return Promise.resolve(new Response("<html>ok</html>", { status: 200 }));
      },
    });

    const result = await tx.executePostRename({
      doc,
      form,
      fileInput,
      fileUrl: "https://cit.manaba.jp/ct/course_1_report_2_100/main.pdf",
      oldFilename: "main.pdf",
      newFilename: "renamed.pdf",
      deleteControl,
      baseUrl: "https://cit.manaba.jp/ct/course_1_report_2",
    });

    assert.equal(result.ok, true);
    assert.equal(result.mode, "upload_first");
    assert.equal(reloaded, true);
    assert.equal(calls.length, 3);
    // Step 2: GET old file
    assert.equal(calls[0].method, "GET");
    // Step 3: POST new file first
    assert.equal(calls[1].method, "POST");
    assert.equal(calls[1].body.get("action_ReportStudent_submitdone"), "1");
    assert.equal(calls[1].body.get("RptSubmitFile").name, "renamed.pdf");
    // Step 4: POST delete old with fresh TOKEN_2 (.x/.y のみ・空 file フィールド付き)
    assert.equal(calls[2].method, "POST");
    assert.equal(calls[2].body.get("SessionValue1"), "TOKEN_2");
    assert.equal(calls[2].body.get("action_ReportStudent_datadelete_rptdata100.x"), "1");
    assert.equal(calls[2].body.get("action_ReportStudent_datadelete_rptdata100.y"), "1");
    assert.equal(calls[2].body.get("action_ReportStudent_datadelete_rptdata100"), null);
    assert.equal(calls[2].body.get("RptSubmitFile").name, "");
  } finally {
    DomAdapter.parseHtml = origParseHtml;
    DomAdapter.extractUploadedFiles = origExtractUploaded;
  }
});

Deno.test("RenameTransaction: 締切直前ならリクエスト前に中止し旧ファイルを一切触らない", async () => {
  const nearDeadline = new Date(Date.now() + 10_000);
  const pad = (n) => String(n).padStart(2, "0");
  const deadlineStr = `${nearDeadline.getFullYear()}-${pad(nearDeadline.getMonth() + 1)}-${
    pad(nearDeadline.getDate())
  } ${pad(nearDeadline.getHours())}:${pad(nearDeadline.getMinutes())}:${
    pad(nearDeadline.getSeconds())
  }`;

  const { doc, form, fileInput, deleteControl } = createMockReportDom({
    deadlineText: deadlineStr,
  });

  let fetchCalled = false;
  const tx = new RenameTransaction(config, {
    fetchImpl: () => {
      fetchCalled = true;
      return Promise.resolve(new Response("unused"));
    },
  });

  const res = await tx.executePostRename({
    doc,
    form,
    fileInput,
    fileUrl: "https://cit.manaba.jp/ct/course_1_report_2_100/main.pdf",
    oldFilename: "main.pdf",
    newFilename: "renamed.pdf",
    deleteControl,
  });

  assert.equal(res.ok, false);
  assert.equal(res.reason, "insufficient_margin_for_upload_first");
  assert.equal(fetchCalled, false);
});

Deno.test("RenameTransaction: 削除先行フォールバック後の再アップロード失敗時は backup_download を発動する", async () => {
  const { doc, form, fileInput, deleteControl } = createMockReportDom({
    files: ["main.pdf"],
  });

  let backedUpName = "";
  let backedUpSize = 0;
  let callIndex = 0;

  const origParseHtml = DomAdapter.parseHtml;
  const origExtractUploaded = DomAdapter.extractUploadedFiles;

  DomAdapter.parseHtml = () => ({ querySelector: () => null });
  // 先出しアップロードでは新ファイルが反映されなかったケースを模擬
  DomAdapter.extractUploadedFiles = () => [{ filename: "main.pdf", href: "old" }];

  try {
    const tx = new RenameTransaction(config, {
      confirmFallback: () => Promise.resolve(true),
      triggerBackupDownload: (blob, name) => {
        backedUpName = name;
        backedUpSize = blob.size;
      },
      fetchImpl: () => {
        callIndex++;
        if (callIndex === 1) {
          return Promise.resolve(new Response(new Uint8Array([9, 8, 7]), { status: 200 }));
        }
        if (callIndex === 2) {
          // upload_first 拒否
          return Promise.resolve(new Response("<html>max 1 file</html>", { status: 200 }));
        }
        if (callIndex === 3) {
          // fallback delete 成功
          return Promise.resolve(new Response("<html>deleted</html>", { status: 200 }));
        }
        // fallback re-upload 失敗
        return Promise.resolve(new Response("error", { status: 500 }));
      },
    });

    const res = await tx.executePostRename({
      doc,
      form,
      fileInput,
      fileUrl: "https://cit.manaba.jp/ct/course_1_report_2_100/main.pdf",
      oldFilename: "main.pdf",
      newFilename: "renamed.pdf",
      deleteControl,
    });

    assert.equal(res.ok, false);
    assert.equal(res.backedUp, true);
    assert.equal(backedUpName, "main.pdf");
    assert.equal(backedUpSize, 3);
  } finally {
    DomAdapter.parseHtml = origParseHtml;
    DomAdapter.extractUploadedFiles = origExtractUploaded;
  }
});

Deno.test("RenameTransaction: 削除レスポンスHTMLに旧ファイル削除キーが残っていれば失敗として通知する", async () => {
  const { doc, form, fileInput, deleteControl } = createMockReportDom({
    files: ["main.pdf"],
  });

  const origParseHtml = DomAdapter.parseHtml;
  const origExtractUploaded = DomAdapter.extractUploadedFiles;

  DomAdapter.parseHtml = (html) => ({
    _html: html,
    querySelector: () => null,
  });
  DomAdapter.extractUploadedFiles = () => [
    { filename: "main.pdf", href: "old" },
    { filename: "renamed.pdf", href: "new" },
  ];

  let callCount = 0;
  let reloaded = false;

  try {
    const tx = new RenameTransaction(config, {
      reloadPage: () => {
        reloaded = true;
      },
      fetchImpl: () => {
        callCount++;
        if (callCount === 1) {
          return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
        }
        if (callCount === 2) {
          return Promise.resolve(new Response("<html>uploaded</html>", { status: 200 }));
        }
        // 削除リクエスト後も HTML に削除ボタン名が残存しているケース
        return Promise.resolve(
          new Response(
            '<html><input type="image" name="action_ReportStudent_datadelete_rptdata100"></html>',
            { status: 200 },
          ),
        );
      },
    });

    const res = await tx.executePostRename({
      doc,
      form,
      fileInput,
      fileUrl: "https://cit.manaba.jp/ct/course_1_report_2_100/main.pdf",
      oldFilename: "main.pdf",
      newFilename: "renamed.pdf",
      deleteControl,
    });

    assert.equal(res.ok, false);
    assert.equal(res.reason, "delete_old_failed_after_upload");
    assert.equal(reloaded, false);
  } finally {
    DomAdapter.parseHtml = origParseHtml;
    DomAdapter.extractUploadedFiles = origExtractUploaded;
  }
});

Deno.test("RenameTransaction.executeSubmittedRename: 元Blob確保 -> 提出取消 -> 新アップロード -> 旧削除 -> 再提出まで自動実行する", async () => {
  const { doc, form, fileInput, deleteControl } = createMockReportDom({
    files: ["26G1012.pdf"],
  });

  const cancelControl = {
    tagName: "INPUT",
    name: "action_ReportStudent_submitcancel",
    value: "提出取消(再提出する)",
    getAttribute: (n) => {
      if (n === "name") return "action_ReportStudent_submitcancel";
      if (n === "value") return "提出取消(再提出する)";
      return null;
    },
  };
  const commitControl = {
    tagName: "INPUT",
    name: "action_ReportStudent_commitdone",
    value: "提出",
    getAttribute: (n) => {
      if (n === "name") return "action_ReportStudent_commitdone";
      if (n === "value") return "提出";
      return null;
    },
  };

  const origParseHtml = DomAdapter.parseHtml;
  const origExtractUploaded = DomAdapter.extractUploadedFiles;
  const origFindDelete = DomAdapter.findDeleteControlForFilename;
  const origFindCommit = DomAdapter.findCommitSubmitControl;
  const origFindCancel = DomAdapter.findCancelSubmitControl;

  const makeMockHtmlDoc = (stage) => {
    const token = `TOKEN_${stage}`;
    const mockForm = {
      action: "https://cit.manaba.jp/ct/course_1_report_2",
      getAttribute: (n) => (n === "action" ? "course_1_report_2" : null),
      querySelectorAll: (sel) => {
        if (sel.includes('type="hidden"')) {
          return [{ name: "SessionValue1", value: token, getAttribute: () => "SessionValue1" }];
        }
        return [];
      },
      querySelector: (sel) => {
        if (sel.includes('type="file"')) return fileInput;
        return null;
      },
    };
    return {
      _stage: stage,
      querySelector: () => mockForm,
      querySelectorAll: () => [],
    };
  };

  DomAdapter.parseHtml = (html) => makeMockHtmlDoc(html);
  DomAdapter.findDeleteControlForFilename = () => deleteControl;
  DomAdapter.findCommitSubmitControl = (scope) =>
    scope?._stage === "RESUBMITTED" ? null : commitControl;
  DomAdapter.findCancelSubmitControl = (scope) =>
    scope?._stage === "RESUBMITTED" ? cancelControl : null;
  DomAdapter.extractUploadedFiles = () => [
    { filename: "26G1012.pdf", href: "old" },
    { filename: "26G1012_renamed.pdf", href: "new" },
  ];

  const requests = [];
  let reloaded = false;

  try {
    const tx = new RenameTransaction(config, {
      reloadPage: () => {
        reloaded = true;
      },
      confirmSubmittedRename: () => true,
      fetchImpl: (url, init = {}) => {
        requests.push({ url, method: init.method || "GET", body: init.body });
        if (requests.length === 1) {
          return Promise.resolve(new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }));
        }
        if (requests.length === 2) return Promise.resolve(new Response("DRAFT", { status: 200 }));
        if (requests.length === 3) {
          return Promise.resolve(new Response("AFTER_UPLOAD", { status: 200 }));
        }
        if (requests.length === 4) {
          return Promise.resolve(new Response("AFTER_DELETE", { status: 200 }));
        }
        return Promise.resolve(new Response("RESUBMITTED", { status: 200 }));
      },
    });

    const res = await tx.executeSubmittedRename({
      doc,
      form,
      fileUrl: "https://cit.manaba.jp/ct/course_1_report_2_100/26G1012.pdf",
      oldFilename: "26G1012.pdf",
      newFilename: "26G1012_renamed.pdf",
      cancelControl,
    });

    assert.equal(res.ok, true);
    assert.equal(res.mode, "submitted_resubmit");
    assert.equal(reloaded, true);
    assert.equal(requests.length, 5);
    assert.equal(requests[1].body.get("action_ReportStudent_submitcancel"), "提出取消(再提出する)");
    assert.equal(requests[2].body.get("RptSubmitFile").name, "26G1012_renamed.pdf");
    assert.equal(requests[3].body.get("action_ReportStudent_datadelete_rptdata100.x"), "1");
    assert.equal(requests[4].body.get("action_ReportStudent_commitdone"), "提出");
    assert.equal(requests[4].body.get("SessionValue1"), "TOKEN_AFTER_DELETE");
  } finally {
    DomAdapter.parseHtml = origParseHtml;
    DomAdapter.extractUploadedFiles = origExtractUploaded;
    DomAdapter.findDeleteControlForFilename = origFindDelete;
    DomAdapter.findCommitSubmitControl = origFindCommit;
    DomAdapter.findCancelSubmitControl = origFindCancel;
  }
});

Deno.test("RenameTransaction.executeSubmittedRename: 再提出確定失敗時は緊急退避し partialDraft を返す", async () => {
  const { doc, form, fileInput, deleteControl } = createMockReportDom({
    files: ["26G1012.pdf"],
  });

  const cancelControl = {
    tagName: "INPUT",
    name: "action_ReportStudent_submitcancel",
    value: "提出取消(再提出する)",
    getAttribute: (
      n,
    ) => (n === "name" ? "action_ReportStudent_submitcancel" : "提出取消(再提出する)"),
  };
  const commitControl = {
    tagName: "INPUT",
    name: "action_ReportStudent_commitdone",
    value: "提出",
    getAttribute: (n) => (n === "name" ? "action_ReportStudent_commitdone" : "提出"),
  };

  const origParseHtml = DomAdapter.parseHtml;
  const origExtractUploaded = DomAdapter.extractUploadedFiles;
  const origFindDelete = DomAdapter.findDeleteControlForFilename;
  const origFindCommit = DomAdapter.findCommitSubmitControl;
  const origFindCancel = DomAdapter.findCancelSubmitControl;

  DomAdapter.parseHtml = () => ({
    querySelector: () => ({
      action: "https://cit.manaba.jp/ct/course_1_report_2",
      getAttribute: () => "course_1_report_2",
      querySelectorAll: () => [],
      querySelector: () => fileInput,
    }),
  });
  DomAdapter.findDeleteControlForFilename = () => deleteControl;
  DomAdapter.findCommitSubmitControl = () => commitControl;
  DomAdapter.findCancelSubmitControl = () => null;
  DomAdapter.extractUploadedFiles = () => [
    { filename: "26G1012.pdf", href: "old" },
    { filename: "26G1012_renamed.pdf", href: "new" },
  ];

  let backedUpName = "";
  let callIndex = 0;

  try {
    const tx = new RenameTransaction(config, {
      reloadPage: () => {},
      confirmSubmittedRename: () => true,
      triggerBackupDownload: (_blob, name) => {
        backedUpName = name;
      },
      fetchImpl: () => {
        callIndex++;
        if (callIndex === 1) {
          return Promise.resolve(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
        }
        if (callIndex <= 4) {
          return Promise.resolve(new Response("<html>ok</html>", { status: 200 }));
        }
        // 最終再提出 POST が失敗
        return Promise.resolve(new Response("error", { status: 500 }));
      },
    });

    const res = await tx.executeSubmittedRename({
      doc,
      form,
      fileUrl: "https://cit.manaba.jp/ct/course_1_report_2_100/26G1012.pdf",
      oldFilename: "26G1012.pdf",
      newFilename: "26G1012_renamed.pdf",
      cancelControl,
    });

    assert.equal(res.ok, false);
    assert.equal(res.backedUp, true);
    assert.equal(res.partialDraft, true);
    assert.equal(backedUpName, "26G1012.pdf");
  } finally {
    DomAdapter.parseHtml = origParseHtml;
    DomAdapter.extractUploadedFiles = origExtractUploaded;
    DomAdapter.findDeleteControlForFilename = origFindDelete;
    DomAdapter.findCommitSubmitControl = origFindCommit;
    DomAdapter.findCancelSubmitControl = origFindCancel;
  }
});

Deno.test("manifest.json: 宣言された全スクリプト・リソースファイルが実在する", async () => {
  const manifestUrl = new URL("../source_code/manifest.json", import.meta.url);
  const manifest = JSON.parse(await Deno.readTextFile(manifestUrl));
  const bgFiles = [
    ...(manifest.background?.scripts || []),
    ...(manifest.background?.service_worker ? [manifest.background.service_worker] : []),
  ];
  const files = [
    ...bgFiles,
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...manifest.content_scripts.flatMap((cs) => [...(cs.css || []), ...(cs.js || [])]),
    ...manifest.web_accessible_resources.flatMap((war) => war.resources || []),
  ];

  for (const relPath of files) {
    const stat = await Deno.stat(new URL(`../source_code/${relPath}`, import.meta.url));
    assert.equal(stat.isFile, true, `Missing manifest asset: ${relPath}`);
  }
});
