/**
 * PDFium in Node (tests and the golden-set runs): the WASM read from `node_modules`. Test support:
 * nothing in the app imports it.
 */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { loadPdfium, type PdfiumModule } from './pdfium-module'

export function loadPdfiumInNode(): Promise<PdfiumModule> {
  return loadPdfium(async () => {
    const path = createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm')
    const bytes = await readFile(path)
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  })
}
