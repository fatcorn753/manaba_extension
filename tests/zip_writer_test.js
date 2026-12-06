import assert from "node:assert/strict";
import "../source_code/shared/zip_reader.js";
import "../source_code/shared/zip_writer.js";
import "../source_code/shared/filename_utils.js";

const { ZipReader, ZipWriter, FilenameUtils } = globalThis.ManabaExt;

Deno.test("ZipWriter: 作った ZIP を ZipReader で読み戻せる (日本語名・空データ含む)", async () => {
  const a = new Uint8Array([1, 2, 3, 4, 5]);
  const b = new Uint8Array(70_000).map((_, i) => i % 251);
  const zip = ZipWriter.build([
    { name: "slide2_audio1.m4a", data: a },
    { name: "第6課_slide3_video2.mp4", data: b },
    { name: "empty.bin", data: new Uint8Array(0) },
  ]);
  const reader = new ZipReader(zip);
  assert.deepEqual(reader.listEntries().map((e) => e.name), [
    "slide2_audio1.m4a",
    "第6課_slide3_video2.mp4",
    "empty.bin",
  ]);
  assert.deepEqual(await reader.readEntry("slide2_audio1.m4a"), a);
  assert.deepEqual(await reader.readEntry("第6課_slide3_video2.mp4"), b);
  assert.equal((await reader.readEntry("empty.bin")).length, 0);
});

Deno.test("FilenameUtils.toMediaZipFilename: 元名から _media.zip を作る", () => {
  assert.equal(FilenameUtils.toMediaZipFilename("第6課.pptx"), "第6課_media.zip");
});
