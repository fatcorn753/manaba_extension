import assert from "node:assert/strict";
import "../source_code/shared/filename_utils.js";
import "../source_code/shared/name_validator.js";

const { NameValidator } = globalThis.ManabaExt;

const configText = await Deno.readTextFile(
  new URL("../source_code/config.json", import.meta.url),
);
const config = JSON.parse(configText);
const messages = config.ui.validation;

Deno.test("NameValidator: 空入力はエラーを返し無効とする", () => {
  const res = NameValidator.validate("   ", "main.pdf", messages);
  assert.equal(res.valid, false);
  assert.equal(res.errors.length, 1);
});

Deno.test("NameValidator: 拡張子変更・空白・全角・禁止文字に対して警告を出す", () => {
  const res = NameValidator.validate("report １?.txt", "main.pdf", messages);
  assert.equal(res.valid, true);
  assert.equal(res.sanitized, "report １_.txt");
  assert.equal(res.changed, true);
  assert.equal(res.warnings.length, 4);
});

Deno.test("NameValidator: 問題のないファイル名は警告ゼロで通す", () => {
  const res = NameValidator.validate("26G1012_report.pdf", "main.pdf", messages);
  assert.equal(res.valid, true);
  assert.equal(res.sanitized, "26G1012_report.pdf");
  assert.equal(res.warnings.length, 0);
});
