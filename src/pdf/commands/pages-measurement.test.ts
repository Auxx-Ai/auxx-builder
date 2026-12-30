/**
 * Page operations meeting PDF-3's records: calibrations go with their pages, measurements keep
 * valid types in the target document, and the Markups List follows the page order and labels.
 */
import { describe, expect, it } from 'vitest'
import { pageClipboard, pastedPagesRequest } from '../clipboard/page-clipboard'
import { markupClipboard, pastedMarkups, pasteMarkupsMutation } from '../clipboard/clipboard'
import { markupsListEntriesInDocument } from '../list/entries-scan'
import { rectangleOutline } from '../measure/regions'
import type { PdfDocument, PdfPage } from '../model/document'
import { createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMeasurementMarkup } from '../model/markup'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import { addPdfScaleRegion, setPdfScale } from './calibrations'
import { type PdfHistory, runPdfCommand } from './history'
import { addPdfMarkupType, setPdfMarkupsType } from './markup-types'
import { addMarkupsMutation } from './markups'
import { duplicatePdfMeasurementType } from './measurement-types'
import { deletePagesMutation, insertPagesMutation } from './pages'
import { renamePageMutation } from './rename'
import { markupHistory, testId, testLine, testMarkup } from './test-fixtures'

const at = { newId: testId }
const quarterInch = {
  ratio: 48,
  source: { kind: 'preset' as const, presetId: 'arch-48' },
  format: defaultMeasureFormat('imperial'),
}

/** A history with a page scale on page 1, a region on page 2 and a "Wall" length on page 1. */
function measuredHistory(): { history: PdfHistory; wallTypeId: string; lengthId: string } {
  const history = markupHistory([testLine('line-1')])
  expect(setPdfScale(history, { kind: 'page' }, ['page-1'], quarterInch, at).status).toBe(
    'committed',
  )
  const region = addPdfScaleRegion(
    history,
    {
      pageId: 'page-2',
      outline: rectangleOutline({ x: 10, y: 10 }, { x: 50, y: 50 }),
      scale: quarterInch,
    },
    at,
  )
  expect(region.result.status).toBe('committed')
  const wallTypeId = duplicatePdfMeasurementType(
    history,
    defaultMeasurementTypeId('measure-length'),
    'Wall',
    at,
  ).typeId!
  expect(wallTypeId).toBeTruthy()
  const length = createMeasurementMarkup(
    history.document,
    {
      kind: 'measure-length',
      pageId: 'page-1',
      geometry: { a: { x: 10, y: 10 }, b: { x: 60, y: 10 }, offsetMm: 5 },
      author: 'Ann',
      typeId: wallTypeId,
    },
    testId,
  )
  expect(
    runPdfCommand(history, (candidate) => void candidate.records.markups.push(length)).status,
  ).toBe('committed')
  return { history, wallTypeId, lengthId: length.id }
}

const newPage = (id: string, sourceIndex: number): PdfPage => ({
  id,
  sourceIndex,
  label: id,
  widthMm: 210,
  heightMm: 297,
  rotation: 0,
  scaleRegions: [],
})

/** The document's source with `count` more pages appended (as `appendSourcePages` makes it). */
const grown = (document: PdfDocument, count: number) => ({
  ...document.source,
  assetId: `${document.source.assetId.slice(0, -4)}${String(document.source.pageCount + count).padStart(4, '0')}`,
  pageCount: document.source.pageCount + count,
})

/** Inserts copies of `pageIds` of `from` at the end of `history`'s document (as a paste does). */
function pastePages(history: PdfHistory, from: PdfDocument, pageIds: string[]) {
  const clipboard = pageClipboard(from, pageIds)!
  const request = pastedPagesRequest(history.document, clipboard, 'self', at)
  const ids = pageIds.map((_, index) => `pasted-${index}-${testId()}`)
  const first = history.document.source.pageCount
  const pages = ids.map((id, index) => newPage(id, first + index))
  return {
    ids,
    result: runPdfCommand(
      history,
      insertPagesMutation({
        previousAssetId: history.document.source.assetId,
        source: grown(history.document, ids.length),
        index: history.document.pages.length,
        pages,
        markups: request.markups(ids),
        calibrations: request.calibrations(ids),
        measurementTypes: request.measurementTypes,
        markupTypes: request.markupTypes,
      }),
    ),
  }
}

