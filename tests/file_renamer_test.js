import assert from "node:assert/strict";
import "../source_code/shared/browser_api.js";
import "../source_code/shared/filename_utils.js";
import "../source_code/content/dom_adapter.js";
import "../source_code/content/file_renamer.js";

const { ManabaFileRenamer } = globalThis.ManabaExt;

Deno.test("ManabaFileRenamer.replaceInputFileAtIndex: 選択中の File をリネーム済み File に差し替える", () => {
  class MockDataTransfer {
    constructor() {
      this._files = [];
      this.items = {
        add: (file) => this._files.push(file),
      };
    }
    get files() {
      return this._files;
    }
  }
  const prevDataTransfer = globalThis.DataTransfer;
  globalThis.DataTransfer = MockDataTransfer;

  try {
    const original = new File(["hello report"], "draft_v1.pdf", {
      type: "application/pdf",
      lastModified: 1700000000000,
    });
    const second = new File(["appendix"], "appendix.txt", {
      type: "text/plain",
      lastModified: 1700000000001,
    });

    const dt = new DataTransfer();
    dt.items.add(original);
    dt.items.add(second);

    const mockInput = { files: dt.files };
    const ok = ManabaFileRenamer.replaceInputFileAtIndex(mockInput, 0, "提出用レポート.pdf");

    assert.equal(ok, true);
    assert.equal(mockInput.files.length, 2);
    assert.equal(mockInput.files[0].name, "提出用レポート.pdf");
    assert.equal(mockInput.files[0].type, "application/pdf");
    assert.equal(mockInput.files[0].lastModified, 1700000000000);
    assert.equal(mockInput.files[1].name, "appendix.txt");
  } finally {
    if (prevDataTransfer === undefined) {
      delete globalThis.DataTransfer;
    } else {
      globalThis.DataTransfer = prevDataTransfer;
    }
  }
});

Deno.test("ManabaFileRenamer.findDeleteControlInRow: 日本語/英語の削除ボタンを検出する", () => {
  const deleteBtn = {
    textContent: "削除",
    value: "",
    dataset: {},
    getAttribute: () => null,
  };
  const downloadLink = {
    textContent: "report.pdf",
    value: "",
    dataset: {},
    getAttribute: (name) => (name === "href" ? "/files/report.pdf" : null),
  };

  const mockRow = {
    querySelectorAll: () => [downloadLink, deleteBtn],
  };

  const found = ManabaFileRenamer.findDeleteControlInRow(mockRow, ["削除", "delete", "remove"]);
  assert.equal(found, deleteBtn);
});

Deno.test("ManabaFileRenamer.isCandidateUploadedFileLink: javascript: やハッシュリンクを除外する", () => {
  const validLink = {
    textContent: "kadai.pdf",
    dataset: {},
    getAttribute: (name) => (name === "href" ? "https://cit.manaba.jp/ct/report_file?id=1" : null),
  };
  const hashLink = {
    textContent: "詳細",
    dataset: {},
    getAttribute: (name) => (name === "href" ? "#section" : null),
  };
  const jsLink = {
    textContent: "開く",
    dataset: {},
    getAttribute: (name) => (name === "href" ? "javascript:void(0)" : null),
  };

  assert.equal(ManabaFileRenamer.isCandidateUploadedFileLink(validLink), true);
  assert.equal(ManabaFileRenamer.isCandidateUploadedFileLink(hashLink), false);
  assert.equal(ManabaFileRenamer.isCandidateUploadedFileLink(jsLink), false);
});

Deno.test("ManabaFileRenamer.findAnchorForFileInput: dropzoneやlabelやオーバーレイ親要素の外側をアンカーに選ぶ", () => {
  const dropzoneNode = { tagName: "DIV" };
  const inputInDropzone = {
    closest: (sel) => (sel === ".dropzone" ? dropzoneNode : null),
  };
  assert.equal(ManabaFileRenamer.findAnchorForFileInput(inputInDropzone), dropzoneNode);

  const labelNode = { tagName: "LABEL" };
  const inputInLabel = {
    closest: (sel) => (sel === "label" ? labelNode : null),
  };
  assert.equal(ManabaFileRenamer.findAnchorForFileInput(inputInLabel), labelNode);

  const wrapperSpan = {
    tagName: "SPAN",
    querySelectorAll: () => [{}],
  };
  const hiddenInput = {
    closest: () => null,
    style: { opacity: "0", position: "absolute" },
    parentElement: wrapperSpan,
  };
  assert.equal(ManabaFileRenamer.findAnchorForFileInput(hiddenInput), wrapperSpan);

  const normalInput = {
    closest: () => null,
    style: { opacity: "1", position: "static" },
    parentElement: { tagName: "FORM" },
  };
  assert.equal(ManabaFileRenamer.findAnchorForFileInput(normalInput), normalInput);
});

