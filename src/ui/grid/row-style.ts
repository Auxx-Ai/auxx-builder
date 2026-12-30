/**
 * Row styles of the grid engine: which style slot a row takes, the CSS variables a `GridRowStyle`
 * becomes on the grid root, and the constant inline styles the rows and cells read those variables
 * through, with today's house tokens as the fallbacks. A style changes only the variables, so it
 * costs no per-row work and renders no row; without one, every variable is unset and the grid looks
 * as it always has.
 *
 * The variables, per slot (`--grid-<slot>-<property>`, the slot in kebab case such as
 * `group1-header`): `bg` and `frozen` (the background, and its opaque form for frozen cells), `fg`,
 * `font`, `size`, `weight`, `style` (italic), `transform` (uppercase) and `rule` (a box shadow).
 * For the whole grid: `--grid-band-bg` and `--grid-band-frozen` (every other line),
 * `--grid-figures-numeric` (tabular figures) and `--grid-figures-font` (numeric cells).
 *
 * Inherited properties without a house value (font, size, text case) carry no fallback: an unset
 * variable makes the declaration invalid at computed-value time, which inherits, as today.
 */
import type { CSSProperties } from 'react'
import type { GridFieldType } from './fields'
import type { GridRow, GridRowStyle, GridSlotStyle, GridStyleSlot } from './types'

/** The row heights a grid offers (compact, normal, comfortable). */
export type GridRowHeight = 24 | 28 | 32
export const GRID_ROW_HEIGHTS: readonly GridRowHeight[] = [24, 28, 32]
export const DEFAULT_GRID_ROW_HEIGHT: GridRowHeight = 28

/** Every slot, in the order of the plan's table. */
export const GRID_STYLE_SLOTS: readonly GridStyleSlot[] = [
  'columnHeader',
  'group1Header',
  'group1Total',
  'group2Header',
  'group2Total',
  'group3Header',
  'group3Total',
  'line',
  'part',
  'note',
  'grandTotal',
]

/** The slots a body row can take (the header strip is `columnHeader`). */
export type GridRowSlot = Exclude<GridStyleSlot, 'columnHeader'>

const GROUP_SLOTS = {
  'group-header': ['group1Header', 'group2Header', 'group3Header'],
  'group-footer': ['group1Total', 'group2Total', 'group3Total'],
} as const

/**
 * The style slot of a row: group headers and footers by level (`depth` 0 is level 1; deeper than
 * level 3 takes level 3), a muted line as a part, the other kinds by kind. Placeholders stay house-styled: null.
 */
export function slotOfRow(row: Pick<GridRow, 'kind' | 'depth' | 'muted'>): GridRowSlot | null {
  switch (row.kind) {
    case 'group-header':
    case 'group-footer': {
      const level = Math.max(0, Math.min(2, Math.floor(row.depth) || 0))
      return GROUP_SLOTS[row.kind][level]
    }
    case 'line':
      return row.muted ? 'part' : 'line'
    case 'child':
      return 'part'
    case 'note':
      return 'note'
    case 'grand-total':
      return 'grandTotal'
    default:
      return null
  }
}

/**
 * Which rows take the band (`GridRowStyle.bandBackground`): every second line of each group's
 * lines, so each group starts plain whatever came before. Parts and notes under a line neither
 * count nor break the run (they keep their own slot's look). One pass, only when a style bands.
 */
export function bandedRows(rows: readonly Pick<GridRow, 'kind'>[]): Uint8Array {
  const out = new Uint8Array(rows.length)
  let run = 0
  for (let i = 0; i < rows.length; i++) {
    const kind = rows[i].kind
    if (kind === 'line') out[i] = run++ % 2
    else if (kind !== 'child' && kind !== 'note') run = 0
  }
  return out
}

type SlotProperty =
  | 'bg'
  | 'frozen'
  | 'fg'
  | 'font'
  | 'size'
  | 'weight'
  | 'style'
  | 'transform'
  | 'rule'

/** The name of a slot's CSS variable, such as `--grid-group1-header-bg`. */
export function slotVariable(slot: GridStyleSlot, property: SlotProperty): string {
  return `--grid-${slot.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}-${property}`
}

interface HouseLook {
  /** The background as the row draws it (may be translucent over the grid's background). */
  bg: string
  /** The same, opaque, for frozen cells that cover the cells scrolling under them. */
  solid: string
  fg?: string
  weight?: number
  italic?: boolean
}

const mix = (percent: number, over: string) =>
  `color-mix(in oklab, var(--muted) ${percent}%, ${over})`
const PLAIN: HouseLook = { bg: 'var(--background)', solid: 'var(--background)' }
const GROUP_HEADER: HouseLook = {
  bg: mix(60, 'transparent'),
  solid: mix(60, 'var(--background)'),
  weight: 500,
}
const GROUP_TOTAL: HouseLook = {
  bg: mix(30, 'transparent'),
  solid: mix(30, 'var(--background)'),
  weight: 500,
}

/** Today's look of each slot: the fallback of every variable. */
const HOUSE: Record<GridStyleSlot, HouseLook> = {
  columnHeader: {
    bg: 'var(--muted)',
    solid: 'var(--muted)',
    fg: 'var(--muted-foreground)',
    weight: 500,
  },
  group1Header: GROUP_HEADER,
  group2Header: GROUP_HEADER,
  group3Header: GROUP_HEADER,
  group1Total: GROUP_TOTAL,
  group2Total: GROUP_TOTAL,
  group3Total: GROUP_TOTAL,
  line: PLAIN,
  part: { ...PLAIN, fg: 'var(--muted-foreground)' },
  note: { ...PLAIN, fg: 'var(--muted-foreground)', italic: true },
  grandTotal: { bg: 'var(--muted)', solid: 'var(--muted)', weight: 600 },
}

