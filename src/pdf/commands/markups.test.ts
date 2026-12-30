import { describe, expect, it } from 'vitest'
import { mirrorAxisTransform } from '../../editor/actions/tools/mirror'
import {
  mirrorAcross,
  rotationAbout,
  scaleAbout,
  translation,
} from '../../editor/actions/transform'
import { groupPdfMarkups } from './groups'
import { richTextBoxHeightMm } from '../markups/geometry/text'
import type { PdfMarkup, PdfMarkupFont } from '../model/markup'
import type { PdfHistory } from './history'
import {
  addPdfMarkups,
  copyPdfMarkups,
  deletePdfMarkups,
  markupExtent,
  setPdfMarkupContent,
  setPdfMarkupGeometries,
  setPdfMarkupsLocked,
  setPdfMarkupText,
  TEXT_MARKUP_MIRROR_MESSAGE,
  transformedMarkup,
  transformPdfMarkups,
  updatePdfMarkups,
} from './markups'
import {
  markupHistory,
  T0,
  T1,
  testId,
  testLine,
  testMarkup,
  testNote,
  testRectangle,
  testTextBox,
} from './test-fixtures'

const at = { now: T1, newId: testId }
const markup = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((item) => item.id === id) as PdfMarkup

/** A refusal leaves the document and the undo stack as they were. */
function expectRefused(history: PdfHistory, run: () => { status: string }) {
  const before = structuredClone(history.document)
  const canUndo = history.canUndo
  expect(run().status).toBe('rejected')
  expect(history.document).toEqual(before)
  expect(history.canUndo).toBe(canUndo)
}

describe('add and delete', () => {
  it('adds markups in one undoable step with rounded points', () => {
    const history = markupHistory()
    const line = testLine('a')
    if (line.kind !== 'line') throw new Error()
    line.geometry.start = { x: 10.004, y: 10.006 }
    expect(addPdfMarkups(history, [line, testRectangle('b')], at).status).toBe('committed')
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['a', 'b'])
    const saved = markup(history, 'a')
    expect(saved.kind === 'line' && saved.geometry.start).toEqual({ x: 10, y: 10.01 })
    expect(saved.createdAt).toBe(T0)
    history.undo()
    expect(history.document.records.markups).toEqual([])
    history.redo()
    expect(history.document.records.markups).toHaveLength(2)
  })

  it('refuses repeated ids, unknown pages, statuses and layers; takes markups past the page', () => {
    const history = markupHistory([testLine('a')])
    expectRefused(history, () => addPdfMarkups(history, [testLine('a')], at))
    expectRefused(history, () => addPdfMarkups(history, [{ ...testLine(), pageId: 'nope' }], at))
    expectRefused(history, () => addPdfMarkups(history, [{ ...testLine(), statusId: 'x' }], at))
    expectRefused(history, () => addPdfMarkups(history, [{ ...testLine(), layerId: 'x' }], at))
    expectRefused(history, () => addPdfMarkups(history, [], at))
    // Page 2 is 100 mm square; the rectangle spans x 80 to 120.
    expect(addPdfMarkups(history, [{ ...testRectangle(), pageId: 'page-2' }], at).status).toBe(
      'committed',
    )
  })

  it('deletes many in one step and refuses a locked or missing markup', () => {
    const locked = { ...testNote('c'), locked: true }
    const history = markupHistory([testLine('a'), testRectangle('b'), locked])
    expectRefused(history, () => deletePdfMarkups(history, ['a', 'c']))
    expectRefused(history, () => deletePdfMarkups(history, ['a', 'zz']))
    expect(deletePdfMarkups(history, ['a', 'b']).status).toBe('committed')
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['c'])
    history.undo()
    expect(history.document.records.markups).toHaveLength(3)
  })
})