Deno.test("ManabaFileRenamer.findDeleteControlInRow: input[type=image]やimg付きリンクの削除ボタンも検出する", () => {
  const imageDeleteBtn = {
    textContent: "",
    value: "",
    alt: "",
    dataset: {},
    querySelector: () => null,
    getAttribute: (name) => (name === "src" ? "/button_delete-ja.png" : null),
  };
  const previewBtn = {
    textContent: "",
    value: "",
    alt: "",
    dataset: {},
    querySelector: () => null,
    getAttribute: (name) => (name === "src" ? "/button_docx_preview-ja.png" : null),
  };

  const mockRow = {
    querySelectorAll: () => [previewBtn, imageDeleteBtn],
  };

  const found = ManabaFileRenamer.findDeleteControlInRow(mockRow, ["削除", "delete", "remove"]);
  assert.equal(found, imageDeleteBtn);
});

Deno.test("ManabaFileRenamer.applyButtonVisual: 値が同一の場合は textContent 等を再代入せず DOM 変更を抑止する", () => {
  let textWrites = 0;
  let _text = "名前を指定して追加";
  const mockBtn = {
    disabled: false,
    dataset: { state: "ready" },
    title: "ファイルを選択してリネームしてから追加",
    get textContent() {
      return _text;
    },
    set textContent(v) {
      textWrites++;
      _text = v;
    },
  };

  ManabaFileRenamer.applyButtonVisual(mockBtn, {
    disabled: false,
    state: "ready",
    label: "名前を指定して追加",
    title: "ファイルを選択してリネームしてから追加",
  });
  assert.equal(textWrites, 0);

  ManabaFileRenamer.applyButtonVisual(mockBtn, {
    disabled: false,
    state: "ready",
    label: "リネーム",
    title: "ファイル名を変更",
  });
  assert.equal(textWrites, 1);
  assert.equal(mockBtn.textContent, "リネーム");
});

Deno.test("ManabaFileRenamer: 提出済み画面（提出取消ボタン有り）にもリネームボタンを注入する", async () => {
  const configText = await Deno.readTextFile(
    new URL("../source_code/config.json", import.meta.url),
  );
  const config = JSON.parse(configText);

  const cancelBtn = {
    tagName: "INPUT",
    name: "action_ReportStudent_submitcancel",
    value: "提出取消(再提出する)",
    getAttribute: (
      n,
    ) => (n === "name" ? "action_ReportStudent_submitcancel" : "提出取消(再提出する)"),
  };
  const submittedForm = {
    querySelector: (sel) => (sel.includes("提出取消") ? cancelBtn : null),
  };

  let insertedPosition = "";
  let insertedNode = null;
  const previewControl = {
    insertAdjacentElement: (pos, node) => {
      insertedPosition = pos;
      insertedNode = node;
    },
  };
  const row = {
    closest: (sel) => (sel === "form" ? submittedForm : null),
    querySelectorAll: () => [],
    querySelector: (sel) => (sel.includes("preview") ? previewControl : null),
  };
  const link = {
    textContent: "26G1012.pdf",
    href: "https://cit.manaba.jp/ct/course_1_report_2_100/26G1012.pdf",
    dataset: {},
    getAttribute: (n) => (n === "href" ? "course_1_report_2_100/26G1012.pdf" : null),
    closest: (sel) => {
      if (sel === "form") return submittedForm;
      if (sel.includes("tr")) return row;
      return null;
    },
  };
  const container = {
    querySelectorAll: (sel) => (sel === "a[href]" ? [link] : []),
  };
  const doc = {
    querySelectorAll: (sel) => (sel.includes(".report-form") ? [container] : []),
  };
  const createdBtn = {
    dataset: {},
    addEventListener: () => {},
  };
  const uiManager = {
    createRenameButton: () => createdBtn,
    showToast: () => {},
    showFormattedToast: () => {},
  };

  const renamer = new ManabaFileRenamer(config, uiManager, { documentRef: doc });
  renamer.scan();

  assert.equal(link.dataset.manabaExtBound, "true");
  assert.equal(insertedPosition, "afterend");
  assert.equal(insertedNode, createdBtn);
  assert.equal(createdBtn.dataset.manabaExtRole, "submitted");
});
