import { describe, expect, it } from 'vitest'
import { croppedImageGeometry } from '../markups/geometry/image'
import type { PdfMarkup } from '../model/markup'
import type { PdfImageGeometry } from '../model/stamp'
import { runPdfCommand } from './history'
import {
  documentImages,
  IMAGE_COMMAND_REASONS,
  imageCommandEdits,
  imageCommandReason,
  replaceImageEdit,
} from './image'
import { setMarkupGeometriesMutation } from './markups'
import { markupHistory, testMarkup, testRectangle } from './test-fixtures'

const geometry = (extra: Partial<PdfImageGeometry> = {}): PdfImageGeometry => ({
  box: { center: { x: 100, y: 100 }, widthMm: 80, heightMm: 40, rotationDeg: 0 },
  assetId: 'a'.repeat(64),
  mediaType: 'image/png',
  pixelWidth: 400,
  pixelHeight: 200,
  ...extra,
})
const image = (id: string, extra: Partial<PdfImageGeometry> = {}, more: Partial<PdfMarkup> = {}) =>
  ({ ...testMarkup('image', geometry(extra), id), ...more }) as PdfMarkup
const stamp = (id: string) =>
  testMarkup(
    'stamp',
    { box: geometry().box, source: { kind: 'standard', standardId: 'approved' } },
    id,
  )

const setup = (markups: PdfMarkup[]) => markupHistory(markups)
const imageOf = (document: { records: { markups: PdfMarkup[] } }, id: string) =>
  document.records.markups.find((markup) => markup.id === id)?.geometry as PdfImageGeometry

