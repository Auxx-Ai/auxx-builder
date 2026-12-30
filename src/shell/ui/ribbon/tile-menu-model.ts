/**
 * The File part of the workspace tile's menu, pure and React-free: the app's File entries
 * (`structure.menuEntries(actions, 'File')`, the shell's File items included inside a project)
 * sorted into what the tile draws where.
 *
 * - **create** (New Design `ND`, the Estimator's New ▸): before Library ›;
 * - **library** (the app's Library dialog): the Library row and its pane's Explorer;
 * - **open-file** (Open file…, Open PDF…, the Estimator's Cost books…): in the Library pane;
 * - **hidden**: what the tile draws itself (Home, Switch workspace…, Open project…, the recent
 *   slots), left out;
 * - everything else is the app's own, in the app's order with its separators.
 *
 * The classes come from action ids only (the apps keep these ids; the order of their File menus may
 * change). A submenu's items are sorted the same way: what leaves it is drawn where its class goes,
 * a submenu left with nothing is dropped (the builder's Open ▸) and one left with a single entry is
 * that entry as a plain row (mockup 4.4: no Design › for one entry). A submenu whose items are all
 * create entries is a create entry itself. In the embed the library entries are dropped and the
 * open-file entries stay among the app's own (there is no Library row).
 */
import type { MenuAction, MenuEntry } from '../../actions/menu-structure'
import { RECENT_SLOTS, recentActionId } from '../../actions/open-menu'
import { WORKSPACE_SWITCHER_ACTION_ID } from '../../workspace-switcher-action'

/** Where the tile draws a File entry. */
export type TileFileRole = 'library' | 'open-file' | 'hidden' | 'create' | 'file'

/** The apps' Library entries: builder, PDF app, Estimator, project overview. */
const LIBRARY_IDS: ReadonlySet<string> = new Set([
  'open',
  'library',
  'file.library',
  'overview.library',
])

/** The apps' entries opening a file from the computer: in the Library pane (WTF4). */
const OPEN_FILE_IDS: ReadonlySet<string> = new Set([
  'file-open',
  'open-pdf',
  'pdf.file.open',
  'desktop-file-open',
  'file.cost-books',
])

/** The entries the tile draws itself (WTF8), besides the recent slots. */
const HIDDEN_IDS: ReadonlySet<string> = new Set([
  'home',
  'file.home',
  'overview.home',
  WORKSPACE_SWITCHER_ACTION_ID,
  'shell.file.open-project',
])

const RECENT_IDS: ReadonlySet<string> = new Set(RECENT_SLOTS.map(recentActionId))

const isCreateId = (id: string) =>
  id === 'new' ||
  id === 'pdf.file.new' ||
  id.startsWith('file.new') ||
  id.startsWith('overview.new.')

/** The class of File entry `id` (`embed`: no Library, so its entries are the app's own). */
export function tileFileRole(id: string, embed = false): TileFileRole {
  if (LIBRARY_IDS.has(id)) return 'library'
  if (OPEN_FILE_IDS.has(id)) return embed ? 'file' : 'open-file'
  if (HIDDEN_IDS.has(id) || RECENT_IDS.has(id)) return 'hidden'
  if (isCreateId(id)) return 'create'
  return 'file'
}

/** The File entries as the tile's menu draws them. */
export interface TileFileSections<A extends MenuAction> {
  /** New Design and the like, before Library › (no separators between them). */
  create: MenuEntry<A>[]
  /** The app's Library entry (the Library row and Explorer); null: none (also in the embed). */
  library: A | null
  /** Open file…, Open PDF…: the Library pane's entries after Explorer. */
  openFile: A[]
  /** The hidden Switch workspace… entry: the Personal row shows its shortcut. */
  switcher: A | null
  /** The app's other entries in its order; separators only between two kept groups. */
  rest: MenuEntry<A>[]
}

/**
 * `map` of each of `list`'s items that it keeps, in order; a kept item has a separator above it
 * when a group boundary (`separatorOf`) of the whole list lies between it and the kept item before,
 * none first, so a dropped entry leaves no leading, trailing or doubled separator.
 */
function keepGrouped<T, U>(
  list: readonly T[],
  separatorOf: (item: T) => boolean,
  map: (item: T) => U | null,
  withSeparator: (kept: U, separator: boolean) => U,
): U[] {
  const kept: U[] = []
  let group = 0
  let lastGroup = -1
  for (const item of list) {
    if (separatorOf(item)) group++
    const mapped = map(item)
    if (mapped === null) continue
    kept.push(withSeparator(mapped, kept.length > 0 && group !== lastGroup))
    lastGroup = group
  }
  return kept
}

