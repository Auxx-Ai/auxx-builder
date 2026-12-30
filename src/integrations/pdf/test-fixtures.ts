/**
 * Test-only: the bundled WOFF files read from disk for any family face (the browser fetches the
 * same files by URL through `browserFontSource`). Imported by unit tests only.
 */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TEXT_FONT_FILES } from '../../geometry/text-fonts'
import { cachedFontSource, type PdfFontSource } from './fonts'

const require = createRequire(import.meta.url)

/** Path of one family face's WOFF file under `node_modules`. */
export function fontFilePath(
  family: keyof typeof TEXT_FONT_FILES,
  face: keyof (typeof TEXT_FONT_FILES)['inter']['files'],
): string {
  const spec = TEXT_FONT_FILES[family]
  // The symbol face's subset is this repository's own file.
  if (spec.local)
    return fileURLToPath(
      new URL(`../../geometry/text-metrics/${spec.files[face]}`, import.meta.url),
    )
  const dir = dirname(require.resolve(`${spec.package}/package.json`))
  return join(dir, 'files', spec.files[face])
}

/** A font source over the files on disk, for every family. */
export const nodeFontSource = (): PdfFontSource =>
  cachedFontSource(
    async (family, face) => new Uint8Array(await readFile(fontFilePath(family, face))),
  )
