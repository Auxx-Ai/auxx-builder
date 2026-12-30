import { ownerWindow } from '../../../app-windows/owner'
import type { RibbonGroupModel } from '../../actions/ribbon-places'
import { type RibbonButtonMode, type RibbonPresentation, ribbonGroupLayout } from './ribbon-layout'

/** A divider and its margins between two groups. */
export const GROUP_GAP_PX = 9
/** The row's horizontal padding. */
const ROW_PADDING_PX = 8

export interface FoldGroupReading {
  id: string
  state: RibbonPresentation
  width: number
  key: string
  compact: boolean
  menu: boolean
  priority?: number
  /** Do not remount the current keyboard stop or the trigger of a visible menu. */
  locked?: boolean
}

export interface FoldReading {
  groups: FoldGroupReading[]
  rowWidth: number
}

export interface FoldTarget {
  read(): FoldReading
  /** Synchronously change the presentation of the actual controls, before paint. */
  apply(layout: RibbonPresentation[]): void
}

export interface FoldObserver {
  observe(element: Element): void
  unobserve(element: Element): void
  disconnect(): void
}

/** Builds the observer of `element`, the row (the default uses the row's own window's class). */
export type CreateFoldObserver = (callback: () => void, element: Element) => FoldObserver

export class RibbonFoldMeasurer {
  private readonly widths = new Map<
    string,
    { key: string; values: Partial<Record<RibbonPresentation, number>> }
  >()
  private element: Element | null = null
  private observer: FoldObserver | null = null
  private applying = false

  constructor(
    private readonly target: FoldTarget,
    private readonly createObserver: CreateFoldObserver = (callback, element) =>
      new (ownerWindow(element).ResizeObserver)(callback),
  ) {}

  /** Starts observing the row; its first measurement follows the next layout. */
  attach(element: Element): void {
    if (this.element === element) return
    this.detach()
    this.element = element
    this.observer = this.createObserver(() => this.measure(), element)
    this.observer.observe(element)
  }

  detach(): void {
    this.observer?.disconnect()
    this.observer = null
    this.element = null
  }

  /** Forgets the measured widths (another tab or button size). */
  reset(): void {
    this.widths.clear()
  }

  /** Measures after the next layout; nothing while a fold is being applied. */
  request(): void {
    if (this.applying || !this.element || !this.observer) return
    this.observer.unobserve(this.element)
    this.observer.observe(this.element)
  }

  /**
   * Read the live row after layout. Only when crowded and missing widths do we try
   * alternatives on the actual buttons. One batched render/read per missing size,
   * before paint, without a duplicate ribbon or per-button layout reads on resize.
   */
  measure(): void {
    let reading = this.target.read()
    if (!reading.rowWidth) return
    const { groups, rowWidth } = reading
    const budget = rowWidth - ROW_PADDING_PX - GROUP_GAP_PX * Math.max(0, groups.length - 1)
    const widths = groups.map((group) => {
      const old = this.widths.get(group.id)
      const values = old?.key === group.key ? old.values : {}
      values[group.state] = group.width
      this.widths.set(group.id, { key: group.key, values })
      return values
    })
    const apply = (next: RibbonPresentation[]) => {
      if (next.every((state, i) => reading.groups[i].state === state)) return false
      this.applying = true
      try {
        this.target.apply(next)
      } finally {
        this.applying = false
      }
      return true
    }
    // Probe only the missing alternatives. Already measured groups stay mounted.
    const probe = (state: RibbonPresentation) => {
      const next = groups.map((g, i) => {
        if (
          !g.locked &&
          widths[i][state] === undefined &&
          (state === 'full' || (g[state] && (state !== 'menu' || i > 0)))
        )
          return state
        return reading.groups[i].state
      })
      if (!apply(next)) return
      reading = this.target.read()
      for (const [i, g] of reading.groups.entries()) widths[i][g.state] = g.width
    }
    const options = () =>
      groups.map((g, i) => ({
        full: g.locked ? g.width : widths[i].full!,
        compact: !g.locked && g.compact ? widths[i].compact : undefined,
        menu: !g.locked && g.menu ? widths[i].menu : undefined,
        priority: g.priority,
      }))
    probe('full')
    if (options().reduce((sum, g) => sum + g.full, 0) > budget) {
      probe('compact')
      if (options().reduce((sum, g) => sum + Math.min(g.full, g.compact ?? Infinity), 0) > budget)
        probe('menu')
    }
    const layout = ribbonGroupLayout(options(), budget)
    apply(layout.map((state, i) => (groups[i].locked ? groups[i].state : state)))
  }
}

