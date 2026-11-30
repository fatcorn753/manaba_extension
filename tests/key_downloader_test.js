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