describe('update fields', () => {
  it('writes only the fields present, on the kinds that have them', () => {
    const history = markupHistory([testLine('a'), testRectangle('b'), testTextBox('c')])
    const result = updatePdfMarkups(
      history,
      ['a', 'b', 'c'],
      {
        style: { strokeColor: '#00ff00', font: { bold: true } },
        geometry: { lineEnd: 'closed', cloudy: true },
        statusId: 'accepted',
      },
      at,
    )
    expect(result.status).toBe('committed')
    const [a, b, c] = ['a', 'b', 'c'].map((id) => markup(history, id))
    expect(a.style.strokeColor).toBe('#00ff00')
    expect(a.style.lineWidthMm).toBeCloseTo(0.3528, 3)
    expect(a.kind === 'line' && a.geometry.lineEnds).toEqual(['none', 'closed'])
    expect(b.kind === 'rectangle' && b.geometry.cloudy).toBe(true)
    expect(b.style.font).toBeUndefined()
    expect(c.style.font?.bold).toBe(true)
    expect(c.style.font?.sizePt).toBe(10)
    expect([a, b, c].every((m) => m.statusId === 'accepted' && m.modifiedAt === T1)).toBe(true)
  })

  it('keeps modifiedAt of markups the edit leaves unchanged and reports no change', () => {
    const history = markupHistory([testLine('a'), testRectangle('b')])
    updatePdfMarkups(history, ['a', 'b'], { geometry: { lineEnd: 'open' } }, at)
    expect(markup(history, 'a').modifiedAt).toBe(T1)
    expect(markup(history, 'b').modifiedAt).toBe(T0)
    expect(updatePdfMarkups(history, ['b'], { geometry: { lineEnd: 'open' } }, at).status).toBe(
      'no-change',
    )
  })

  it('refuses locked markups except an unlock, unknown status or layer, blank subject', () => {
    const history = markupHistory([testLine('a'), { ...testRectangle('b'), locked: true }])
    expectRefused(history, () => updatePdfMarkups(history, ['a', 'b'], { subject: 'X' }, at))
    expectRefused(history, () =>
      updatePdfMarkups(history, ['b'], { locked: false, subject: 'X' }, at),
    )
    expectRefused(history, () => updatePdfMarkups(history, ['a'], { statusId: 'nope' }, at))
    expectRefused(history, () => updatePdfMarkups(history, ['a'], { layerId: 'nope' }, at))
    expectRefused(history, () => updatePdfMarkups(history, ['a'], { subject: '  ' }, at))
    expect(setPdfMarkupsLocked(history, ['a', 'b'], false, at).status).toBe('committed')
    expect(markup(history, 'b').locked).toBe(false)
    expect(setPdfMarkupsLocked(history, ['a'], true, at).status).toBe('committed')
    expect(markup(history, 'a').locked).toBe(true)
  })
})

