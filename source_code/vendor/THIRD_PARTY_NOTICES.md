# Third-Party Notices

`source_code/vendor/iwork_parser.js` bundles the pure-JavaScript iWork (`.key`) parser from:

- `@file-viewer/renderer-iwork` (Apache-2.0 License) — https://github.com/flyfish-dev/file-viewer
- `keynote-archives` (MIT License)
- `jszip` (MIT OR GPL-3.0-or-later)
- `pako` (MIT AND Zlib)
- `snappyjs` (MIT License)
- `@protobuf-ts/runtime` (Apache-2.0 License)

The unused ExcelJS/SheetJS dependency (`styled-exceljs`) and `@xmldom/xmldom` are stubbed out so the Keynote parser runs with browser-native APIs in a compact bundle.
