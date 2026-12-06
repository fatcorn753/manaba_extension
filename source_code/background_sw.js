// background_sw.js — Chrome / Edge Manifest V3 Service Worker エントリポイント

importScripts(
  "vendor/key2pdf.bundle.js",
  "shared/browser_api.js",
  "shared/filename_utils.js",
  "shared/zip_reader.js",
  "shared/zip_writer.js",
  "shared/pdf_builder.js",
  "shared/iwork_pdf_renderer.js",
  "shared/key_converter.js",
  "shared/config_loader.js",
  "background.js",
);