/**
 * What in a ribbon body can change group widths or folding: group ids/labels/priorities,
 * revealed list target, button/entry ids/labels/sizes/icons, and custom group content references.
 * Disabled/pressed toggles on plain buttons (and disabled toggles on split/menu buttons) leave the
 * signature unchanged so `RibbonFoldMeasurer.request()` does not churn `ResizeObserver` on every
 * view or selection change.
 */
export interface RibbonLayoutSignature {
  readonly keys: readonly string[]
  readonly text: string
  readonly contents: readonly unknown[]
}

export function ribbonLayoutSignature(params: {
  tabId: string
  mode: RibbonButtonMode
  fold: boolean
  badges?: boolean
  shown: readonly RibbonGroupModel[]
  revealedList: { group: string; serial: number; section?: string } | null
  content?: Readonly<Record<string, unknown>>
}): RibbonLayoutSignature {
  const { tabId, mode, fold, badges, shown, revealedList, content } = params
  const keys: string[] = []
  const contents: unknown[] = []
  const parts: string[] = [
    tabId,
    mode,
    fold ? '1' : '0',
    badges ? '1' : '0',
    revealedList
      ? `${revealedList.group}:${revealedList.serial}:${revealedList.section ?? ''}`
      : '',
  ]
  for (let index = 0; index < shown.length; index++) {
    const group = shown[index]
    const groupContent = content?.[`${tabId}:${group.id}`]
    const hasContent = groupContent !== undefined
    if (hasContent) contents.push(groupContent)
    const hasListMenu = group.list.some((section) => section.rows.some((row) => !row.button))
    const buttonParts = group.buttons.map((entry) => {
      if (entry.kind === 'item') {
        const label = entry.item.text ?? entry.item.label
        const hasIcon = entry.item.icon !== undefined && entry.item.icon !== null ? '1' : '0'
        return `i:${entry.item.id}:${entry.size}:${hasIcon}:${entry.item.shortcut ?? ''}:${label}`
      }
      if (entry.button) {
        const hasIcon = entry.button.icon !== undefined ? '1' : '0'
        return `mb:${entry.menu}:${entry.button.id}:${entry.size}:${hasIcon}:${entry.button.label}`
      }
      const itemLabels = entry.items.map((item) => item.text ?? item.label)
      const pressedItem = entry.items.find((item) => item.pressed)
      const activeLabel =
        new Set(itemLabels).size > 1 && pressedItem ? (pressedItem.text ?? pressedItem.label) : ''
      const itemsPart = entry.items
        .map((item) => {
          const hasIcon = item.icon !== undefined && item.icon !== null ? '1' : '0'
          return `${item.id}:${hasIcon}:${item.shortcut ?? ''}:${item.text ?? item.label}`
        })
        .join(',')
      return `sb:${entry.menu}:${entry.size}:${activeLabel}:[${itemsPart}]`
    })
    const key = `${tabId}:${mode}:${!!badges}:${group.id}:${group.label}:${hasContent}:${hasListMenu}:(${buttonParts.join('|')})`
    keys.push(key)
    parts.push(key, String(group.priority ?? 0))
  }
  return { keys, text: parts.join('\n'), contents }
}

export function sameRibbonLayoutSignature(
  a: RibbonLayoutSignature,
  b: RibbonLayoutSignature,
): boolean {
  if (a.text !== b.text || a.contents.length !== b.contents.length) return false
  for (let i = 0; i < a.contents.length; i++) {
    if (!Object.is(a.contents[i], b.contents[i])) return false
  }
  return true
}
