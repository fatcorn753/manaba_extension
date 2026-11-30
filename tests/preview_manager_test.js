import assert from "node:assert/strict";
import "../source_code/content/preview_manager.js";

const { ManabaPreviewManager } = globalThis.ManabaExt;

Deno.test("ManabaPreviewManager.resolvePreviewUrl: page_* と report_* のプレビュー URL を正しく解決しコメントプレビューは除外する", () => {
  const pagePreviewInput = {
    tagName: "INPUT",
    dataset: {},
    title: "page_1856555c1673781_2148599192_537934485/schedule.pdf?view=browserpreview",
    getAttribute: (name) => {
      if (name === "onclick") {
        return "return window.open(this.title, null, 'width=1042,height=800');";
      }
      if (name === "title") {
        return "page_1856555c1673781_2148599192_537934485/schedule.pdf?view=browserpreview";
      }
      return null;
    },
    closest: () => pagePreviewInput,
  };

  assert.equal(
    ManabaPreviewManager.resolvePreviewUrl(
      pagePreviewInput,
      "https://cit.manaba.jp/ct/page_1856555c1673781",
    ),
    "https://cit.manaba.jp/ct/page_1856555c1673781_2148599192_537934485/schedule.pdf?view=browserpreview",
  );

  const reportPreviewInput = {
    tagName: "INPUT",
    dataset: {},
    getAttribute: (name) => name === "onclick" ? "return openpreviewwindow(5876244, true)" : null,
    closest: () => reportPreviewInput,
  };

  assert.equal(
    ManabaPreviewManager.resolvePreviewUrl(
      reportPreviewInput,
      "https://cit.manaba.jp/ct/course_1673781_report_1923748",
    ),
    "https://cit.manaba.jp/ct/course_1673781_report_1923748_5876244?view=browserpreview",
  );

  const commentPreviewSubmit = {
    tagName: "INPUT",
    dataset: {},
    getAttribute: (name) =>
      name === "onclick"
        ? "return manaba.sessioncheck() && manaba.panel(this, 'commentpreview', '');"
        : null,
    closest: () => commentPreviewSubmit,
  };
  assert.equal(
    ManabaPreviewManager.resolvePreviewUrl(
      commentPreviewSubmit,
      "https://cit.manaba.jp/ct/page_1856555c1673781",
    ),
    "",
  );
});

Deno.test("ManabaPreviewManager: 複数回クリック時に異なるウィンドウ名で開いて同時表示できるようにする", async () => {
  const configText = await Deno.readTextFile(
    new URL("../source_code/config.json", import.meta.url),
  );
  const config = JSON.parse(configText);

  let listener = null;
  const mockDoc = {
    addEventListener: (_evt, fn) => {
      listener = fn;
    },
    removeEventListener: () => {},
  };

  const opened = [];
  const manager = new ManabaPreviewManager(config, {
    documentRef: mockDoc,
    locationRef: { href: "https://cit.manaba.jp/ct/course_1673781_report_1923748" },
    openWindow: (url, name, features) => {
      opened.push({ url, name, features });
      return {};
    },
  });
  manager.init({ multiPreviewEnabled: true });

  const makeTarget = (id) => ({
    dataset: {},
    getAttribute: () => `return openpreviewwindow(${id}, true)`,
    closest: function () {
      return this;
    },
  });

  let preventedCount = 0;
  let stoppedCount = 0;
  for (const id of [1001, 1002]) {
    const target = makeTarget(id);
    listener({
      defaultPrevented: false,
      button: 0,
      target,
      preventDefault: () => preventedCount++,
      stopPropagation: () => {},
      stopImmediatePropagation: () => stoppedCount++,
    });
  }

  assert.equal(preventedCount, 2);
  assert.equal(stoppedCount, 2);
  assert.equal(opened.length, 2);
  assert.notEqual(opened[0].name, opened[1].name);
  assert.equal(opened[0].url.includes("_1001?view=browserpreview"), true);
  assert.equal(opened[1].url.includes("_1002?view=browserpreview"), true);
});
