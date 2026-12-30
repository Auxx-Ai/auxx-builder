/**
 * Test-only: one font source for the export tests, read from `node_modules` once per face and
 * family and shared by every test of a worker (the writer embeds each face it draws). Imported by
 * unit tests only.
 */
import type { PdfFontSource } from '../../integrations/pdf/fonts'
import { nodeFontSource } from '../../integrations/pdf/test-fixtures'

export const exportTestFonts: PdfFontSource = nodeFontSource()
