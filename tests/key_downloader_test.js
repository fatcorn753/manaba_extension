import assert from "node:assert/strict";
import "../source_code/shared/browser_api.js";
import "../source_code/shared/filename_utils.js";
import "../source_code/shared/zip_reader.js";
import "../source_code/shared/key_converter.js";
import "../source_code/content/key_downloader.js";
import { buildTestZip } from "./helpers/zip_builder.js";

const { ManabaKeyDownloader } = globalThis.ManabaExt;

Deno.test("ManabaKeyDownloader.detectKeyFilename: リンクテキスト・download属性・URLから .key を検出する", () => {
  const byText = {
    href: "https://cit.manaba.jp/ct/course_1_download?id=99",
    textContent: "第3回講義資料.key",
    getAttribute: () => null,
  };
  assert.equal(ManabaKeyDownloader.detectKeyFilename(byText), "第3回講義資料.key");

  const byUrl = {
    href: "https://cit.manaba.jp/files/slides.key?token=abc",
    textContent: "ダウンロード",
    getAttribute: () => null,
  };
  assert.equal(ManabaKeyDownloader.detectKeyFilename(byUrl), "slides.key");

  // 実機 cit.manaba.jp のコースコンテンツ形式（日付サフィックス付きテキスト + ?view=full）
  const manabaCourseLink = {
    href:
      "https://cit.manaba.jp/ct/page_1930297c1673937_1074877316_1343291276/10.%20API.key?view=full",
    textContent: "10. API.key - 2026-11-27 10:43:13",
    getAttribute: () => null,
  };
  assert.equal(ManabaKeyDownloader.detectKeyFilename(manabaCourseLink), "10. API.key");

  const nonKey = {
    href: "https://cit.manaba.jp/files/handout.pdf",
    textContent: "handout.pdf",
    getAttribute: () => null,
  };
  assert.equal(ManabaKeyDownloader.detectKeyFilename(nonKey), "");
});

Deno.test("ManabaKeyDownloader.downloadAndConvert: ローカル変換成功時に PDF を生成してダウンロードする", async () => {
  const configText = await Deno.readTextFile(
    new URL("../source_code/config.json", import.meta.url),
  );
  const config = JSON.parse(configText);
  const embeddedPdf = new TextEncoder().encode("%PDF-1.6\n%%EOF");
  const keyBytes = await buildTestZip([
    { name: "QuickLook/Preview.pdf", data: embeddedPdf, deflate: true },
  ]);

  const toasts = [];
  const clickedDownloads = [];
  const mockUi = {
    showFormattedToast: (tpl, vars, tone) => {
      toasts.push({ tpl, vars, tone });
    },
  };
  const mockDoc = {
    body: {
      appendChild: () => {},
    },
    createElement: () => {
      const node = {
        href: "",
        download: "",
        dataset: {},
        click: () => clickedDownloads.push({ href: node.href, download: node.download }),
        remove: () => {},
      };
      return node;
    },
  };

  globalThis.chrome = {
    runtime: {
      sendMessage: (_msg, cb) => cb?.({ ok: true }),
      lastError: null,
    },
  };

  const downloader = new ManabaKeyDownloader(config, mockUi, {
    documentRef: mockDoc,
    fetchImpl: () => Promise.resolve(new Response(keyBytes, { status: 200 })),
  });

  const res = await downloader.downloadAndConvert(
    "https://cit.manaba.jp/ct/download?file=1",
    "week01.key",
  );

  assert.equal(res.ok, true);
  assert.equal(res.filename, "week01.pdf");
  assert.equal(clickedDownloads.length, 1);
  assert.equal(clickedDownloads[0].download, "week01.pdf");
  assert.ok(clickedDownloads[0].href.startsWith("blob:"));
  assert.equal(toasts.some((t) => t.vars.filename === "week01.pdf"), true);

  delete globalThis.chrome;
});

