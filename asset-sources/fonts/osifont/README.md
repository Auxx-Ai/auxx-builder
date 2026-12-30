# osifont

ISO 3098 technical lettering, the source of the bundled `osifont` text family (text-fonts.md FNT2). `scripts/prepare-font-metrics.mjs` subsets these files into `src/geometry/text-metrics/osifont-*.woff`.

- Upstream: https://github.com/hikikomori82/osifont, commit `2e9aa86a8a09b044e08c00f5a4a2505dc3ca9f6e` (April 16, 2026). Files copied unchanged.
- `osifont-lgpl3fe.ttf` (regular): GNU LGPL version 3 with the GPL font exception.
- `osifont-italic.ttf` (italic): GNU GPL version 3 with the GPL font exception (upstream ships the italic under that license only).
- The font exception: a document that embeds the font (a PDF export) is not covered by the license. The source of these files is the upstream repository above; this folder keeps the exact copies the app subsets.
- osifont has no bold: bold text draws in the regular or italic face (FNTQ5).
