/**
 * Hole badges on the sheet: one per hole for the first holes field, none in a family with no holes
 * field, in the shared pass with their ranks, a hole smaller on screen than its badge a tick.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { runPdfCommand } from '../commands/history'
import { setHoleFieldValuesMutation } from '../commands/hole-fields'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0 } from '../commands/test-fixtures'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfField } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { selectedAreaBadgeLayout } from './edge-badge-inputs'
import {
  HOLE_BADGE_BLANK,
  holeBadgeInputs,
  holeBadgeKey,
  holeBadgesOf,
  holeCornerBoxes,
} from './hole-badges'

let n = 0
const id = () => `hb-${++n}`
const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]
const field = (fieldId: string, order: number, name: string): PdfField => ({
  id: fieldId,
  name,
  kind: 'choice',
  order,
  appliesTo: 'holes',
  choices: [
    { id: `${fieldId}-a`, name: 'Opening' },
    { id: `${fieldId}-b`, name: 'Blockout' },
  ],
})

/** An area with a big hole, loop 1, and a tiny one, loop 2. */
function setup(fields: PdfField[]) {
  const history = markupHistory()
  let typeId = ''
  runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-area', name: 'Deck', folderId: null },
      { onAdded: (value) => (typeId = value) },
    ),
  )
  const document = structuredClone(history.document)
  document.records.fields = structuredClone(fields)
  const markup = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      typeId,
      geometry: { loops: [rect(0, 0, 1000, 1000), rect(100, 100, 300, 300), rect(600, 600, 4, 4)] },
      author: 'Ann',
      at: T0,
    },
    id,
  )
  document.records.markups.push(markup as PdfMarkup)
  return { document, markup: markup as PdfMarkup }
}

const toPane = (point: Point2): Point2 => point

describe('holeBadgesOf', () => {
  it('has none in a family with no holes field', () => {
    const { document, markup } = setup([])
    expect(holeBadgesOf(document, markup)).toBeNull()
  })

  it('has one badge per hole, for the first holes field in list order', () => {
    const { document, markup } = setup([field('second', 2, 'Second'), field('first', 1, 'First')])
    const holes = holeBadgesOf(document, markup)!
    expect(holes.field.id).toBe('first')
    expect(holes.badges.map((badge) => badge.loop)).toEqual([1, 2])
    expect(holes.badges.map((badge) => badge.text)).toEqual([HOLE_BADGE_BLANK, HOLE_BADGE_BLANK])
    expect(holes.badges[0].tone).toBe('blank')
  })

  it('reads a hole’s own value as saved and an inherited one as worked out', () => {
    const { document, markup } = setup([
      { ...field('type', 0, 'Hole type'), default: { kind: 'constant', value: 'Opening' } },
    ])
    const next = structuredClone(document)
    setHoleFieldValuesMutation({ markupId: markup.id, loops: [1] }, { type: 'Blockout' })(
      next,
      document,
    )
    const area = next.records.markups.find((each) => each.id === markup.id) as PdfMarkup
    const [own, inherited] = holeBadgesOf(next, area)!.badges
    expect([own.text, own.tone]).toEqual(['Blockout', 'saved'])
    expect([inherited.text, inherited.tone]).toEqual(['Opening', 'worked-out'])
  })
})

describe('holeBadgeInputs', () => {
  const badges = () => {
    const { document, markup } = setup([field('type', 0, 'Hole type')])
    return holeBadgesOf(document, markup)!.badges
  }

  it('ranks the open pick, then a picked hole, then a value, then a blank', () => {
    const [big, tiny] = badges()
    const withValue = { ...tiny, loop: 3, tone: 'saved' as const, text: 'Opening' }
    const inputs = holeBadgeInputs({
      badges: [big, tiny, withValue, { ...tiny, loop: 4 }],
      open: 1,
      picked: [2],
      toPane,
    })
    expect(inputs.map((input) => input.rank)).toEqual([0, 1, 3, 4])
  })

  it('stands at the hole’s middle, on a line across its longer side', () => {
    const [big] = badges()
    const [input] = holeBadgeInputs({ badges: [big], open: null, picked: [], toPane })
    expect(input.home).toEqual({ x: 250, y: 250 })
    expect(input.from).toEqual({ x: 100, y: 250 })
    expect(input.to).toEqual({ x: 400, y: 250 })
    const tall = { ...big, outline: rect(0, 0, 10, 300), center: { x: 5, y: 150 } }
    const [upright] = holeBadgeInputs({ badges: [tall], open: null, picked: [], toPane })
    expect(upright.from).toEqual({ x: 5, y: 0 })
    expect(upright.to).toEqual({ x: 5, y: 300 })
  })

  it('in the shared pass, a hole smaller than its badge keeps the full badge (HF15)', () => {
    const list = badges()
    const pass = (fixed: { left: number; top: number; right: number; bottom: number }[]) =>
      selectedAreaBadgeLayout({
        varying: [],
        sideSlope: [],
        holes: holeBadgeInputs({ badges: list, open: null, picked: [], toPane }),
        fixed,
        places: null,
        labelBoxes: [],
        previous: null,
        moving: false,
      })
    const rest = pass([])
    expect(rest.arranged.get(holeBadgeKey(1))?.state).toBe('full')
    expect(rest.arranged.get(holeBadgeKey(2))?.state).toBe('full')
    expect(rest.holeTicks).toEqual([])
    // Only overlap makes a tick: nowhere clear on its line.
    const everywhere = [{ left: -1e4, top: -1e4, right: 1e4, bottom: 1e4 }]
    expect(pass(everywhere).arranged.get(holeBadgeKey(2))?.state).toBe('tick')
  })

  it('a hole too small for its badge gets a line past its corners', () => {
    const [, tiny] = badges()
    const [input] = holeBadgeInputs({
      badges: [{ ...tiny, text: 'Blockout' }],
      open: null,
      picked: [],
      toPane,
    })
    const length = Math.hypot(input.to.x - input.from.x, input.to.y - input.from.y)
    expect(length).toBeGreaterThan(input.width)
    expect((input.from.x + input.to.x) / 2).toBeCloseTo(input.home.x)
  })

  it('keeps clear of a hole’s corners, which pick it', () => {
    const [big] = badges()
    expect(holeCornerBoxes([big], toPane)).toHaveLength(4)
  })
})
