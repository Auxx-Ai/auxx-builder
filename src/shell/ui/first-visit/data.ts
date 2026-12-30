import type { GettingStartedApp } from '../../getting-started/catalog'
import type { SwitchDocumentKind } from '../app-switcher'
import type { Mode } from '../building-stage/scene-items'

/** The three doors, by what the person has in hand; the app's name comes second. */
export interface Door {
  id: SwitchDocumentKind
  /** What the person would say. */
  ask: string
  detail: string
  /** The stage's headline while this door is pointed at, in two lines. */
  headline: readonly [string, string]
  /** What the building on the stage turns into. */
  mode: Mode
  sample: GettingStartedApp
}

export const DOORS: readonly Door[] = [
  {
    id: 'pdf',
    ask: 'I have drawings',
    detail: 'Mark up, measure and count a PDF',
    headline: ['Lay it flat.', 'Count everything.'],
    mode: 'sheet',
    sample: 'pdf',
  },
  {
    id: 'design',
    ask: 'I’m designing a building',
    detail: 'Draw it in plan and 3D',
    headline: ['Stand it up.', 'Look inside.'],
    mode: 'model',
    sample: 'design',
  },
  {
    id: 'estimate',
    ask: 'I need a price',
    detail: 'Turn quantities into a proposal',
    headline: ['Take it apart.', 'Price it.'],
    mode: 'count',
    sample: 'estimator',
  },
]

export const doorOf = (id: SwitchDocumentKind): Door => DOORS.find((door) => door.id === id)!

/** The example's slab area and rates. Not cost data: the page says "Sample rates". */
const SLAB_SQ_FT = 28_800
const CONCRETE_PER_CU_YD = 185
const FORMS_PER_SQ_FT = 14.5
const REINFORCING_PER_TON = 2650
const TONS_PER_INCH = 10.8

/** What the example slab costs at `inches` thick, by line and in total. */
export function slabPrice(inches: number) {
  const yards = Math.round((SLAB_SQ_FT * inches) / 12 / 27)
  const tons = Math.round(inches * TONS_PER_INCH)
  const count = (value: number) => value.toLocaleString('en-US')
  const lines = [
    { name: 'Concrete', quantity: `${count(yards)} cu yd`, cost: yards * CONCRETE_PER_CU_YD },
    { name: 'Forms', quantity: `${count(SLAB_SQ_FT)} sq ft`, cost: SLAB_SQ_FT * FORMS_PER_SQ_FT },
    { name: 'Reinforcing', quantity: `${count(tons)} tons`, cost: tons * REINFORCING_PER_TON },
  ]
  return { lines, total: lines.reduce((sum, line) => sum + line.cost, 0) }
}

export const dollars = (value: number) => `$${Math.round(value).toLocaleString('en-US')}`
