/**
 * Placed signatures on stamps: the source kind and its vector art are validated atomically.
 */
import { describe, expect, it } from 'vitest'
import { pdfDocumentAssetIds } from './assets'
import { type PdfDocument } from './document'
import { createPdfDocument } from './factory'
import {
  defaultMarkupStyle,
  defaultMarkupSubject,
  markupDefaultSubject,
  type PdfMarkup,
} from './markup'
import { parsePdfDocument, readPdfDocument, serializePdfDocument } from './serialization'
import {
  PDF_VECTOR_ART_MAX_NUMBERS,
  type PdfStampSource,
  type PdfVectorArt,
  stampAssetId,
  stampPicture,
  stampVectorArt,
} from './stamp'
import { pdfDocumentErrors } from './validation'
import { vectorArtErrors } from './vector-art'

const ASSET = 'a'.repeat(64)
const PICTURE = 'b'.repeat(64)
const STAMP = 'c'.repeat(64)
const AT = '2026-10-12T10:00:00.000Z'

const DRAWN: PdfVectorArt = {
  paint: 'stroke',
  width: 120,
  height: 40,
  strokeWidth: 2,
  paths: [
    [1, 1, 60.123456, 39, 119, 1],
    // A dot repeats its point.
    [100, 30, 100, 30],
  ],
}
/** An "o" (a ring with its counter) and a bar. */
const TYPED: PdfVectorArt = {
  paint: 'fill',
  width: 100,
  height: 50,
  shapes: [
    [
      [0, 0, 0, 50, 40, 50, 40, 0],
      [10, 10, 30, 10, 30, 40, 10, 40],
    ],
    [[60, 0, 100, 0, 100, 10, 60, 10]],
  ],
}

function base(): PdfDocument {
  let n = 0
  return createPdfDocument(
    {
      assetId: ASSET,
      fileName: 'Contract.pdf',
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 215.9, heightMm: 279.4, rotation: 0 }],
    },
    () => `id-${++n}`,
  )
}

function stamp(document: PdfDocument, id: string, source: PdfStampSource): PdfMarkup {
  return {
    id,
    pageId: document.pages[0].id,
    kind: 'stamp',
    geometry: {
      box: { center: { x: 100, y: 50 }, widthMm: 36, heightMm: 12, rotationDeg: 0 },
      source,
    },
    subject: source.kind === 'signature' ? markupSubject(source.mark) : 'Stamp',
    author: 'Ann',
    statusId: 'none',
    layerId: 'markups',
    comments: [],
    createdAt: AT,
    modifiedAt: AT,
    locked: false,
    style: { ...defaultMarkupStyle('stamp'), strokeColor: '#000000' },
  }
}
const markupSubject = (mark: 'signature' | 'initials') =>
  mark === 'signature' ? 'Signature' : 'Initials'

/** A document with a drawn, a typed and a picture signature. */
function signed(): PdfDocument {
  const doc = base()
  doc.records.markups = [
    stamp(doc, 'm-drawn', { kind: 'signature', name: 'Ann Lee', mark: 'signature', art: DRAWN }),
    stamp(doc, 'm-typed', { kind: 'signature', name: 'Ann Lee', mark: 'initials', art: TYPED }),
    stamp(doc, 'm-picture', {
      kind: 'signature',
      name: 'Ann Lee',
      mark: 'signature',
      art: { assetId: PICTURE, mediaType: 'image/png' },
    }),
  ]
  return doc
}

const source = (doc: Record<string, any>, id: string): Record<string, any> =>
  doc.records.markups.find((m: PdfMarkup) => m.id === id).geometry.source