describe('page operations and calibrations', () => {
  it('deleting a page removes its calibrations in the same undo step', () => {
    const { history } = measuredHistory()
    const before = structuredClone(history.document)
    expect(runPdfCommand(history, deletePagesMutation(['page-2'])).status).toBe('committed')
    expect(history.document.records.calibrations.map((c) => c.pageId)).toEqual(['page-1'])
    history.undo()
    expect(history.document.records.calibrations).toEqual(before.records.calibrations)
    expect(history.document.pages).toEqual(before.pages)
  })

  it('copied pages carry their page scale and regions with new ids on the new pages', () => {
    const { history } = measuredHistory()
    const source = structuredClone(history.document)
    const { ids, result } = pastePages(history, source, ['page-1', 'page-2'])
    expect(result.status).toBe('committed')
    const calibrations = history.document.records.calibrations
    expect(calibrations).toHaveLength(4)
    const copies = calibrations.filter((c) => ids.includes(c.pageId))
    expect(copies.map((c) => [c.pageId, c.region?.name ?? null])).toEqual([
      [ids[0], null],
      [ids[1], 'Region 1'],
    ])
    const originalIds = new Set(source.records.calibrations.map((c) => c.id))
    expect(copies.every((c) => !originalIds.has(c.id))).toBe(true)
    // One undo step takes the pages and their calibrations away.
    history.undo()
    expect(history.document.records.calibrations).toEqual(source.records.calibrations)
  })
})

describe('page operations and measurement types', () => {
  it('pages pasted into another document bring the types their measurements use', () => {
    const { history: from, wallTypeId } = measuredHistory()
    const target = markupHistory()
    const { ids, result } = pastePages(target, from.document, ['page-1'])
    expect(result.status).toBe('committed')
    const pasted = target.document.records.markups.find(
      (m) => m.pageId === ids[0] && m.kind === 'measure-length',
    ) as PdfMeasurementMarkup
    expect(pasted.typeId).toBe(wallTypeId)
    expect(target.document.records.measurementTypes.find((t) => t.id === wallTypeId)?.name).toBe(
      'Wall',
    )
  })

  it('a target type of the same kind and name takes the measurement; an unknown type falls to Default', () => {
    const { history: from, wallTypeId } = measuredHistory()
    const target = markupHistory()
    const ownWall = duplicatePdfMeasurementType(
      target,
      defaultMeasurementTypeId('measure-length'),
      'wall',
      at,
    ).typeId
    const { ids } = pastePages(target, from.document, ['page-1'])
    const pasted = target.document.records.markups.find(
      (m) => m.pageId === ids[0] && m.kind === 'measure-length',
    ) as PdfMeasurementMarkup
    expect(pasted.typeId).toBe(ownWall)
    expect(target.document.records.measurementTypes.some((t) => t.id === wallTypeId)).toBe(false)

    // An older clipboard without its types: the kind's Default.
    const clipboard = pageClipboard(from.document, ['page-1'])!
    delete clipboard.measurementTypes
    const other = markupHistory()
    const request = pastedPagesRequest(other.document, clipboard, 'self', at)
    const result = runPdfCommand(
      other,
      insertPagesMutation({
        previousAssetId: other.document.source.assetId,
        source: grown(other.document, 1),
        index: 2,
        pages: [newPage('p-new', other.document.source.pageCount)],
        markups: request.markups(['p-new']),
        calibrations: request.calibrations(['p-new']),
        measurementTypes: request.measurementTypes,
      }),
    )
    expect(result.status).toBe('committed')
    const fallen = other.document.records.markups.find(
      (m) => m.kind === 'measure-length',
    ) as PdfMeasurementMarkup
    expect(fallen.typeId).toBe(defaultMeasurementTypeId('measure-length'))
  })

  it('markups pasted into another document bring their measurement types', () => {
    const { history: from, wallTypeId, lengthId } = measuredHistory()
    const length = from.document.records.markups.find((m) => m.id === lengthId)!
    const clipboard = markupClipboard(from.document, [length])!
    expect(clipboard.measurementTypes?.map((t) => t.id)).toEqual([wallTypeId])
    const target = markupHistory()
    const markups = pastedMarkups(
      target.document,
      clipboard,
      { mode: 'in-place', pageId: 'page-1' },
      at,
    )!
    expect(runPdfCommand(target, pasteMarkupsMutation(markups, clipboard, at)).status).toBe(
      'committed',
    )
    expect(target.document.records.measurementTypes.some((t) => t.id === wallTypeId)).toBe(true)
  })
})

