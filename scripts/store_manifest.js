// scripts/store_manifest.js — Firefox 基準マニフェストから Chrome/Edge ストア用 MV3 マニフェストを生成

/**
 * Firefox 基準の manifest.json から Chrome Web Store / Microsoft Edge Add-ons 向け manifest を生成する
 * @param {Record<string, unknown>} baseManifest
 * @returns {Record<string, unknown>}
 */
export function buildChromiumManifest(baseManifest) {
  const cloned = structuredClone(baseManifest);
  delete cloned.browser_specific_settings;
  cloned.background = {
    service_worker: "background_sw.js",
  };
  return cloned;
}

if (import.meta.main) {
  const [inputPath, outputPath] = Deno.args;
  if (!inputPath || !outputPath) {
    console.error(
      "Usage: deno run --allow-read --allow-write scripts/store_manifest.js <in> <out>",
    );
    Deno.exit(1);
  }
  const raw = JSON.parse(await Deno.readTextFile(inputPath));
  const chromium = buildChromiumManifest(raw);
  await Deno.writeTextFile(outputPath, JSON.stringify(chromium, null, 2) + "\n");
}
