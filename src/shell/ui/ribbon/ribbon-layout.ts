/**
 * The ribbon's pure layout rules: how a group's buttons stack into columns, which button size a
 * Toolbar buttons value gives at a window width, how groups stack and fold when a tab does not fit,
 * and which tab is open as contextual tabs come and go. React-free, so each rule is unit tested.
 */
import type {
  RibbonButtonEntry,
  RibbonGroupModel,
  RibbonTabModel,
  ShownRibbonTab,
} from '../../actions/ribbon-places'
import type { ToolbarDisplay } from '../../../ui/toolbar-display'

/**
 * How the ribbon draws its buttons now (R12, R18): `large` the regular size (Large buttons, the
 * default), `dense` large buttons at the dense size (Automatic on wide windows), `small` every
 * button small with its label, stacked three high, `text` small without icons, `icons` small
 * square buttons.
 */
export type RibbonButtonMode = 'large' | 'dense' | 'small' | 'text' | 'icons'

/** The ribbon's sizes for one Toolbar buttons value at one width. */
export interface RibbonSizing {
  mode: RibbonButtonMode
  /** Groups may stack and fold to one button each before the row scrolls (R12: not Icons and text). */
  fold: boolean
  /** The regular (32 px) tab row; else the dense 28 px row (R18). */
  largeRow: boolean
}

/** Window widths of R12: small buttons below the first, the tab row only below the second. */
export const RIBBON_SMALL_BELOW_PX = 1100
export const RIBBON_COLLAPSE_BELOW_PX = 800

/**
 * The sizing for `display` at `width` (R12, R18). Automatic is Dense, small below 1,100 px and
 * icons only below 800 px (where the ribbon is collapsed and only its overlay shows buttons). The
 * Shopify embed keeps Automatic's small layout at every width (R14).
 */
export function ribbonSizing(display: ToolbarDisplay, width: number, embed = false): RibbonSizing {
  if (embed) return { mode: 'small', fold: true, largeRow: false }
  switch (display) {
    case 'large':
      return { mode: 'large', fold: true, largeRow: true }
    case 'icons-text':
      return { mode: 'dense', fold: false, largeRow: false }
    case 'text':
      return { mode: 'text', fold: true, largeRow: false }
    case 'icons':
      return { mode: 'icons', fold: true, largeRow: false }
    default:
      return {
        mode:
          width < RIBBON_COLLAPSE_BELOW_PX
            ? 'icons'
            : width < RIBBON_SMALL_BELOW_PX
              ? 'small'
              : 'dense',
        fold: true,
        largeRow: false,
      }
  }
}

/** A tablet narrower than this keeps the tab row only: a finger's button row needs the width (PT7). */
export const RIBBON_TOUCH_COLLAPSE_BELOW_PX = 1000

/**
 * A tablet's sizing: Automatic and the dense choices are the large row, whose buttons a finger
 * hits; Text and Icons keep their look at the touch height.
 */
export function ribbonTouchSizing(display: ToolbarDisplay): RibbonSizing {
  const mode = display === 'text' || display === 'icons' ? display : 'large'
  return { mode, fold: true, largeRow: true }
}

/** Whether the window is narrow enough for the ribbon to collapse by itself (R9, R12, PT7). */
export const ribbonAutoCollapsed = (width: number, embed = false, touch = false): boolean =>
  !embed && width < (touch ? RIBBON_TOUCH_COLLAPSE_BELOW_PX : RIBBON_COLLAPSE_BELOW_PX)

/**
 * Whether the ribbon shows its tab row only: saved collapsed (R9) or by the window's width (R12).
 * A collapsed ribbon peeking its overlay still counts; the embed never collapses (R14).
 */
export const ribbonCollapsedAt = (
  saved: boolean,
  width: number,
  embed = false,
  touch = false,
): boolean => !embed && (saved || ribbonAutoCollapsed(width, embed, touch))

/**
 * The pixel sizes the ribbon draws icons at: a large button's 32 px (the size the large masters
 * were drawn for), a dense button's 18 px, a small button's 14 px, and the 16 px rows of group
 * lists, split-button menus and settings choices.
 */
export const RIBBON_ICON_PX = { large: 32, dense: 18, small: 14, row: 16 } as const

/** The icon size of one button face: small buttons (stacked three high) draw small at every mode. */
export function ribbonButtonIconPx(mode: RibbonButtonMode, small: boolean): number {
  if (small) return RIBBON_ICON_PX.small
  return mode === 'large' ? RIBBON_ICON_PX.large : RIBBON_ICON_PX.dense
}

