/**
 * The files the PDF worker asks the page for (`BinaryDataFactory` of pdfjs-dist, used with
 * `useWorkerFetch: false`): the WebAssembly image decoders and the two symbol fonts. The library
 * expects a folder URL and appends a file name; the build gives every file a hashed name, so each
 * is a lazy asset URL here (Vite `?url`), fetched only when a PDF needs it. A file that is not
 * listed is refused, which the worker answers with its own fallback (no CMaps are shipped:
 * a PDF that names a predefined CJK encoding draws those glyphs as missing).
 */
import { fetchBytes } from './fetch-bytes'

const FILES: Readonly<Record<string, () => Promise<{ default: string }>>> = {
  // JBIG2 (black-and-white scans) and JPEG 2000 images.
  'jbig2.wasm': () => import('pdfjs-dist/wasm/jbig2.wasm?url'),
  'openjpeg.wasm': () => import('pdfjs-dist/wasm/openjpeg.wasm?url'),
  // The standard fonts a system font cannot stand in for.
  'FoxitSymbol.pfb': () => import('pdfjs-dist/standard_fonts/FoxitSymbol.pfb?url'),
  'FoxitDingbats.pfb': () => import('pdfjs-dist/standard_fonts/FoxitDingbats.pfb?url'),
}

/** Passed as `BinaryDataFactory`; the library constructs it and calls `fetch`. */
export class PdfBinaryData {
  async fetch({ filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    if (!Object.hasOwn(FILES, filename)) throw new Error(`No PDF data file ${filename}.`)
    const { default: url } = await FILES[filename]()
    return new Uint8Array(await fetchBytes(url, `Unable to load PDF data file ${filename}.`))
  }
}
