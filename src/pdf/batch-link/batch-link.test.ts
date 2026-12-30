/**
 * Batch Link's review from the drawing index's callouts: rows per callout with its narrowed hotspot
 * (LK5), targets by sheet number then page label across the set (LK3, LK4), ambiguous callouts as a
 * choice, re-runs that keep, update and remove, and pages not indexed yet left alone.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import type { CalloutTarget, IndexedCallout } from '../drawing-index/passes'
import { addLinkMutation, newLinkMarkup, setLinkActionMutation } from '../links/commands'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import { LINKS_LAYER_ID } from '../model/link'
import {
  type BatchLinkReading,
  type BatchLinkRow,
  batchLinkChoose,
  batchLinkMutation,
  batchLinkReview,
  batchLinkRowCheckable,
  batchLinkTargetCheckedByDefault,
  batchLinkTargets,
} from './review'

function documentOf(id: string, labels: readonly string[]): PdfDocument {
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: `${id}.pdf`,
    byteLength: 10,
    pageCount: labels.length,
    pages: labels.map((_, sourceIndex) => ({
      sourceIndex,
      widthMm: 900,
      heightMm: 600,
      rotation: 0 as const,
    })),
  })
  document.documentId = id
  document.name = id
  document.pages.forEach((page, index) => {
    page.id = `${id}-p${index + 1}`
    page.label = labels[index]
  })
  return document
}

const hitBox = (x: number, y = 470) => ({
  center: { x, y },
  widthMm: 20,
  heightMm: 5,
  rotationDeg: 0,
})

/** A callout of the index: `reference` at `x`, naming `targets` (default: its own sheet). */
function callout(
  reference: string,
  x: number,
  targets: CalloutTarget[] = [{ sheet: reference.replace(/^\d+\//, '') }],
  line = `SEE ${reference}`,
): IndexedCallout {
  const slash = reference.indexOf('/')
  return {
    id: `callout:${reference}:${x}`,
    text: line,
    detail: slash > 0 ? reference.slice(0, slash) : null,
    sheet: targets[0].sheet,
    boxMm: { minX: x - 30, minY: 467, maxX: x + 30, maxY: 473 },
    reference,
    hotspot: hitBox(x),
    targets,
  }
}

/** Readings by document: each page's callouts by page id (a page left out is not indexed). */
const readingsOf = (
  documents: Record<string, Record<string, IndexedCallout[]>>,
): Map<string, BatchLinkReading> =>
  new Map(
    Object.entries(documents).map(([id, pages]) => [
      id,
      { callouts: new Map(Object.entries(pages)) },
    ]),
  )

let ids = 0
const identity = () => ({
  author: 'Tester',
  now: '2026-10-20T00:00:00.000Z',
  newId: () => `id-${++ids}`,
})
const checked = (rows: readonly BatchLinkRow[]) => rows.filter(batchLinkRowCheckable)

describe('batchLinkReview from callouts', () => {
  const set = () => documentOf('set', ['A-101', 'A-201', 'A-501'])
  const firstReading = readingsOf({
    set: {
      'set-p1': [
        callout('A-101', 850),
        callout('A-201', 150, undefined, 'REFER TO A-201 FOR FINISHES'),
        callout('5/A-501', 300),
      ],
      'set-p2': [callout('A-101', 150)],
      'set-p3': [],
    },
  })

  it('lists one New row per callout over its reference, skipping a page’s own sheet, and creates them in one step', () => {
    const history = new PdfHistory(set())
    const targets = batchLinkTargets([history.document])
    const rows = batchLinkReview([history.document], targets, firstReading)
    expect(rows.map((row) => [row.state, row.pageId, row.text, row.target?.label])).toEqual([
      ['new', 'set-p1', 'A-201', 'A-201'],
      ['new', 'set-p1', '5/A-501', 'A-501'],
      ['new', 'set-p2', 'A-101', 'A-101'],
    ])
    expect(rows.map((row) => row.pattern)).toEqual(['label', 'detail/label', 'label'])
    expect(rows[0].line).toBe('REFER TO A-201 FOR FINISHES')
    // The hotspot is the callout's reference, not its line (LK5).
    expect(rows[0].box).toEqual(hitBox(150))
    expect(rows[0].action).toEqual({ kind: 'page', pageId: 'set-p2' })

    expect(
      runPdfCommand(history, batchLinkMutation(checked(rows), 'run-1', identity())).status,
    ).toBe('committed')
    const links = history.document.records.markups
    expect(links).toHaveLength(3)
    expect(links.every((link) => link.kind === 'link' && link.layerId === LINKS_LAYER_ID)).toBe(
      true,
    )
    expect(links.map((link) => link.generated)).toEqual([
      { batchLinkRunId: 'run-1', matchedText: 'A-201' },
      { batchLinkRunId: 'run-1', matchedText: '5/A-501' },
      { batchLinkRunId: 'run-1', matchedText: 'A-101' },
    ])
    history.undo()
    expect(history.document.records.markups).toHaveLength(0)
    expect(history.canUndo).toBe(false)
  })

  it('keeps, updates and removes the links of an earlier run and never touches hand-made ones', () => {
    const history = new PdfHistory(set())
    const targets = batchLinkTargets([history.document])
    const first = batchLinkReview([history.document], targets, firstReading)
    runPdfCommand(history, batchLinkMutation(checked(first), 'run-1', identity()))
    // A hand-drawn link, and a generated one edited by hand (its tag dropped).
    const hand = newLinkMarkup(
      'set-p1',
      { shape: 'rectangle', box: hitBox(600) },
      { kind: 'url', url: 'https://example.com' },
      { id: 'hand', author: 'Tester', now: '2026-10-20T00:00:00.000Z' },
    )
    runPdfCommand(history, addLinkMutation(hand))
    const edited = history.document.records.markups.find(
      (m) => m.generated?.matchedText === 'A-101',
    )
    runPdfCommand(
      history,
      setLinkActionMutation(edited?.id as string, { kind: 'page', pageId: 'set-p3' }),
    )

    // The second run: `A-201` unchanged, `5/A-501` moved, the `A-101` callout on page 2 under the
    // link edited by hand (no row), and a callout `A-501` new on page 2.
    const second = readingsOf({
      set: {
        'set-p1': [callout('A-201', 150), callout('5/A-501', 305)],
        'set-p2': [callout('A-101', 150), callout('A-501', 400)],
        'set-p3': [],
      },
    })
    const rows = batchLinkReview([history.document], targets, second)
    expect(rows.map((row) => [row.state, row.text])).toEqual([
      ['keep', 'A-201'],
      ['update', '5/A-501'],
      ['new', 'A-501'],
    ])

    runPdfCommand(history, batchLinkMutation(checked(rows), 'run-2', identity()))
    const updated = history.document.records.markups.find(
      (m) => m.generated?.matchedText === '5/A-501',
    )
    expect(updated?.generated?.batchLinkRunId).toBe('run-2')
    expect(
      updated?.kind === 'link' &&
        updated.geometry.shape !== 'polygon' &&
        updated.geometry.box.center.x,
    ).toBe(305)
    // A third run where `5/A-501` is gone: Remove.
    const third = readingsOf({
      set: {
        'set-p1': [callout('A-201', 150)],
        'set-p2': [callout('A-101', 150), callout('A-501', 400)],
        'set-p3': [],
      },
    })
    const last = batchLinkReview([history.document], targets, third)
    expect(last.map((row) => [row.state, row.text])).toEqual([
      ['keep', 'A-201'],
      ['keep', 'A-501'],
      ['remove', '5/A-501'],
    ])
    const before = history.document.records.markups.length
    runPdfCommand(history, batchLinkMutation(checked(last), 'run-3', identity()))
    const after = history.document.records.markups
    expect(after).toHaveLength(before - 1)
    expect(after.find((m) => m.id === 'hand')).toBeDefined()
    expect(after.find((m) => m.id === edited?.id)?.generated).toBeUndefined()
  })

  it('leaves the links of pages not indexed yet alone', () => {
    const history = new PdfHistory(set())
    const targets = batchLinkTargets([history.document])
    runPdfCommand(
      history,
      batchLinkMutation(
        checked(batchLinkReview([history.document], targets, firstReading)),
        'run-1',
        identity(),
      ),
    )
    // Only page 3 is current (the others are still indexing): nothing to remove.
    const partial = readingsOf({ set: { 'set-p3': [] } })
    expect(batchLinkReview([history.document], targets, partial)).toEqual([])
  })

  it('resolves a callout into another PDF of the set by sheet number, then by page label (LK3, LK4)', () => {
    const arch = documentOf('arch', ['1', '2'])
    const struct = documentOf('struct', ['S-101', 'Foundations'])
    // The index read sheet numbers on the architectural PDF only (its pages are labelled 1, 2).
    const sheetNumbers = new Map([
      [
        'arch',
        new Map([
          ['arch-p1', 'A-101'],
          ['arch-p2', 'A-201'],
        ]),
      ],
    ])
    const targets = batchLinkTargets([arch, struct], undefined, sheetNumbers)
    expect(targets.map((t) => [t.label, t.sheetNumber, t.pageLabel])).toEqual([
      ['A-101', 'A-101', '1'],
      ['A-201', 'A-201', '2'],
      ['S-101', undefined, 'S-101'],
      ['Foundations', undefined, 'Foundations'],
    ])
    const rows = batchLinkReview(
      [arch, struct],
      targets,
      readingsOf({
        arch: {
          'arch-p1': [
            callout('5/S-101', 100, [{ sheet: 'S-101', documentId: 'struct' }]),
            callout('A-201', 200),
          ],
        },
        struct: {
          'struct-p1': [
            callout('A-101', 100, [{ sheet: 'A-101', documentId: 'arch' }]),
            callout('FOUNDATIONS', 200, [{ sheet: 'Foundations', label: true }]),
          ],
        },
      }),
    )
    expect(rows.map((row) => row.action)).toEqual([
      {
        kind: 'document',
        documentId: 'struct',
        fileName: 'struct.pdf',
        pageLabel: 'S-101',
        pageIndex: 0,
      },
      { kind: 'page', pageId: 'arch-p2' },
      { kind: 'document', documentId: 'arch', fileName: 'arch.pdf', pageLabel: '1', pageIndex: 0 },
      { kind: 'page', pageId: 'struct-p2' },
    ])
  })

  it('offers the sheets of an ambiguous callout as a choice, unchecked until one is picked (LK4)', () => {
    const document = documentOf('s', ['S2.09', 'A2.09', 'S0.01'])
    const history = new PdfHistory(document)
    const targets = batchLinkTargets([document])
    const reading = readingsOf({
      s: { 's-p3': [callout('1/2.09', 100, [{ sheet: 'S2.09' }, { sheet: 'A2.09' }])] },
    })
    const [row] = batchLinkReview([document], targets, reading)
    expect(row.target).toBeNull()
    expect(row.action).toBeNull()
    expect(row.choices?.map((t) => t.label)).toEqual(['S2.09', 'A2.09'])
    expect(batchLinkRowCheckable(row)).toBe(false)
    const chosen = batchLinkChoose(row, 's:s-p2')
    expect(chosen.target?.label).toBe('A2.09')
    expect(chosen.action).toEqual({ kind: 'page', pageId: 's-p2' })
    expect(batchLinkRowCheckable(chosen)).toBe(true)
    runPdfCommand(history, batchLinkMutation([chosen], 'run-1', identity()))
    // A re-run keeps the target the link was given.
    const [again] = batchLinkReview([history.document], targets, reading)
    expect([again.state, again.target?.label]).toEqual(['keep', 'A2.09'])
    // Skipping one of the two leaves the other: no choice to make.
    const [single] = batchLinkReview(
      [document],
      targets.filter((t) => t.label !== 'A2.09'),
      reading,
    )
    expect([single.target?.label, single.choices]).toEqual(['S2.09', undefined])
  })

  it('prefers the callout’s own document when a sheet is in another PDF too', () => {
    const a = documentOf('a', ['A-101', 'A-201'])
    const b = documentOf('b', ['A-201'])
    const rows = batchLinkReview(
      [a, b],
      batchLinkTargets([a, b]),
      readingsOf({
        a: {
          'a-p1': [
            callout('A-201', 100, [{ sheet: 'A-201' }, { sheet: 'A-201', documentId: 'b' }]),
          ],
        },
      }),
    )
    expect(rows.map((row) => row.action)).toEqual([{ kind: 'page', pageId: 'a-p2' }])
  })

  it('leaves numeric labels unchecked by default', () => {
    expect(batchLinkTargetCheckedByDefault({ label: '12' })).toBe(false)
    expect(batchLinkTargetCheckedByDefault({ label: 'A-101' })).toBe(true)
  })
})