describe('text and geometry', () => {
  it('sets text and refuses empty text for text kinds and markups without text', () => {
    const history = markupHistory([testTextBox('t'), testLine('l')])
    expect(setPdfMarkupText(history, 't', 'New', at).status).toBe('committed')
    expect(markup(history, 't').geometry).toMatchObject({
      content: { paragraphs: [{ runs: [{ text: 'New' }] }] },
    })
    expect(setPdfMarkupText(history, 't', 'One\n\nTwo', at).status).toBe('committed')
    expect(markup(history, 't').geometry).toMatchObject({
      content: {
        paragraphs: [{ runs: [{ text: 'One' }] }, { runs: [] }, { runs: [{ text: 'Two' }] }],
      },
    })
    // Unchanged plain text writes nothing.
    expect(setPdfMarkupText(history, 't', 'One\n\nTwo', at).status).not.toBe('committed')
    expectRefused(history, () => setPdfMarkupText(history, 't', ' ', at))
    expectRefused(history, () => setPdfMarkupText(history, 'l', 'x', at))
  })

  it('sets rich content normalized, and deletes an emptied box in one undoable step', () => {
    const history = markupHistory([testTextBox('t'), testLine('l')])
    const font = markup(history, 't').style.font!
    const content = {
      paragraphs: [
        {
          runs: [
            { text: 'A', bold: true },
            { text: 'B', bold: true },
            { text: '', italic: true },
          ],
        },
        {
          list: { kind: 'bullet' as const, level: 0 as const },
          runs: [{ text: 'c', color: font.color }],
        },
      ],
    }
    expect(setPdfMarkupContent(history, 't', content, at).status).toBe('committed')
    expect(markup(history, 't').geometry).toMatchObject({
      content: {
        paragraphs: [
          { runs: [{ text: 'AB', bold: true }] },
          { list: { kind: 'bullet', level: 0 }, runs: [{ text: 'c' }] },
        ],
      },
    })
    expect(
      setPdfMarkupContent(
        history,
        't',
        { paragraphs: [{ runs: [{ text: '  ' }] }, { runs: [] }] },
        at,
      ).status,
    ).toBe('committed')
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['l'])
    history.undo()
    expect(markup(history, 't').geometry).toMatchObject({
      content: { paragraphs: [{ runs: [{ text: 'AB', bold: true }] }, { runs: [{ text: 'c' }] }] },
    })
    expectRefused(history, () => setPdfMarkupContent(history, 'l', content, at))
  })

  it('grows a Grow box to its new text, top edge kept; a Fixed box keeps its size', () => {
    const history = markupHistory([testTextBox('t')])
    const before = markup(history, 't')
    if (before.kind !== 'text-box') throw new Error('text box')
    const top = before.geometry.box.center.y + before.geometry.box.heightMm / 2
    const tall = { paragraphs: Array.from({ length: 12 }, () => ({ runs: [{ text: 'Line' }] })) }
    expect(setPdfMarkupContent(history, 't', tall, at).status).toBe('committed')
    const grown = markup(history, 't')
    if (grown.kind !== 'text-box') throw new Error('text box')
    const { box } = grown.geometry
    expect(box.heightMm).toBeGreaterThan(before.geometry.box.heightMm)
    expect(box.heightMm).toBeCloseTo(
      richTextBoxHeightMm(grown.geometry, grown.style.font as PdfMarkupFont),
      9,
    )
    expect(box.center.y + box.heightMm / 2).toBeCloseTo(top, 2) // points saved to 0.01 mm
    // Shorter text keeps the grown height.
    expect(
      setPdfMarkupContent(history, 't', { paragraphs: [{ runs: [{ text: 'x' }] }] }, at).status,
    ).toBe('committed')
    expect(markup(history, 't').geometry).toMatchObject({ box: { heightMm: box.heightMm } })

    const fixed = markupHistory([
      { ...before, geometry: { ...before.geometry, fit: 'fixed' } } as PdfMarkup,
    ])
    expect(setPdfMarkupContent(fixed, 't', tall, at).status).toBe('committed')
    expect(markup(fixed, 't').geometry).toMatchObject({ box: before.geometry.box })
  })

  it('replaces geometry (grips), past the page edge too', () => {
    const history = markupHistory([testLine('l')])
    const geometry = { start: { x: 1, y: 2 }, end: { x: 3, y: 4 }, lineEnds: ['none', 'none'] }
    expect(
      setPdfMarkupGeometries(history, [{ id: 'l', geometry: geometry as never }], at).status,
    ).toBe('committed')
    expect(markup(history, 'l').geometry).toEqual(geometry)
    const off = { ...geometry, end: { x: 300, y: 4 } }
    expect(setPdfMarkupGeometries(history, [{ id: 'l', geometry: off as never }], at).status).toBe(
      'committed',
    )
    expect(markup(history, 'l').geometry).toMatchObject({ end: { x: 300, y: 4 } })
  })
})