/**
 * The button row's height (R18, CI11): the dense 70 px row, and the large row 94 px, which holds a
 * large button (its 32 px icon over a two-line label) above the group's name. The row was 84 px
 * for the 22 px icons; it grows by the 10 px the 32 px icons add. A tablet's row (PT7) is two 40 px
 * buttons over a 40 px group name, each a finger's height.
 */
export const ribbonBodyHeightPx = (mode: RibbonButtonMode, touch = false): number =>
  touch ? 126 : mode === 'large' ? 94 : 70

/**
 * The height of a group's buttons, over its name (CI11): the row less the name strip (22 px in the
 * large row, 16 px in the dense one). A large button's 32 px icon, two 13 px label lines and a
 * split button's 14 px chevron need the large 72 px; it was 62 px for the 22 px icons.
 */
export const ribbonGroupButtonsHeightPx = (mode: RibbonButtonMode, touch = false): number =>
  ribbonBodyHeightPx(mode, touch) - (touch ? 44 : mode === 'large' ? 22 : 16)

/** Small buttons stack this many high in one column (R5). */
export const RIBBON_SMALL_STACK = 3
/** On a tablet: two 40 px buttons in the large row (PT7). */
export const RIBBON_TOUCH_STACK = 2

/** One column of a group's button row: a large button, or up to three small ones stacked. */
export type RibbonColumn<I = unknown> =
  | { kind: 'large'; entry: RibbonButtonEntry<I> }
  | { kind: 'stack'; entries: RibbonButtonEntry<I>[] }

/**
 * A group's buttons as columns (R5): a large button is a column of its own; consecutive small
 * buttons stack three high. In the small modes (`small`, `text`, `icons`) every button is small.
 */
export function ribbonColumns<I>(
  buttons: readonly RibbonButtonEntry<I>[],
  mode: RibbonButtonMode,
  stack = RIBBON_SMALL_STACK,
): RibbonColumn<I>[] {
  const allSmall = mode === 'small' || mode === 'text' || mode === 'icons'
  const columns: RibbonColumn<I>[] = []
  for (const entry of buttons) {
    if (!allSmall && entry.size !== 'small') {
      columns.push({ kind: 'large', entry })
      continue
    }
    const last = columns.at(-1)
    if (last?.kind === 'stack' && last.entries.length < stack) last.entries.push(entry)
    else columns.push({ kind: 'stack', entries: [entry] })
  }
  return columns
}

export type RibbonPresentation = 'full' | 'compact' | 'menu'

export interface RibbonWidths {
  full: number
  compact?: number
  menu?: number
  priority?: number
}

/**
 * R19: preserve button access before icon size. Lower priority yields first, then the right
 * edge. Never pay for an alternative that grows the row. After a large saving, spend spare
 * space on reopening menus before restoring large buttons, in the opposite priority order.
 * Missing alternatives are unavailable (e.g. fields, active tool, or an already small group).
 */
export function ribbonGroupLayout(
  groups: readonly RibbonWidths[],
  available: number,
): RibbonPresentation[] {
  const layout: RibbonPresentation[] = groups.map(() => 'full')
  let spare = available - groups.reduce((sum, g) => sum + g.full, 0)
  if (spare >= 0) return layout
  const order = groups
    .map((_, i) => i)
    .sort((a, b) => (groups[a].priority ?? 0) - (groups[b].priority ?? 0) || b - a)
  const change = (i: number, next: RibbonPresentation, restore = false) => {
    const group = groups[i]
    const width = group[next]
    if (width === undefined) return
    const saving = group[layout[i]]! - width
    if (restore ? spare + saving < 0 : saving <= 0) return
    layout[i] = next
    spare += saving
  }
  for (const state of ['compact', 'menu'] as const) {
    for (const i of order) {
      if (spare >= 0) break
      if (state === 'menu' && i === 0) continue
      change(i, state)
    }
  }
  if (spare > 0) {
    order.reverse()
    for (const i of order)
      if (layout[i] === 'menu') {
        const g = groups[i]
        change(i, g.compact !== undefined && g.compact < g.full ? 'compact' : 'full', true)
      }
    for (const i of order) if (layout[i] === 'compact') change(i, 'full', true)
  }
  return layout
}

/**
 * The open tab as contextual tabs come and go (R10). `active` is the tab open now;
 * `beforeContextual` the app tab that was open when a contextual tab opened itself, to come back
 * to; `contextual` the contextual tab ids shown last time, to tell a new one.
 */
export interface RibbonTabState {
  active?: string
  beforeContextual?: string
  /**
   * The contextual tab that was open when another opened over it (Edit sketch over Family editor):
   * it comes back first when that one goes, and `beforeContextual` stays for after it.
   */
  beforeNested?: string
  contextual: readonly string[]
}