describe('PDF schema 6 signature stamps', () => {
  it('validates and round-trips drawn, typed and picture signatures, art unrounded', () => {
    const doc = signed()
    expect(pdfDocumentErrors(doc)).toEqual([])
    // Art units are free: saving rounds the box to 0.01 mm, never the art.
    expect(parsePdfDocument(serializePdfDocument(doc))).toEqual({
      status: 'ok',
      document: doc,
      upgraded: false,
    })
  })

  it('refuses every invalid signature atomically', () => {
    const cases: Array<[string, (d: Record<string, any>) => void]> = [
      ['source key', (d) => (source(d, 'm-drawn').assetId = PICTURE)],
      ['no name', (d) => delete source(d, 'm-drawn').name],
      ['blank name', (d) => (source(d, 'm-drawn').name = '  ')],
      ['mark', (d) => (source(d, 'm-drawn').mark = 'seal')],
      ['no art', (d) => delete source(d, 'm-drawn').art],
      ['art not an object', (d) => (source(d, 'm-drawn').art = [1, 2, 3, 4])],
      ['paint', (d) => (source(d, 'm-drawn').art.paint = 'outline')],
      ['art key', (d) => (source(d, 'm-drawn').art.color = '#000000')],
      ['stroke art with shapes', (d) => (source(d, 'm-drawn').art.shapes = TYPED)],
      ['width', (d) => (source(d, 'm-drawn').art.width = 0)],
      ['height', (d) => (source(d, 'm-drawn').art.height = Number.POSITIVE_INFINITY)],
      ['no stroke width', (d) => delete source(d, 'm-drawn').art.strokeWidth],
      ['stroke width', (d) => (source(d, 'm-drawn').art.strokeWidth = 0)],
      ['no paths', (d) => (source(d, 'm-drawn').art.paths = [])],
      ['paths not a list', (d) => (source(d, 'm-drawn').art.paths = 'M0 0')],
      ['one point path', (d) => source(d, 'm-drawn').art.paths.push([1, 2])],
      ['odd path', (d) => source(d, 'm-drawn').art.paths.push([1, 2, 3, 4, 5])],
      ['path number', (d) => (source(d, 'm-drawn').art.paths[0][2] = null)],
      ['path of points', (d) => (source(d, 'm-drawn').art.paths[0] = [{ x: 1, y: 1 }])],
      ['fill art with a stroke width', (d) => (source(d, 'm-typed').art.strokeWidth = 1)],
      ['no shapes', (d) => (source(d, 'm-typed').art.shapes = [])],
      ['empty shape', (d) => source(d, 'm-typed').art.shapes.push([])],
      ['two point ring', (d) => source(d, 'm-typed').art.shapes.push([[0, 0, 1, 1]])],
      ['odd ring', (d) => source(d, 'm-typed').art.shapes[0][0].push(7)],
      ['ring number', (d) => (source(d, 'm-typed').art.shapes[1][0][0] = Number.NaN)],
      ['flat shape', (d) => (source(d, 'm-typed').art.shapes[1] = [0, 0, 1, 0, 1, 1])],
      [
        'too many numbers',
        (d) =>
          (source(d, 'm-drawn').art.paths = [
            new Array(PDF_VECTOR_ART_MAX_NUMBERS).fill(1),
            [0, 0, 1, 1],
          ]),
      ],
      ['picture asset', (d) => (source(d, 'm-picture').art.assetId = 'x')],
      ['picture media', (d) => (source(d, 'm-picture').art.mediaType = 'application/pdf')],
      ['picture key', (d) => (source(d, 'm-picture').art.pixelWidth = 10)],
      ['picture and art', (d) => (source(d, 'm-picture').art.paint = 'fill')],
      ['signature font', (d) => (d.records.markups[0].style.font = { sizePt: 10 })],
    ]
    for (const [name, change] of cases) {
      const doc = structuredClone(signed()) as Record<string, any>
      change(doc)
      const before = structuredClone(doc)
      expect(pdfDocumentErrors(doc), name).not.toEqual([])
      expect(readPdfDocument(doc).status, name).toBe('refused')
      expect(doc, name).toEqual(before)
    }
  })

  it('accepts art at the cap and names what is wrong', () => {
    const most: PdfVectorArt = {
      ...DRAWN,
      paths: [new Array(PDF_VECTOR_ART_MAX_NUMBERS).fill(1)],
    }
    expect(vectorArtErrors(most, 'The signature')).toEqual([])
    expect(vectorArtErrors(DRAWN, 'The signature')).toEqual([])
    expect(vectorArtErrors(TYPED, 'The signature')).toEqual([])
    expect(vectorArtErrors(null, 'The signature')).toEqual([
      'The signature needs stroked or filled vector art.',
    ])
    expect(vectorArtErrors({ ...DRAWN, width: -1, extra: 1 }, 'Markup 2')).toEqual([
      'The vector art of Markup 2 has an unsupported field "extra".',
      'Markup 2 needs a positive vector art width and height.',
    ])
    expect(vectorArtErrors({ ...DRAWN, paths: [...most.paths, [0, 0, 1, 1]] }, 'Markup 2')).toEqual(
      [
        `Markup 2 needs vector art of at most ${PDF_VECTOR_ART_MAX_NUMBERS} coordinates (it has ${PDF_VECTOR_ART_MAX_NUMBERS + 4}).`,
      ],
    )
  })

  it('names an asset only for a picture signature', () => {
    const [drawn, typed, picture] = signed().records.markups.map((m) =>
      m.kind === 'stamp' ? m.geometry.source : null,
    ) as PdfStampSource[]
    expect(stampAssetId(drawn)).toBeNull()
    expect(stampPicture(typed)).toBeNull()
    expect(stampVectorArt(drawn)).toBe(DRAWN)
    expect(stampVectorArt(picture)).toBeNull()
    expect(stampPicture(picture)).toEqual({ assetId: PICTURE, mediaType: 'image/png' })
    expect(pdfDocumentAssetIds(signed())).toEqual([ASSET, PICTURE])
  })

  it('has Signature and Initials as default subjects', () => {
    const [drawn, typed] = signed().records.markups
    expect(markupDefaultSubject(drawn)).toBe('Signature')
    expect(markupDefaultSubject(typed)).toBe('Initials')
    const custom = stamp(base(), 'm', {
      kind: 'custom',
      name: 'Checked',
      assetId: STAMP,
      mediaType: 'image/png',
    })
    expect(markupDefaultSubject(custom)).toBe(defaultMarkupSubject('stamp'))
  })
})