const variable = (name: string, fallback?: string | number) =>
  fallback === undefined ? `var(${name})` : `var(${name}, ${fallback})`

/** The text properties of a slot (row, header cell). */
function textStyle(slot: GridStyleSlot): CSSProperties {
  const house = HOUSE[slot]
  const v = (p: SlotProperty) => slotVariable(slot, p)
  return {
    color: variable(v('fg'), house.fg),
    fontFamily: variable(v('font')),
    fontSize: variable(v('size')),
    fontWeight: variable(v('weight'), house.weight) as CSSProperties['fontWeight'],
    fontStyle: variable(v('style'), house.italic ? 'italic' : undefined),
    textTransform: variable(v('transform')) as CSSProperties['textTransform'],
  }
}

const build = <T>(make: (slot: GridStyleSlot) => T) =>
  Object.fromEntries(GRID_STYLE_SLOTS.map((slot) => [slot, make(slot)])) as Record<GridStyleSlot, T>

/** A row's own style: background, text and rule (constant per slot, so rows stay memoizable). */
export const ROW_SLOT_STYLE = build<CSSProperties>((slot) => ({
  ...textStyle(slot),
  backgroundColor: variable(slotVariable(slot, 'bg'), HOUSE[slot].bg),
  boxShadow: variable(slotVariable(slot, 'rule'), 'none'),
}))

/** A frozen cell's opaque background (the row's, over the grid's), and the row's rule over it. */
export const FROZEN_SLOT_STYLE = build<CSSProperties>((slot) => ({
  background: variable(slotVariable(slot, 'frozen'), HOUSE[slot].solid),
  boxShadow: variable(slotVariable(slot, 'rule'), 'none'),
}))

/** The header strip's cells: text, the opaque background and the rule. */
export const COLUMN_HEADER_STYLE: CSSProperties = {
  ...textStyle('columnHeader'),
  ...FROZEN_SLOT_STYLE.columnHeader,
}

/** Every other body line, when the style bands them. */
export const BANDED_LINE_STYLE: CSSProperties = {
  ...ROW_SLOT_STYLE.line,
  backgroundColor: variable('--grid-band-bg', ROW_SLOT_STYLE.line.backgroundColor as string),
}
export const BANDED_FROZEN_STYLE: CSSProperties = {
  ...FROZEN_SLOT_STYLE.line,
  background: variable('--grid-band-frozen', FROZEN_SLOT_STYLE.line.background as string),
}

/** The body: tabular figures unless the style turns them off. */
export const BODY_STYLE: CSSProperties = {
  fontVariantNumeric: variable('--grid-figures-numeric', 'tabular-nums'),
}

const NUMERIC_TYPES = new Set<GridFieldType>(['number', 'amount', 'money', 'percent'])
/** A cell of a numeric field: the style's figures font, if any. */
export const isNumericField = (type: GridFieldType) => NUMERIC_TYPES.has(type)
export const FIGURES_FONT = variable('--grid-figures-font')

/** An opaque form of a color over the grid's background, as a `background` value. */
const opaque = (color: string) => `linear-gradient(${color}, ${color}), var(--background)`

/**
 * The color between the two lines of a double rule: the row's own background. A shadow cannot leave
 * a hole, so the gap is painted: exact for an opaque background (a host resolves colors to opaque
 * ones where it can); a translucent one shows a little darker in the 1 px gap.
 */
function ruleGap(slot: GridStyleSlot, background: string | undefined): string {
  if (background === undefined) return HOUSE[slot].solid
  return background.trim().toLowerCase() === 'transparent' ? 'var(--background)' : background
}

function ruleShadow(rule: NonNullable<GridSlotStyle['rule']>, gap: string): string {
  switch (rule) {
    case 'above':
      return 'inset 0 1px 0 currentColor'
    case 'below':
      return 'inset 0 -1px 0 currentColor'
    case 'double-below':
      // Two 1 px lines with a 1 px gap in the row's own background, all inside the row.
      return `inset 0 -1px 0 currentColor, inset 0 -2px 0 ${gap}, inset 0 -3px 0 currentColor`
    default:
      return 'none'
  }
}

/**
 * The CSS variables of a style, for the grid root. Only what the style names is set; an empty
 * style (or none) sets nothing.
 */
export function rowStyleVariables(style: GridRowStyle | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!style) return out
  for (const slot of GRID_STYLE_SLOTS) {
    const s = style.slots[slot]
    if (!s) continue
    const set = (property: SlotProperty, value: string) => {
      out[slotVariable(slot, property)] = value
    }
    if (s.background) {
      set('bg', s.background)
      set('frozen', opaque(s.background))
    }
    if (s.color) set('fg', s.color)
    if (s.fontFamily) set('font', s.fontFamily)
    if (s.fontSize !== undefined && Number.isFinite(s.fontSize) && s.fontSize > 0)
      set('size', `${s.fontSize}px`)
    if (s.fontWeight !== undefined) set('weight', String(s.fontWeight))
    if (s.italic !== undefined) set('style', s.italic ? 'italic' : 'normal')
    if (s.uppercase !== undefined) set('transform', s.uppercase ? 'uppercase' : 'none')
    if (s.rule) set('rule', ruleShadow(s.rule, ruleGap(slot, s.background)))
  }
  if (style.bandBackground) {
    out['--grid-band-bg'] = style.bandBackground
    out['--grid-band-frozen'] = opaque(style.bandBackground)
  }
  if (style.tabularFigures === false) out['--grid-figures-numeric'] = 'normal'
  if (style.figuresFontFamily) out['--grid-figures-font'] = style.figuresFontFamily
  return out
}