Deno.test("ManabaKeyDownloader.preloadKeyLinks: ページ読み込み時に .key を重複なく事前変換しプレビューとダウンロードに再利用する", async () => {
  const configText = await Deno.readTextFile(
    new URL("../source_code/config.json", import.meta.url),
  );
  const config = JSON.parse(configText);
  const embeddedPdf = new TextEncoder().encode("%PDF-1.6\n%%EOF");
  const keyBytes = await buildTestZip([
    { name: "QuickLook/Preview.pdf", data: embeddedPdf, deflate: true },
  ]);

  let iconInserted = false;
  let textInsertedBtn = null;
  let previewClickHandler = null;

  const iconAnchor = {
    href:
      "https://cit.manaba.jp/ct/page_1930297c1673937_1074877316_1343291276/10.%20API.key?view=full",
    textContent: "",
    dataset: {},
    getAttribute: (n) =>
      n === "href" ? "page_1930297c1673937_1074877316_1343291276/10.%20API.key?view=full" : null,
    insertAdjacentElement: () => {
      iconInserted = true;
    },
  };
  const textAnchor = {
    href:
      "https://cit.manaba.jp/ct/page_1930297c1673937_1074877316_1343291276/10.%20API.key?view=full",
    textContent: "10. API.key - 2026-11-27 10:43:13",
    dataset: {},
    getAttribute: (n) =>
      n === "href" ? "page_1930297c1673937_1074877316_1343291276/10.%20API.key?view=full" : null,
    insertAdjacentElement: (_pos, btn) => {
      textInsertedBtn = btn;
    },
  };

  const mockDoc = {
    body: { appendChild: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelectorAll: (sel) => (sel === "a[href]" ? [iconAnchor, textAnchor] : []),
    createElement: (tag) => {
      if (tag === "button") {
        return {
          type: "",
          className: "",
          dataset: {},
          textContent: "",
          title: "",
          addEventListener: (_evt, fn) => {
            previewClickHandler = fn;
          },
        };
      }
      const dlNode = {
        href: "",
        download: "",
        dataset: {},
        click: () => {},
        remove: () => {},
      };
      return dlNode;
    },
  };

  let fetchCount = 0;
  const openedPreviews = [];
  const downloader = new ManabaKeyDownloader(config, { showFormattedToast: () => {} }, {
    documentRef: mockDoc,
    locationRef: { href: "https://cit.manaba.jp/ct/page_1930297c1673937" },
    openWindow: (url, name) => {
      openedPreviews.push({ url, name });
      return {};
    },
    fetchImpl: () => {
      fetchCount++;
      return Promise.resolve(new Response(keyBytes, { status: 200 }));
    },
  });

  downloader.init({ alwaysConvertKeyToPdf: true });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(iconInserted, false);
  assert.ok(textInsertedBtn);
  assert.equal(textInsertedBtn.dataset.state, "ready");
  assert.equal(textInsertedBtn.textContent, "PDF表示");
  assert.equal(fetchCount, 1);

  // プレビューボタン押下で blob: URL を開く（追加フェッチなし）
  previewClickHandler();
  assert.equal(openedPreviews.length, 1);
  assert.ok(openedPreviews[0].url.startsWith("blob:"));

  // リンククリック時のダウンロードもキャッシュを再利用し追加フェッチしない
  globalThis.chrome = {
    runtime: { sendMessage: (_m, cb) => cb?.({ ok: true }), lastError: null },
  };
  try {
    const dlResult = await downloader.downloadAndConvert(textAnchor.href, "10. API.key");
    assert.equal(dlResult.ok, true);
    assert.equal(dlResult.filename, "10. API.pdf");
    assert.equal(fetchCount, 1);
  } finally {
    delete globalThis.chrome;
  }
});

Deno.test("ManabaKeyDownloader: content fetch が空配列を返した場合は background FETCH_KEY_BYTES へフォールバックする", async () => {
  const configText = await Deno.readTextFile(
    new URL("../source_code/config.json", import.meta.url),
  );
  const config = JSON.parse(configText);
  const embeddedPdf = new TextEncoder().encode("%PDF-1.6\n%%EOF");
  const keyBytes = await buildTestZip([
    { name: "QuickLook/Preview.pdf", data: embeddedPdf, deflate: true },
  ]);

  let binary = "";
  for (const b of keyBytes) binary += String.fromCharCode(b);
  const base64Payload = btoa(binary);

  const previewBtn = {
    type: "",
    className: "",
    dataset: {},
    textContent: "",
    title: "",
    addEventListener: () => {},
  };
  const anchor = {
    href: "https://cit.manaba.jp/ct/page_1/sample.key?view=full",
    textContent: "sample.key",
    dataset: {},
    getAttribute: (n) => (n === "href" ? "page_1/sample.key?view=full" : null),
    insertAdjacentElement: () => {},
  };
  const mockDoc = {
    body: { appendChild: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelectorAll: (sel) => (sel === "a[href]" ? [anchor] : []),
    createElement: (
      tag,
    ) => (tag === "button" ? previewBtn : { dataset: {}, click: () => {}, remove: () => {} }),
  };

  let bgFetchCalled = false;
  globalThis.chrome = {
    runtime: {
      sendMessage: (msg, cb) => {
        if (msg?.type === "FETCH_KEY_BYTES") {
          bgFetchCalled = true;
          cb?.({ ok: true, bytesBase64: base64Payload });
          return;
        }
        cb?.({ ok: true });
      },
      lastError: null,
    },
  };

  try {
    const downloader = new ManabaKeyDownloader(config, { showFormattedToast: () => {} }, {
      documentRef: mockDoc,
      locationRef: { href: "https://cit.manaba.jp/ct/page_1" },
      // Firefox クロスコンパートメント XrayWrapper 相当で empty ArrayBuffer が返るケース
      fetchImpl: () => Promise.resolve(new Response(new Uint8Array(0), { status: 200 })),
    });
    downloader.init({ alwaysConvertKeyToPdf: true });
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(bgFetchCalled, true);
    assert.equal(previewBtn.dataset.state, "ready");
    assert.equal(previewBtn.textContent, "PDF表示");
  } finally {
    delete globalThis.chrome;
  }
});

Deno.test("ManabaKeyDownloader.removeInjectedPreviewButtons: PDF プレビュー用ボタンを誤って削除しない", async () => {
  const configText = await Deno.readTextFile(
    new URL("../source_code/config.json", import.meta.url),
  );
  const config = JSON.parse(configText);

  let queriedSelector = "";
  let keyBtnRemoved = false;
  const mockDoc = {
    querySelectorAll: (sel) => {
      if (sel.includes('[data-manaba-ext-action="preview"]')) {
        queriedSelector = sel;
        return [{ remove: () => (keyBtnRemoved = true) }];
      }
      return [];
    },
  };

  const downloader = new ManabaKeyDownloader(config, { showFormattedToast: () => {} }, {
    documentRef: mockDoc,
  });
  downloader.removeInjectedPreviewButtons();

  assert.equal(keyBtnRemoved, true);
  assert.equal(queriedSelector.includes(':not([data-manaba-ext-preview-kind="pdf"])'), true);
});

Deno.test("ManabaKeyDownloader: .key と .pptx の変換 ON/OFF は拡張子ごとに独立して効く", async () => {
  const config = JSON.parse(
    await Deno.readTextFile(new URL("../source_code/config.json", import.meta.url)),
  );
  const run = async (settings, filename) => {
    let clickHandler = null;
    const anchor = {
      href: `https://cit.manaba.jp/ct/page_1/${filename}`,
      textContent: filename,
      dataset: {},
      getAttribute: () => null,
    };
    const doc = {
      body: {},
      addEventListener: (type, fn) => {
        if (type === "click") clickHandler = fn;
      },
      removeEventListener: () => {},
      querySelectorAll: () => [],
    };
    const downloader = new ManabaKeyDownloader(config, { showFormattedToast: () => {} }, {
      documentRef: doc,
      locationRef: { href: "https://cit.manaba.jp/ct/page_1" },
      fetchImpl: () => Promise.reject(new Error("offline")),
    });
    downloader.init(settings);
    let prevented = false;
    clickHandler({
      defaultPrevented: false,
      button: 0,
      target: { closest: () => anchor },
      preventDefault: () => {
        prevented = true;
      },
      stopPropagation: () => {},
    });
    await new Promise((r) => setTimeout(r, 5));
    return prevented;
  };

  // .key 変換が OFF でも pptx 変換が ON なら pptx だけ横取りする
  const pptxOnly = { alwaysConvertKeyToPdf: false, convertPptxToPdf: true };
  assert.equal(await run(pptxOnly, "a.pptx"), true);
  assert.equal(await run(pptxOnly, "a.key"), false);
  // 逆に pptx 変換が OFF なら .key だけ横取りする
  const keyOnly = { alwaysConvertKeyToPdf: true, convertPptxToPdf: false };
  assert.equal(await run(keyOnly, "a.key"), true);
  assert.equal(await run(keyOnly, "a.pptx"), false);
});
