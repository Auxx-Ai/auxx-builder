/**
 * Rotate pages: the page's `/Rotate` turns in one undo step, markups stay where they are on the
 * unrotated page, and an export writes the turn and reads back with the markups in place.
 */
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import { INTER_WOFF_FILES, type PdfFontSource } from '../../integrations/pdf/fonts'
import { exportPdfWithMarkups } from '../export/export-pdf'
import { mapAnnotation } from '../import/markups'
import { PdfHistory, runPdfCommand } from './history'
import { rotatePagesMutation, turnedRotation } from './page-rotation'
import { PAGE_REFUSALS } from './pages'
import { markupHistory, testLine } from './test-fixtures'

const require = createRequire(import.meta.url)
const FONT_DIR = join(dirname(require.resolve('@fontsource/inter/package.json')), 'files')
const fonts: PdfFontSource = async (face) =>
  new Uint8Array(await readFile(join(FONT_DIR, INTER_WOFF_FILES[face])))

describe('rotatePagesMutation', () => {
  it('turns pages clockwise from their own rotation in one undo step, markups unchanged', () => {
    const document = structuredClone(markupHistory([testLine('line-1')]).document)
    document.pages[1].rotation = 270
    const history = new PdfHistory(document)
    const markups = structuredClone(history.document.records.markups)
    expect(runPdfCommand(history, rotatePagesMutation(['page-1', 'page-2'], 90)).status).toBe(
      'committed',
    )
    expect(history.document.pages.map((page) => page.rotation)).toEqual([90, 0])
    expect(history.document.records.markups).toEqual(markups)
    expect(runPdfCommand(history, rotatePagesMutation(['page-1'], 270)).status).toBe('committed')
    expect(history.document.pages[0].rotation).toBe(0)
    history.undo()
    expect(history.document.pages[0].rotation).toBe(90)
  })

  it('refuses no pages, a missing page and a turn that is not a quarter', () => {
    const history = markupHistory()
    const refused = (ids: string[], by: number) => {
      const result = runPdfCommand(history, rotatePagesMutation(ids, by as 90))
      return result.status === 'rejected' ? result.errors[0] : null
    }
    expect(refused([], 90)).toBe(PAGE_REFUSALS.noPages)
    expect(refused(['nope'], 90)).toBe(PAGE_REFUSALS.gone)
    expect(refused(['page-1'], 45)).toMatch(/90, 180 or 270/)
    expect(turnedRotation(270, 180)).toBe(90)
  })

  it('exports the turn as /Rotate and reads the markups back where they were', async () => {
    const source = await PDFDocument.create()
    source.addPage([595.28, 841.89])
    source.addPage([283.46, 283.46])
    const bytes = await source.save()
    const history = markupHistory([testLine('line-1')])
    runPdfCommand(history, rotatePagesMutation(['page-1'], 90))
    const written = await exportPdfWithMarkups(history.document, bytes, {
      mode: 'annotations',
      fonts,
      now: new Date('2026-10-14T12:00:00Z'),
    })
    expect((await PDFDocument.load(written)).getPage(0).getRotation().angle).toBe(90)
    const file = await readPdfAnnotations(written)
    expect(file.pages[0].rotation).toBe(90)
    const raw = file.pages[0].annotations.find((annotation) => annotation.nm === 'line-1')!
    const mapped = mapAnnotation(raw)
    if (!('mapped' in mapped)) throw new Error('The line was not read back.')
    const geometry = mapped.mapped.geometry as { start: { x: number }; end: { x: number } }
    const line = testLine('x').geometry as { start: { x: number; y: number }; end: { x: number } }
    expect(geometry.start.x).toBeCloseTo(line.start.x, 3)
    expect(geometry.end.x).toBeCloseTo(line.end.x, 3)
  })
})