describe('image commands (PIM-2)', () => {
  it('flips the selected images in one undo step and leaves other kinds alone', () => {
    const history = setup([image('a'), image('b', { flipX: true }), testRectangle('r')])
    const edits = imageCommandEdits(history.document, ['a', 'b', 'r'], 'flip-horizontal')
    expect(edits.map((edit) => edit.id)).toEqual(['a', 'b'])
    expect(runPdfCommand(history, setMarkupGeometriesMutation(edits)).status).toBe('committed')
    expect(imageOf(history.document, 'a').flipX).toBe(true)
    expect(imageOf(history.document, 'b').flipX).toBeUndefined()
    history.undo()
    expect(imageOf(history.document, 'a').flipX).toBeUndefined()
    expect(imageOf(history.document, 'b').flipX).toBe(true)
    const vertical = imageCommandEdits(history.document, ['a'], 'flip-vertical')
    expect((vertical[0].geometry as PdfImageGeometry).flipY).toBe(true)
  })

  it('turns images and stamps a quarter turn about their centers', () => {
    const history = setup([image('a'), stamp('s'), testRectangle('r')])
    const left = imageCommandEdits(history.document, ['a', 's', 'r'], 'rotate-left')
    expect(
      left.map((edit) => [edit.id, (edit.geometry as PdfImageGeometry).box.rotationDeg]),
    ).toEqual([
      ['a', 90],
      ['s', 90],
    ])
    const right = imageCommandEdits(history.document, ['a'], 'rotate-right')
    expect((right[0].geometry as PdfImageGeometry).box.rotationDeg).toBe(270)
    expect((right[0].geometry as PdfImageGeometry).box.center).toEqual({ x: 100, y: 100 })
  })

  it('resets crop, ratio and size only where there is something to reset', () => {
    const cropped = croppedImageGeometry(geometry(), { x: 0.5, y: 0, width: 0.5, height: 1 })
    const stretched = geometry({
      box: { center: { x: 0, y: 0 }, widthMm: 80, heightMm: 10, rotationDeg: 0 },
    })
    const history = setup([image('plain'), image('cropped', cropped), image('wide', stretched)])
    const ids = ['plain', 'cropped', 'wide']
    const crop = imageCommandEdits(history.document, ids, 'reset-crop')
    expect(crop.map((edit) => edit.id)).toEqual(['cropped'])
    expect((crop[0].geometry as PdfImageGeometry).box).toMatchObject({ widthMm: 80, heightMm: 40 })
    const ratio = imageCommandEdits(history.document, ids, 'reset-ratio')
    expect(ratio.map((edit) => edit.id)).toEqual(['wide'])
    expect((ratio[0].geometry as PdfImageGeometry).box.heightMm).toBe(40)
    // Reset size: the whole picture is 200 × 100 mm on paper; the cropped half takes 100 × 100.
    const sizes = new Map([['a'.repeat(64), { widthMm: 200, heightMm: 100 }]])
    const size = imageCommandEdits(history.document, ['cropped'], 'reset-size', sizes)
    expect((size[0].geometry as PdfImageGeometry).box).toMatchObject({
      widthMm: 100,
      heightMm: 100,
    })
    expect(imageCommandEdits(history.document, ['cropped'], 'reset-size')).toEqual([])
  })

  it('replaces the picture of one image', () => {
    const history = setup([
      image('a', croppedImageGeometry(geometry(), { x: 0, y: 0, width: 0.5, height: 1 })),
    ])
    const edit = replaceImageEdit(history.document, 'a', {
      assetId: 'b'.repeat(64),
      mediaType: 'image/jpeg',
      pixelWidth: 100,
      pixelHeight: 100,
    })
    expect(edit?.geometry).toMatchObject({
      assetId: 'b'.repeat(64),
      box: { widthMm: 40, heightMm: 40, center: { x: 80, y: 100 } },
    })
    expect((edit?.geometry as PdfImageGeometry | undefined)?.crop).toBeUndefined()
    expect(replaceImageEdit(history.document, 'nope', geometry())).toBeNull()
  })

  it('skips locked markups and says why a command is not offered', () => {
    const history = setup([
      image('a'),
      image('locked', {}, { locked: true }),
      testRectangle('r'),
      stamp('s'),
    ])
    const { document } = history
    expect(
      imageCommandEdits(document, ['a', 'locked'], 'flip-horizontal').map((e) => e.id),
    ).toEqual(['a'])
    expect(imageCommandReason(document, ['r'], 'flip-horizontal')).toBe(IMAGE_COMMAND_REASONS.none)
    expect(imageCommandReason(document, ['locked'], 'flip-vertical')).toBe(
      IMAGE_COMMAND_REASONS.locked,
    )
    expect(imageCommandReason(document, ['a', 'locked'], 'flip-vertical')).toBeNull()
    expect(imageCommandReason(document, ['a', 'locked'], 'crop')).toBe(IMAGE_COMMAND_REASONS.one)
    expect(imageCommandReason(document, ['a', 'r'], 'replace')).toBe(IMAGE_COMMAND_REASONS.one)
    expect(imageCommandReason(document, ['a'], 'crop')).toBeNull()
    expect(imageCommandReason(document, ['locked'], 'crop')).toBe(IMAGE_COMMAND_REASONS.locked)
    expect(imageCommandReason(document, ['locked'], 'save-as')).toBeNull()
    expect(imageCommandReason(document, ['a'], 'reset-crop')).toBe(IMAGE_COMMAND_REASONS.notCropped)
    expect(imageCommandReason(document, ['a'], 'reset-ratio')).toBe(
      IMAGE_COMMAND_REASONS.notStretched,
    )
    expect(imageCommandReason(document, ['a'], 'reset-size')).toBeNull()
    expect(imageCommandReason(document, ['s'], 'rotate-left')).toBeNull()
    expect(imageCommandReason(document, ['r'], 'rotate-right')).toBe(IMAGE_COMMAND_REASONS.noBox)
    // A locked image refuses the mutation itself too.
    const refused = runPdfCommand(
      history,
      setMarkupGeometriesMutation([{ id: 'locked', geometry: geometry({ flipX: true }) }]),
    )
    expect(refused.status).toBe('rejected')
  })
})

describe('the images of a document (PIM-4, Recent images)', () => {
  it('lists each stored picture once, newest first, with how often it is placed', () => {
    const at = (id: string, assetId: string, createdAt: string, subject: string) =>
      ({ ...image(id, { assetId }), createdAt, subject }) as PdfMarkup
    const { document } = setup([
      at('a', 'a'.repeat(64), '2026-10-13T08:00:00.000Z', 'Logo'),
      at('b', 'b'.repeat(64), '2026-10-13T09:00:00.000Z', 'Site photo'),
      at('c', 'a'.repeat(64), '2026-10-13T10:00:00.000Z', 'Logo, again'),
      testRectangle('r'),
    ])
    expect(documentImages(document)).toEqual([
      {
        assetId: 'a'.repeat(64),
        mediaType: 'image/png',
        pixelWidth: 400,
        pixelHeight: 200,
        name: 'Logo, again',
        count: 2,
      },
      {
        assetId: 'b'.repeat(64),
        mediaType: 'image/png',
        pixelWidth: 400,
        pixelHeight: 200,
        name: 'Site photo',
        count: 1,
      },
    ])
    expect(documentImages(setup([testRectangle('r')]).document)).toEqual([])
  })
})