describe('transforms', () => {
  it('moves knees and tips with a text box or callout; a mirror moves the branch to the facing side', () => {
    const textBox = testTextBox('t')
    if (textBox.kind !== 'text-box') throw new Error('kind')
    textBox.geometry.leaders = [
      { side: 'right', knee: { x: 86, y: 200 }, tips: [{ x: 120, y: 220 }] },
    ]
    const turned = transformedMarkup(textBox, rotationAbout({ x: 60, y: 200 }, Math.PI / 2))
    if (turned.kind !== 'text-box') throw new Error('kind')
    expect(turned.geometry.box.rotationDeg).toBe(90)
    expect(turned.geometry.leaders[0].side).toBe('right')
    expect(turned.geometry.leaders[0].knee.x).toBeCloseTo(60)
    expect(turned.geometry.leaders[0].knee.y).toBeCloseTo(226)
    const mirrored = transformedMarkup(textBox, mirrorAcross({ x: 100, y: 0 }, Math.PI / 2))
    if (mirrored.kind !== 'text-box') throw new Error('kind')
    expect(mirrored.geometry.box).toMatchObject({ center: { x: 140, y: 200 }, rotationDeg: 0 })
    expect(mirrored.geometry.leaders[0].side).toBe('left')
    expect(mirrored.geometry.leaders[0].knee.x).toBeCloseTo(114)
    expect(mirrored.geometry.leaders[0].tips[0].x).toBeCloseTo(80)
  })

  it('moves, rotates and scales boxes; notes and text markups do not turn', () => {
    const rect = testRectangle('r')
    const turned = transformedMarkup(rect, rotationAbout({ x: 100, y: 100 }, Math.PI / 2))
    expect(turned.kind === 'rectangle' && turned.geometry.box).toEqual({
      center: { x: 100, y: 100 },
      widthMm: 40,
      heightMm: 20,
      rotationDeg: 90,
    })
    const scaled = transformedMarkup(rect, scaleAbout({ x: 100, y: 100 }, 2))
    expect(scaled.kind === 'rectangle' && scaled.geometry.box.widthMm).toBe(80)
    expect(scaled.style.lineWidthMm).toBe(rect.style.lineWidthMm)
    const note = transformedMarkup(testNote(), rotationAbout({ x: 0, y: 0 }, Math.PI / 2))
    expect(note.kind === 'note' && note.geometry.anchor).toEqual({ x: -280, y: 20 })
    const quads = testMarkup('text-markup', {
      variant: 'highlight',
      text: 'ab',
      note: null,
      quads: [
        [
          { x: 0, y: 0 },
          { x: 4, y: 0 },
          { x: 4, y: 2 },
          { x: 0, y: 2 },
        ],
      ],
    })
    const turnedQuads = transformedMarkup(quads, rotationAbout({ x: 0, y: 0 }, Math.PI))
    expect(turnedQuads.kind === 'text-markup' && turnedQuads.geometry.quads[0]).toEqual([
      { x: -4, y: -2 },
      { x: 0, y: -2 },
      { x: 0, y: 0 },
      { x: -4, y: 0 },
    ])
  })

  it('moves, turns and scales measurements with their page geometry', () => {
    const length = testMarkup('measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 10, y: 0 },
      offsetMm: 3,
    })
    const scaled = transformedMarkup(length, scaleAbout({ x: 0, y: 0 }, 2))
    expect(scaled.geometry).toEqual({ a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, offsetMm: 6 })
    const started = testMarkup('measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 10, y: 0 },
      offsetMm: 3,
      witnessAMm: 1,
      witnessBMm: -2,
    })
    expect(transformedMarkup(started, scaleAbout({ x: 0, y: 0 }, 2)).geometry).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 20, y: 0 },
      offsetMm: 6,
      witnessAMm: 2,
      witnessBMm: -4,
    })
    const area = testMarkup('measure-area', {
      loops: [
        [
          { x: 0, y: 0, bulge: 0.5 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      ],
    })
    const moved = transformedMarkup(area, translation({ x: 5, y: 1 }))
    expect(moved.kind === 'measure-area' && moved.geometry.loops[0][0]).toEqual({
      x: 5,
      y: 1,
      bulge: 0.5,
    })
    const radius = testMarkup('measure-radius', {
      center: { x: 0, y: 0 },
      radiusMm: 5,
      angleDeg: 300,
    })
    const turned = transformedMarkup(radius, rotationAbout({ x: 0, y: 0 }, Math.PI / 2))
    expect(turned.kind === 'measure-radius' && turned.geometry.angleDeg).toBe(30)
  })

  describe('mirror (PSM-1)', () => {
    // The vertical axis x = 100 and the diagonal through the origin at 45°.
    const vertical = mirrorAxisTransform({ x: 100, y: 0 }, { x: 100, y: 10 })
    const diagonal = mirrorAcross({ x: 0, y: 0 }, Math.PI / 4)
    const geometry = (markup: PdfMarkup) => markup.geometry as unknown as Record<string, unknown>

    it('reflects points and keeps line ends with their end', () => {
      const line = testLine()
      const mirrored = transformedMarkup(line, vertical)
      expect(geometry(mirrored)).toMatchObject({
        start: { x: 190, y: 10 },
        end: { x: 150, y: 10 },
        lineEnds: (line.geometry as { lineEnds: unknown }).lineEnds,
      })
      const pen = testMarkup('pen', {
        strokes: [
          [
            { x: 90, y: 0 },
            { x: 95, y: 5 },
          ],
        ],
      })
      expect(geometry(transformedMarkup(pen, vertical)).strokes).toEqual([
        [
          { x: 110, y: 0 },
          { x: 105, y: 5 },
        ],
      ])
    })

    it('keeps a box a box with the reflected direction, axis-aligned at 0° and 90°', () => {
      const box = (markup: PdfMarkup) =>
        (markup.geometry as { box: { center: unknown; rotationDeg: number; widthMm: number } }).box
      const aligned = transformedMarkup(testRectangle(), vertical)
      expect(box(aligned)).toMatchObject({ center: { x: 100, y: 100 }, rotationDeg: 0 })
      const turned = testRectangle()
      ;(turned.geometry as { box: { rotationDeg: number } }).box.rotationDeg = 30
      const mirrored = box(transformedMarkup(turned, diagonal))
      expect(mirrored.rotationDeg).toBeCloseTo(60)
      expect(mirrored.widthMm).toBe(40)
      expect(box(transformedMarkup(turned, vertical)).rotationDeg).toBeCloseTo(150)
    })

    it('moves text, stamps and notes by position only (Q2) and refuses text markups', () => {
      const text = transformedMarkup(testTextBox(), diagonal)
      expect(geometry(text).box).toMatchObject({ center: { x: 200, y: 60 }, rotationDeg: 0 })
      expect(geometry(transformedMarkup(testNote(), vertical)).anchor).toEqual({ x: 180, y: 280 })
      const quads = testMarkup('text-markup', {
        variant: 'highlight',
        quads: [
          [
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 1, y: 1 },
            { x: 0, y: 1 },
          ],
        ],
      } as never)
      expect(() => transformedMarkup(quads, vertical)).toThrow(TEXT_MARKUP_MIRROR_MESSAGE)
    })

    it('flips bulges and a length offset, keeps an angle, reflects arcs', () => {
      const chain = testMarkup('measure-polylength', {
        points: [
          { x: 90, y: 0, bulge: 0.5 },
          { x: 80, y: 0 },
        ],
      })
      expect(geometry(transformedMarkup(chain, vertical)).points).toEqual([
        { x: 110, y: 0, bulge: -0.5 },
        { x: 120, y: 0 },
      ])
      const length = testMarkup('measure-length', {
        a: { x: 0, y: 0 },
        b: { x: 10, y: 0 },
        offsetMm: 5,
      })
      expect(geometry(transformedMarkup(length, vertical)).offsetMm).toBe(-5)
      expect(geometry(transformedMarkup(length, vertical))).not.toHaveProperty('witnessAMm')
      const started = geometry(
        transformedMarkup(
          testMarkup('measure-length', {
            a: { x: 0, y: 0 },
            b: { x: 10, y: 0 },
            offsetMm: 5,
            witnessAMm: 2,
            witnessBMm: 0,
          }),
          vertical,
        ),
      )
      expect(started.witnessAMm).toBe(-2)
      expect(started.witnessBMm).toBe(0)
      const angle = testMarkup('measure-angle', {
        vertex: { x: 0, y: 0 },
        a: { x: 10, y: 0 },
        b: { x: 0, y: 10 },
        radiusMm: 4,
      })
      expect(geometry(transformedMarkup(angle, vertical))).toMatchObject({
        vertex: { x: 200, y: 0 },
        a: { x: 190, y: 0 },
        b: { x: 200, y: 10 },
        radiusMm: 4,
      })
      const radius = testMarkup('measure-radius', {
        center: { x: 0, y: 0 },
        radiusMm: 5,
        angleDeg: 30,
      })
      expect(geometry(transformedMarkup(radius, vertical)).angleDeg).toBeCloseTo(150)
      const arc = testMarkup('measure-arc-length', {
        center: { x: 0, y: 0 },
        radiusMm: 5,
        startDeg: 0,
        sweepDeg: 90,
        offsetMm: 2,
      })
      expect(geometry(transformedMarkup(arc, vertical))).toMatchObject({
        startDeg: 180,
        sweepDeg: -90,
        offsetMm: 2,
      })
    })

    it('reflects the direction of a group mirrored whole', () => {
      const history = markupHistory([testLine('a'), testRectangle('b')])
      const { groupId } = groupPdfMarkups(history, ['a', 'b'], at)
      const group = () => history.document.records.groups.find((g) => g.id === groupId)!
      expect(group().rotationDeg).toBe(0)
      expect(transformPdfMarkups(history, ['a', 'b'], diagonal, at).status).toBe('committed')
      expect(group().rotationDeg).toBeCloseTo(90)
    })
  })

  it('transforms many as one step, past the page edge too', () => {
    const history = markupHistory([testLine('a'), testRectangle('b')])
    expect(transformPdfMarkups(history, ['a', 'b'], translation({ x: 5, y: 5 }), at).status).toBe(
      'committed',
    )
    expect(markup(history, 'a').geometry).toMatchObject({ start: { x: 15, y: 15 } })
    expect(markup(history, 'b').modifiedAt).toBe(T1)
    expect(
      transformPdfMarkups(history, ['a', 'b'], translation({ x: -500, y: 0 }), at).status,
    ).toBe('committed')
    expect(markup(history, 'a').geometry).toMatchObject({ start: { x: -485, y: 15 } })
    expect(markup(history, 'a').pageId).toBe('page-1')
    history.undo()
    history.undo()
    expect(markup(history, 'a').geometry).toMatchObject({ start: { x: 10, y: 10 } })
  })

  it('refuses to transform a locked markup', () => {
    const history = markupHistory([{ ...testLine('a'), locked: true }])
    expectRefused(history, () => transformPdfMarkups(history, ['a'], translation({ x: 1, y: 0 })))
  })

  it('copies with new ids, unlocked, keeping author, style and comments', () => {
    const source = {
      ...testLine('a'),
      locked: true,
      comments: [{ id: 'c1', author: 'Bo', text: 'ok', createdAt: T0 }],
    }
    const history = markupHistory([source])
    const { result, ids } = copyPdfMarkups(history, ['a'], translation({ x: 0, y: 20 }), at)
    expect(result.status).toBe('committed')
    expect(ids).toHaveLength(1)
    const copy = markup(history, ids[0])
    expect(copy).toMatchObject({ author: 'Ann', locked: false, createdAt: T1, modifiedAt: T1 })
    expect(copy.geometry).toMatchObject({ start: { x: 10, y: 30 } })
    expect(copy.comments[0]).toMatchObject({ author: 'Bo', text: 'ok' })
    expect(copy.comments[0].id).not.toBe('c1')
    expect(copyPdfMarkups(history, ['a'], translation({ x: 0, y: 400 }), at).ids).toHaveLength(1)
  })

  it('measures a turned ellipse by its exact extent and a turned box by its corners', () => {
    const ellipse = testMarkup('ellipse', {
      box: { center: { x: 50, y: 50 }, widthMm: 98, heightMm: 10, rotationDeg: 0 },
      cloudy: false,
      arcLengthMm: 10,
    })
    const turned = transformedMarkup(ellipse, rotationAbout({ x: 50, y: 50 }, Math.PI / 2))
    const e = markupExtent(turned)
    expect([e.minX, e.minY, e.maxX, e.maxY].map((v) => Number(v.toFixed(6)))).toEqual([
      45, 1, 55, 99,
    ])
    const rect = testMarkup('rectangle', {
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 20, rotationDeg: 45 },
      cloudy: false,
      arcLengthMm: 10,
    })
    expect(markupExtent(rect).maxX).toBeCloseTo(50 + 10 * Math.SQRT2)
  })
})