describe('the Markups List and page operations', () => {
  it('shows the page label of the page order after a paste and a rename', () => {
    const { history } = measuredHistory()
    const { ids } = pastePages(history, structuredClone(history.document), ['page-1'])
    expect(runPdfCommand(history, renamePageMutation(ids[0], 'A-101')).status).toBe('committed')
    const pasted = markupsListEntriesInDocument(history.document).filter(
      (entry) => entry.markup.pageId === ids[0],
    )
    expect(pasted.length).toBeGreaterThan(0)
    expect(pasted.every((entry) => entry.text.page === 'A-101' && entry.pageIndex === 2)).toBe(true)
  })
})

describe('page operations and markup types (pdf-markup-types.md, MT2)', () => {
  /** A document with a polygon on page 1 following "Wet area" (green). */
  function typedSource() {
    const from = markupHistory()
    const typeId = addPdfMarkupType(from, 'polygon', 'Wet area', {
      style: { fillColor: '#00aa00', opacity: 0.25 },
    }).typeId!
    const polygon = testMarkup('polygon', {
      points: [
        { x: 10, y: 10 },
        { x: 40, y: 10 },
        { x: 40, y: 40 },
      ],
    })
    expect(runPdfCommand(from, addMarkupsMutation([polygon])).status).toBe('committed')
    expect(setPdfMarkupsType(from, [polygon.id], typeId).status).toBe('committed')
    return { from, typeId }
  }

  it('pages pasted into another document bring the types their markups follow', () => {
    const { from, typeId } = typedSource()
    expect(pageClipboard(from.document, ['page-1'])!.markupTypes?.map((t) => t.id)).toEqual([
      typeId,
    ])
    const target = markupHistory()
    const { ids, result } = pastePages(target, from.document, ['page-1'])
    expect(result.status).toBe('committed')
    const pasted = target.document.records.markups.find(
      (m) => m.pageId === ids[0] && m.kind === 'polygon',
    )!
    expect(pasted.markupTypeId).toBe(typeId)
    expect(target.document.records.markupTypes?.map((t) => t.name)).toEqual(['Wet area'])
    expect(pasted.style.fillColor).toBe('#00aa00')
  })

  it("the target's type of the same kind and name wins", () => {
    const { from, typeId } = typedSource()
    const target = markupHistory()
    const own = addPdfMarkupType(target, 'polygon', 'wet AREA', {
      style: { fillColor: '#0000ff', opacity: 0.5 },
    }).typeId!
    const { ids } = pastePages(target, from.document, ['page-1'])
    const pasted = target.document.records.markups.find(
      (m) => m.pageId === ids[0] && m.kind === 'polygon',
    )!
    expect(pasted.markupTypeId).toBe(own)
    expect(pasted.style.fillColor).toBe('#0000ff')
    expect(target.document.records.markupTypes?.some((t) => t.id === typeId)).toBe(false)
  })
})