/** Sorts the app's File entries for the tile's menu (WTF8); see the file comment. */
export function tileFileSections<A extends MenuAction>(
  entries: readonly MenuEntry<A>[],
  options: { embed?: boolean } = {},
): TileFileSections<A> {
  const embed = !!options.embed
  const sections: TileFileSections<A> = {
    create: [],
    library: null,
    openFile: [],
    switcher: null,
    rest: [],
  }
  /** Takes `action` into its section; true when it stays where it is (the app's own). */
  const place = (action: A): boolean => {
    const role = tileFileRole(action.id, embed)
    if (role === 'file') return true
    if (role === 'library') {
      if (!embed) sections.library ??= action
    } else if (role === 'open-file') sections.openFile.push(action)
    else if (role === 'hidden') {
      if (action.id === WORKSPACE_SWITCHER_ACTION_ID) sections.switcher ??= action
    } else return true
    return false
  }
  sections.rest = keepGrouped(
    entries,
    (entry) => entry.separator,
    (entry): MenuEntry<A> | null => {
      if (!entry.submenu) {
        if (tileFileRole(entry.action.id, embed) === 'create') {
          sections.create.push({ ...entry, separator: false })
          return null
        }
        return place(entry.action) ? entry : null
      }
      if (entry.items.length && entry.items.every((item) => isCreateId(item.id))) {
        sections.create.push(
          entry.items.length === 1
            ? { action: entry.items[0]!, items: [], separator: false }
            : { ...entry, separator: false },
        )
        return null
      }
      const items = keepGrouped(
        entry.items,
        (item) => !!item.separator,
        (item) => (place(item) ? item : null),
        (item, separator) =>
          !!item.separator === separator ? item : ({ ...item, separator } as A),
      )
      if (!items.length) return null
      // One entry left is a plain row, not a submenu of one (mockup 4.4: the embed's Design ›).
      if (items.length === 1) return { action: items[0]!, items: [], separator: entry.separator }
      return items.length === entry.items.length &&
        items.every((item, i) => item === entry.items[i])
        ? entry
        : { ...entry, action: items[0]!, items }
    },
    (entry, separator) => (entry.separator === separator ? entry : { ...entry, separator }),
  )
  return sections
}

/** A box in layout space (`offsetLeft`/`offsetTop` summed, so transforms do not distort it). */
export interface LayoutBox {
  left: number
  top: number
  width: number
  height: number
}

/** Where a pane (a submenu's content) goes: exactly over the menu's right column (WTF2). */
export interface PaneGeometry {
  /** From the row's right edge to the column's left edge (the submenu opens to the right). */
  sideOffset: number
  /** From the row's top to the column's top (the submenu aligns to the row's start). */
  alignOffset: number
  width: number
  height: number
}

/** The pane's offsets and size for row `trigger` and the right column `column` (WTF2). */
export function paneGeometry(trigger: LayoutBox, column: LayoutBox): PaneGeometry {
  return {
    sideOffset: column.left - (trigger.left + trigger.width),
    alignOffset: column.top - trigger.top,
    width: column.width,
    height: column.height,
  }
}

/** Where the mouse was (viewport px) and when (ms). */
export interface PointerSample {
  x: number
  y: number
  at: number
}

/** How far back the mouse's heading is read (ms): long enough that a jittery pixel is no turn. */
const HEADING_MS = 100

/**
 * `trail` with `sample` added, cut to the last `HEADING_MS` and the one sample before them: after a
 * rest the heading starts where the mouse rested.
 */
export function trackPointer(
  trail: readonly PointerSample[],
  sample: PointerSample,
): PointerSample[] {
  const next = [...trail, sample]
  while (next.length > 2 && next[1]!.at <= sample.at - HEADING_MS) next.shift()
  return next
}

/**
 * Whether the mouse is heading for the right column (WTF10): it moves right inside the triangle
 * from where it was to the top and bottom of the column's left edge, so from a low row it may cross
 * the rows above on its way up to the open pane. The path is read from its start, and from `exit`,
 * the last sample on the open row, while the trail holds it: a mouse that turned on that row
 * heads for the pane at once, whatever way it came.
 */
export function aimsAtColumn(
  trail: readonly PointerSample[],
  column: { left: number; top: number; bottom: number },
  exit?: PointerSample,
): boolean {
  const to = trail.at(-1)
  if (!to) return false
  if (headsFor(trail[0]!, to, column)) return true
  return !!exit && trail.includes(exit) && headsFor(exit, to, column)
}

function headsFor(
  from: PointerSample,
  to: PointerSample,
  column: { left: number; top: number; bottom: number },
): boolean {
  if (to.x <= from.x) return false
  if (to.x >= column.left) return true
  const y = from.y + ((to.y - from.y) * (column.left - from.x)) / (to.x - from.x)
  return y >= column.top && y <= column.bottom
}