export const INITIAL_RIBBON_TAB_STATE: RibbonTabState = Object.freeze({ contextual: [] })

const firstAppTab = (tabs: readonly ShownRibbonTab[]) =>
  (tabs.find((tab) => tab.opensFirst) ?? tabs.find((tab) => !tab.contextual))?.id

/**
 * The tab state for the tabs shown now (R10, the plan's Tab memory): a contextual tab that appears
 * opens by itself (the last one, when several appear at once), remembering the app tab open
 * before; when the open tab goes, that tab comes back, else the saved tab (`saved`, the
 * preference), else the app tab that opens first (`opensFirst`, else the first one). Returns `state` itself when nothing changes.
 */
export function nextRibbonTabState(
  state: RibbonTabState,
  tabs: readonly ShownRibbonTab[],
  saved: string | undefined,
): RibbonTabState {
  const has = (id: string | undefined) => !!id && tabs.some((tab) => tab.id === id)
  const contextual = tabs.filter((tab) => tab.contextual).map((tab) => tab.id)
  const appeared = contextual.filter((id) => !state.contextual.includes(id))
  let { active, beforeContextual, beforeNested } = state
  if (appeared.length) {
    const activeIsApp = has(active) && !state.contextual.includes(active as string)
    if (activeIsApp) beforeContextual = active
    else if (has(active)) beforeNested = active
    active = appeared.at(-1)
  } else if (!has(active)) {
    active = has(beforeNested)
      ? beforeNested
      : has(beforeContextual)
        ? beforeContextual
        : has(saved)
          ? saved
          : (contextual.at(-1) ?? firstAppTab(tabs))
    if (active === beforeNested) beforeNested = undefined
    else if (active === beforeContextual || !contextual.includes(active as string))
      beforeContextual = undefined
  }
  if (!has(beforeNested)) beforeNested = undefined
  // Back on an app tab: nothing to return to any more.
  if (active && !contextual.includes(active) && active === beforeContextual)
    beforeContextual = undefined
  const sameContextual =
    contextual.length === state.contextual.length &&
    contextual.every((id, index) => state.contextual[index] === id)
  if (
    active === state.active &&
    beforeContextual === state.beforeContextual &&
    beforeNested === state.beforeNested &&
    sameContextual
  )
    return state
  return {
    ...(active !== undefined ? { active } : {}),
    ...(beforeContextual !== undefined ? { beforeContextual } : {}),
    ...(beforeNested !== undefined ? { beforeNested } : {}),
    contextual: sameContextual ? state.contextual : contextual,
  }
}

/**
 * The state after the person opens tab `id`: choosing an app tab forgets the tab to return to
 * (the contextual tab stays shown; leaving it is a choice).
 */
export function chooseRibbonTab(state: RibbonTabState, id: string): RibbonTabState {
  if (state.active === id) return state
  const contextual = state.contextual.includes(id)
  return {
    active: id,
    ...(contextual && state.beforeContextual !== undefined
      ? { beforeContextual: state.beforeContextual }
      : {}),
    ...(contextual && state.beforeNested !== undefined && state.beforeNested !== id
      ? { beforeNested: state.beforeNested }
      : {}),
    contextual: state.contextual,
  }
}

/**
 * The tabs other than `active` holding a pressed button (the plan's Behaviour: a tool started by a
 * chord whose button is on another tab marks that tab's name with a dot). Toggles that are on (a
 * checked list row of the same id) do not count.
 */
export function tabsWithPressedButton(
  model: readonly RibbonTabModel<unknown>[],
  active: string | undefined,
): Set<string> {
  const marked = new Set<string>()
  for (const tab of model) {
    if (tab.id === active) continue
    const pressed = tab.groups.some((group) => hasRunningTool(group, true))
    if (pressed) marked.add(tab.id)
  }
  return marked
}

/**
 * For resizing protect pressed toolbar-only commands as well, e.g. a contextual
 * copy of Move. Their synthesized checks retain the existing tab-dot behavior.
 */
export function hasRunningTool(group: RibbonGroupModel, forTabDot = false): boolean {
  const running = (item: { id: string; pressed?: boolean }) =>
    !!item.pressed &&
    !group.list.some((section) =>
      section.rows.some(
        (row) =>
          row.id === item.id && row.checked !== undefined && (forTabDot || !row.checkedFromButton),
      ),
    )
  return group.buttons.some((entry) =>
    entry.kind === 'item' ? running(entry.item) : entry.items.some(running),
  )
}
